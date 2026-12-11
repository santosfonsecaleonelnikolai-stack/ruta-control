-- =====================================================================
-- Ruta Control — Conexión de GPS (Wialon por token)
-- El token es SECRETO: se guarda en integraciones_gps, tabla con RLS activado y SIN políticas
-- ni permisos para el cliente. Solo lo lee la Edge Function wialon-sync con la llave de servicio.
-- Ninguna RPC lo devuelve: el navegador solo ve los últimos 4 caracteres (token_final).
-- =====================================================================

create table public.integraciones_gps (
  espacio_id uuid primary key references public.espacios(id) on delete cascade,
  proveedor text not null default 'wialon' check (proveedor in ('wialon')),
  host text not null default 'https://hst-api.wialon.com',
  token text not null,
  token_final text not null,
  actualizado_en timestamptz not null default now(),
  ultimo_sync timestamptz,
  ultimo_error text
);

create table public.posiciones_gps (
  id uuid primary key default gen_random_uuid(),
  espacio_id uuid not null references public.espacios(id) on delete cascade,
  unidad_id uuid not null references public.unidades(id) on delete cascade,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  velocidad_kmh numeric not null default 0 check (velocidad_kmh >= 0),
  rumbo numeric check (rumbo is null or (rumbo >= 0 and rumbo <= 360)),
  registrado_en timestamptz not null default now(),
  fuente text not null check (fuente in ('wialon', 'demo')),
  externo_nombre text
);
create index posiciones_gps_unidad_idx on public.posiciones_gps (espacio_id, unidad_id, registrado_en desc);

alter table public.integraciones_gps enable row level security;
alter table public.posiciones_gps enable row level security;

-- integraciones_gps: sin políticas y sin permisos => nadie la lee ni escribe desde el cliente.
revoke all on public.integraciones_gps from public, anon, authenticated;
revoke all on public.posiciones_gps from public, anon, authenticated;
grant select on public.posiciones_gps to authenticated;

-- posiciones_gps: el operador ve todas las de su espacio; el chofer solo las de su unidad.
create policy posiciones_gps_lectura on public.posiciones_gps for select to authenticated
  using (
    espacio_id = public.mi_espacio()
    and (
      public.mi_rol() = 'operador'
      or unidad_id in (select u.id from public.unidades u where u.chofer_id = public.mi_chofer())
    )
  );

-- Últimas posiciones por unidad del espacio indicado (uso interno).
create or replace function privado.posiciones_json(p_espacio uuid, p_chofer uuid default null) returns jsonb
language sql stable as $$
  select coalesce(jsonb_agg(x order by x.unidad), '[]'::jsonb)
  from (
    select distinct on (p.unidad_id)
      p.unidad_id, u.codigo as unidad, u.tipo as unidad_tipo, p.lat, p.lng, p.velocidad_kmh, p.rumbo,
      p.registrado_en, p.fuente, p.externo_nombre
    from public.posiciones_gps p
    join public.unidades u on u.id = p.unidad_id
    where p.espacio_id = p_espacio
      and (p_chofer is null or u.chofer_id = p_chofer)
    order by p.unidad_id, p.registrado_en desc
  ) x
$$;

create or replace function privado.estado_gps_json(p_espacio uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'conectado', i.espacio_id is not null,
    'proveedor', coalesce(i.proveedor, 'wialon'),
    'host', i.host,
    'token_final', i.token_final,
    'actualizado_en', i.actualizado_en,
    'ultimo_sync', i.ultimo_sync,
    'ultimo_error', i.ultimo_error,
    'posiciones', privado.posiciones_json(p_espacio)
  )
  from (select 1) uno
  left join public.integraciones_gps i on i.espacio_id = p_espacio
$$;

-- Estado de la conexión (solo operador). Nunca incluye el token.
create or replace function public.estado_gps() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p public.perfiles;
begin
  p := privado.requiere_operador();
  if p.espacio_id is distinct from public.mi_espacio() then
    raise exception 'Espacio no válido.' using errcode = '42501';
  end if;
  return privado.estado_gps_json(public.mi_espacio());
end $$;

-- Guarda (o reemplaza) el token. Devuelve el estado SIN el token.
create or replace function public.guardar_token_gps(p_token text, p_host text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p public.perfiles;
  v_token text := btrim(coalesce(p_token, ''));
  v_host text := rtrim(btrim(coalesce(nullif(btrim(p_host), ''), 'https://hst-api.wialon.com')), '/');
begin
  p := privado.requiere_operador();
  perform privado.exigir(v_token ~ '^[A-Za-z0-9]{32,128}$',
    'El token no tiene el formato esperado: son de 32 a 128 letras y números, sin espacios.');
  perform privado.exigir(v_host ~ '^https://[A-Za-z0-9.-]+(:[0-9]{2,5})?$',
    'El host debe ser una dirección https, por ejemplo https://hst-api.wialon.com');
  insert into public.integraciones_gps (espacio_id, proveedor, host, token, token_final, actualizado_en, ultimo_sync, ultimo_error)
  values (public.mi_espacio(), 'wialon', v_host, v_token, right(v_token, 4), now(), null, null)
  on conflict (espacio_id) do update
    set host = excluded.host, token = excluded.token, token_final = excluded.token_final,
        actualizado_en = now(), ultimo_sync = null, ultimo_error = null;
  return privado.estado_gps_json(public.mi_espacio());
end $$;

create or replace function public.quitar_token_gps() returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.perfiles;
begin
  p := privado.requiere_operador();
  delete from public.integraciones_gps where espacio_id = public.mi_espacio();
  delete from public.posiciones_gps where espacio_id = public.mi_espacio() and fuente = 'wialon';
  return privado.estado_gps_json(public.mi_espacio());
end $$;

-- Demo: coloca cada unidad en un punto de la geometría de una ruta existente (fuente 'demo').
create or replace function public.simular_gps() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p public.perfiles;
  v_esp uuid;
  u record;
  g jsonb;
  n int;
  i int;
  k int := 0;
  f double precision;
  la double precision;
  ln double precision;
begin
  p := privado.requiere_operador();
  v_esp := public.mi_espacio();
  delete from public.posiciones_gps
   where espacio_id = v_esp and fuente = 'demo' and registrado_en < now() - interval '1 day';
  for u in select id, codigo, estado from public.unidades where espacio_id = v_esp order by codigo loop
    k := k + 1;
    -- La ruta de la unidad; si no tiene, cualquier ruta del espacio (rotando).
    select r.geometria into g from public.rutas r
     where r.espacio_id = v_esp and jsonb_array_length(r.geometria) >= 2
     order by (r.unidad_id = u.id) desc nulls last, ((k + abs(hashtext(r.id::text))) % 7), r.nombre
     limit 1;
    if g is null then continue; end if;
    n := jsonb_array_length(g);
    i := floor(random() * (n - 1))::int;
    f := random();
    la := (g->i->>0)::float8 + ((g->(i + 1)->>0)::float8 - (g->i->>0)::float8) * f;
    ln := (g->i->>1)::float8 + ((g->(i + 1)->>1)::float8 - (g->i->>1)::float8) * f;
    insert into public.posiciones_gps (espacio_id, unidad_id, lat, lng, velocidad_kmh, rumbo, registrado_en, fuente, externo_nombre)
    values (
      v_esp, u.id, round(la::numeric, 6), round(ln::numeric, 6),
      case when u.estado = 'en_ruta' then round((18 + random() * 42)::numeric, 0) else 0 end,
      round((random() * 359)::numeric, 0), now(), 'demo', u.codigo || ' (simulada)'
    );
  end loop;
  return privado.estado_gps_json(v_esp);
end $$;

-- Últimas posiciones por unidad: operador todas, chofer solo su unidad.
create or replace function public.ultimas_posiciones() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p public.perfiles;
begin
  p := privado.perfil_actual();
  if p.espacio_id is distinct from public.mi_espacio() then
    raise exception 'Espacio no válido.' using errcode = '42501';
  end if;
  if p.rol = 'operador' then
    return privado.posiciones_json(public.mi_espacio());
  end if;
  if p.chofer_id is null then return '[]'::jsonb; end if;
  return privado.posiciones_json(public.mi_espacio(), p.chofer_id);
end $$;

-- Permisos: anon nada; authenticated solo ejecuta las RPC (cada una valida rol y espacio).
revoke execute on function privado.posiciones_json(uuid, uuid) from public;
revoke execute on function privado.estado_gps_json(uuid) from public;
revoke execute on function public.estado_gps() from public, anon;
revoke execute on function public.guardar_token_gps(text, text) from public, anon;
revoke execute on function public.quitar_token_gps() from public, anon;
revoke execute on function public.simular_gps() from public, anon;
revoke execute on function public.ultimas_posiciones() from public, anon;
grant execute on function public.estado_gps() to authenticated;
grant execute on function public.guardar_token_gps(text, text) to authenticated;
grant execute on function public.quitar_token_gps() to authenticated;
grant execute on function public.simular_gps() to authenticated;
grant execute on function public.ultimas_posiciones() to authenticated;
