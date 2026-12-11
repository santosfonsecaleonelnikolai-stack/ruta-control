-- =====================================================================
-- Ruta Control · esquema inicial
-- Traspasos entre sucursales, flota, entregas del chofer, reporte y
-- capa vial (semáforos y zonas escolares) para estimar tiempos de viaje.
--
-- Modelo demo: cada visitante (sesión anónima de Supabase Auth) recibe un
-- "espacio" aislado con datos ficticios. Dentro de su espacio puede actuar
-- como operador o como un chofer; RLS y las funciones RPC aplican los
-- permisos de cada rol. Ningún espacio puede leer ni cambiar a otro.
-- Todas las escrituras pasan por funciones RPC (no hay políticas de
-- insert/update/delete para anon/authenticated).
-- =====================================================================

create schema if not exists privado;

create type public.rol_usuario as enum ('operador', 'chofer');
create type public.estado_traspaso as enum ('programado', 'en_transito', 'entregado');

-- ---------------------------------------------------------------------
-- Tablas
-- ---------------------------------------------------------------------
create table public.espacios (
  id uuid primary key default gen_random_uuid(),
  propietario uuid not null unique references auth.users(id) on delete cascade,
  creado_en timestamptz not null default now()
);

create table public.choferes (
  id uuid primary key default gen_random_uuid(),
  espacio_id uuid not null references public.espacios(id) on delete cascade,
  nombre text not null check (length(trim(nombre)) > 0),
  telefono text,
  licencia text
);

create table public.perfiles (
  id uuid primary key references auth.users(id) on delete cascade,
  espacio_id uuid not null references public.espacios(id) on delete cascade,
  nombre text not null,
  rol public.rol_usuario not null default 'operador',
  chofer_id uuid references public.choferes(id) on delete set null
);

create table public.sucursales (
  id uuid primary key default gen_random_uuid(),
  espacio_id uuid not null references public.espacios(id) on delete cascade,
  nombre text not null check (length(trim(nombre)) > 0),
  tipo text not null default 'sucursal' check (tipo in ('cedis', 'sucursal')),
  direccion text,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  nodo_x double precision not null default 0,
  nodo_y double precision not null default 0
);

create table public.unidades (
  id uuid primary key default gen_random_uuid(),
  espacio_id uuid not null references public.espacios(id) on delete cascade,
  codigo text not null,
  tipo text not null check (tipo in ('camion', 'camioneta')),
  descripcion text,
  placa text,
  capacidad_kg numeric not null check (capacidad_kg > 0),
  estado text not null default 'disponible'
    check (estado in ('disponible', 'en_ruta', 'programada', 'mantenimiento')),
  chofer_id uuid references public.choferes(id) on delete set null,
  unique (espacio_id, codigo)
);

create table public.rutas (
  id uuid primary key default gen_random_uuid(),
  espacio_id uuid not null references public.espacios(id) on delete cascade,
  nombre text not null,
  unidad_id uuid references public.unidades(id) on delete set null,
  estado text not null default 'programada' check (estado in ('en_ruta', 'programada', 'completada')),
  -- [{ "nombre": text, "lat": num, "lng": num, "sucursal_id": uuid|null, "completada": bool }]
  paradas jsonb not null default '[]'::jsonb,
  -- geometría de ejemplo: [[lat, lng], ...]
  geometria jsonb not null default '[]'::jsonb,
  salida timestamptz,
  eta timestamptz
);

create table public.traspasos (
  id uuid primary key default gen_random_uuid(),
  espacio_id uuid not null references public.espacios(id) on delete cascade,
  folio text not null,
  origen_id uuid not null references public.sucursales(id),
  destino_id uuid not null references public.sucursales(id),
  unidad_id uuid references public.unidades(id),
  chofer_id uuid references public.choferes(id),
  ruta_id uuid references public.rutas(id) on delete set null,
  mercancia text not null check (length(trim(mercancia)) > 0),
  cantidad integer not null check (cantidad > 0),
  presentacion text not null default 'cajas',
  peso_kg numeric check (peso_kg is null or peso_kg >= 0),
  programado_para timestamptz not null,
  compromiso timestamptz,
  salida_en timestamptz,
  eta_estimada timestamptz,
  estado public.estado_traspaso not null default 'programado',
  creado_en timestamptz not null default now(),
  unique (espacio_id, folio),
  check (origen_id <> destino_id)
);

create table public.cargas (
  id uuid primary key default gen_random_uuid(),
  espacio_id uuid not null references public.espacios(id) on delete cascade,
  traspaso_id uuid not null references public.traspasos(id) on delete cascade,
  sku text not null,
  descripcion text not null,
  cantidad integer not null check (cantidad > 0),
  presentacion text,
  peso_kg numeric check (peso_kg is null or peso_kg >= 0),
  pallet text
);

-- Registro de entrega: uno por traspaso (unique), hora del servidor.
create table public.entregas (
  id uuid primary key default gen_random_uuid(),
  espacio_id uuid not null references public.espacios(id) on delete cascade,
  traspaso_id uuid not null unique references public.traspasos(id) on delete cascade,
  chofer_id uuid not null references public.choferes(id),
  registrada_por uuid not null references auth.users(id) on delete cascade,
  hora_entrega timestamptz not null default now(),
  nota text
);

-- Capa vial ----------------------------------------------------------------
create table public.semaforos (
  id uuid primary key default gen_random_uuid(),
  espacio_id uuid not null references public.espacios(id) on delete cascade,
  cruce text not null check (length(trim(cruce)) > 0),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  ciclo_seg integer not null default 90 check (ciclo_seg between 20 and 300),
  rojo_seg integer not null default 45 check (rojo_seg >= 0),
  activo boolean not null default true,
  check (rojo_seg < ciclo_seg)
);

create table public.escuelas (
  id uuid primary key default gen_random_uuid(),
  espacio_id uuid not null references public.espacios(id) on delete cascade,
  nombre text not null check (length(trim(nombre)) > 0),
  nivel text not null default 'primaria',
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  radio_m integer not null default 150 check (radio_m between 20 and 1000),
  velocidad_kmh numeric not null default 20 check (velocidad_kmh > 0),
  -- ventanas de entrada/salida en hora local: [["07:30","08:30"], ["13:00","14:00"]]
  horarios jsonb not null default '[["07:30","08:30"],["13:00","14:00"]]'::jsonb,
  dias integer[] not null default '{1,2,3,4,5}', -- ISO: 1 = lunes … 7 = domingo
  congestion_min numeric not null default 2 check (congestion_min >= 0),
  activo boolean not null default true
);

create table public.parametros_eta (
  espacio_id uuid primary key references public.espacios(id) on delete cascade,
  velocidad_camion_kmh numeric not null default 24 check (velocidad_camion_kmh > 0),
  velocidad_camioneta_kmh numeric not null default 30 check (velocidad_camioneta_kmh > 0),
  radio_semaforo_m numeric not null default 40 check (radio_semaforo_m > 0),
  perdida_arranque_seg numeric not null default 6 check (perdida_arranque_seg >= 0),
  factor_rodeo numeric not null default 1.3 check (factor_rodeo >= 1)
);

-- Cada cálculo de llegada queda guardado con su desglose.
create table public.estimaciones (
  id uuid primary key default gen_random_uuid(),
  espacio_id uuid not null references public.espacios(id) on delete cascade,
  ruta_id uuid references public.rutas(id) on delete cascade,
  traspaso_id uuid references public.traspasos(id) on delete cascade,
  calculada_en timestamptz not null default now(),
  salida timestamptz not null,
  eta timestamptz not null,
  distancia_km numeric not null,
  min_base numeric not null,
  n_semaforos integer not null,
  min_semaforos numeric not null,
  n_escuelas integer not null,
  min_escuelas numeric not null,
  min_total numeric not null,
  detalle jsonb not null
);

-- Datos de portada pública: separados de las tablas de operación.
create table public.vitrina_demo (
  clave text primary key,
  datos jsonb not null
);

create index on public.choferes (espacio_id);
create index on public.perfiles (espacio_id);
create index on public.sucursales (espacio_id);
create index on public.unidades (espacio_id);
create index on public.rutas (espacio_id);
create index on public.traspasos (espacio_id, programado_para);
create index on public.traspasos (chofer_id);
create index on public.cargas (traspaso_id);
create index on public.entregas (espacio_id);
create index on public.semaforos (espacio_id);
create index on public.escuelas (espacio_id);
create index on public.estimaciones (ruta_id, calculada_en desc);
create index on public.estimaciones (traspaso_id, calculada_en desc);

-- ---------------------------------------------------------------------
-- Funciones auxiliares para RLS (devuelven solo datos del propio usuario)
-- ---------------------------------------------------------------------
create or replace function public.mi_espacio() returns uuid
language sql stable security definer set search_path = public as $$
  select espacio_id from public.perfiles where id = auth.uid()
$$;

create or replace function public.mi_rol() returns public.rol_usuario
language sql stable security definer set search_path = public as $$
  select rol from public.perfiles where id = auth.uid()
$$;

create or replace function public.mi_chofer() returns uuid
language sql stable security definer set search_path = public as $$
  select case when rol = 'chofer' then chofer_id end from public.perfiles where id = auth.uid()
$$;

-- ---------------------------------------------------------------------
-- Vista de traspasos: una sola fuente para detalle, chofer y reporte.
-- security_invoker = respeta el RLS de quien consulta.
-- ---------------------------------------------------------------------
create view public.v_traspasos with (security_invoker = true) as
select
  t.id, t.espacio_id, t.folio, t.estado, t.mercancia, t.cantidad, t.presentacion, t.peso_kg,
  t.programado_para, t.compromiso, t.salida_en, t.eta_estimada, t.creado_en,
  t.origen_id, o.nombre as origen,
  t.destino_id, d.nombre as destino, d.direccion as destino_direccion,
  t.unidad_id, u.codigo as unidad, u.tipo as unidad_tipo,
  t.chofer_id, c.nombre as chofer,
  t.ruta_id,
  e.id as entrega_id, e.hora_entrega, e.nota as nota_entrega,
  case
    when e.id is not null and t.compromiso is null then 'sin_compromiso'
    when e.id is not null and e.hora_entrega <= t.compromiso then 'a_tiempo'
    when e.id is not null then 'demorada'
    when t.compromiso is not null and t.compromiso < now() then 'vencida'
    else 'en_plazo'
  end as puntualidad,
  case when e.id is not null and t.compromiso is not null
    then round(extract(epoch from (e.hora_entrega - t.compromiso)) / 60)::int end as desfase_min
from public.traspasos t
join public.sucursales o on o.id = t.origen_id
join public.sucursales d on d.id = t.destino_id
left join public.unidades u on u.id = t.unidad_id
left join public.choferes c on c.id = t.chofer_id
left join public.entregas e on e.traspaso_id = t.id;

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.espacios enable row level security;
alter table public.choferes enable row level security;
alter table public.perfiles enable row level security;
alter table public.sucursales enable row level security;
alter table public.unidades enable row level security;
alter table public.rutas enable row level security;
alter table public.traspasos enable row level security;
alter table public.cargas enable row level security;
alter table public.entregas enable row level security;
alter table public.semaforos enable row level security;
alter table public.escuelas enable row level security;
alter table public.parametros_eta enable row level security;
alter table public.estimaciones enable row level security;
alter table public.vitrina_demo enable row level security;

create policy espacios_propio on public.espacios for select to authenticated using (id = public.mi_espacio());
create policy perfiles_propio on public.perfiles for select to authenticated using (id = auth.uid());

-- Catálogos del espacio: visibles para operador y chofer del mismo espacio.
create policy choferes_espacio on public.choferes for select to authenticated using (espacio_id = public.mi_espacio());
create policy sucursales_espacio on public.sucursales for select to authenticated using (espacio_id = public.mi_espacio());
create policy unidades_espacio on public.unidades for select to authenticated using (espacio_id = public.mi_espacio());
create policy rutas_espacio on public.rutas for select to authenticated using (espacio_id = public.mi_espacio());
create policy semaforos_espacio on public.semaforos for select to authenticated using (espacio_id = public.mi_espacio());
create policy escuelas_espacio on public.escuelas for select to authenticated using (espacio_id = public.mi_espacio());
create policy parametros_espacio on public.parametros_eta for select to authenticated using (espacio_id = public.mi_espacio());

-- Operación: el operador ve todo su espacio; el chofer solo sus asignaciones.
create policy traspasos_lectura on public.traspasos for select to authenticated
  using (espacio_id = public.mi_espacio() and (public.mi_rol() = 'operador' or chofer_id = public.mi_chofer()));
create policy entregas_lectura on public.entregas for select to authenticated
  using (espacio_id = public.mi_espacio() and (public.mi_rol() = 'operador' or chofer_id = public.mi_chofer()));
create policy cargas_lectura on public.cargas for select to authenticated
  using (espacio_id = public.mi_espacio() and exists (select 1 from public.traspasos t where t.id = traspaso_id));
create policy estimaciones_lectura on public.estimaciones for select to authenticated
  using (espacio_id = public.mi_espacio()
         and (traspaso_id is null or exists (select 1 from public.traspasos t where t.id = traspaso_id)));

create policy vitrina_publica on public.vitrina_demo for select to anon, authenticated using (true);

-- ---------------------------------------------------------------------
-- Geometría y estimación de llegada (sin PostGIS)
-- ---------------------------------------------------------------------
create or replace function privado.haversine_m(lat1 float8, lng1 float8, lat2 float8, lng2 float8)
returns float8 language sql immutable as $$
  select 2 * 6371000 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2)
    + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)))
$$;

-- Distancia (m) de un punto a un segmento, proyección local equirectangular.
create or replace function privado.dist_punto_segmento_m(
  plat float8, plng float8, alat float8, alng float8, blat float8, blng float8)
returns float8 language plpgsql immutable as $$
declare
  kx float8 := 111320 * cos(radians(plat));
  ky float8 := 110540;
  ax float8 := (alng - plng) * kx;
  ay float8 := (alat - plat) * ky;
  dx float8 := (blng - alng) * kx;
  dy float8 := (blat - alat) * ky;
  t float8;
begin
  if dx = 0 and dy = 0 then
    return sqrt(ax * ax + ay * ay);
  end if;
  t := greatest(0, least(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy)));
  return sqrt(power(ax + t * dx, 2) + power(ay + t * dy, 2));
end $$;

-- Estima un recorrido: tiempo base por distancia y tipo de unidad,
-- + espera promedio en cada semáforo del trayecto (rojo² / 2·ciclo, más
--   pérdida por frenado/arranque proporcional a la probabilidad de detenerse),
-- + tiempo extra en zonas escolares si se cruzan en horario de entrada/salida
--   (velocidad reducida dentro del radio + congestión fija).
-- Con solo 2 puntos (origen → destino en línea recta) aplica factor de rodeo
-- y un corredor más ancho para detectar semáforos y escuelas.
create or replace function privado.estimar(p_espacio uuid, p_puntos jsonb, p_tipo text, p_salida timestamptz)
returns jsonb language plpgsql stable as $$
declare
  par record;
  v_kmh numeric;
  v_ms float8;
  n int := coalesce(jsonb_array_length(p_puntos), 0);
  i int; j int; piezas int;
  alat float8; alng float8; blat float8; blng float8; seg float8;
  mlat float8; mlng float8;
  dist float8 := 0;
  rodeo float8 := 1;
  radio_sem float8;
  extra_radio float8 := 0;
  s record; e record;
  sem jsonb := '[]'::jsonb;
  esc jsonb := '[]'::jsonb;
  seg_sem float8 := 0; seg_esc float8 := 0;
  n_sem int := 0; n_esc int := 0;
  dmin float8; espera float8;
  metros float8; primer float8; acum float8;
  paso timestamptz; hora_local time; en_horario boolean; extra float8;
  seg_base float8; total float8;
begin
  select coalesce(pe.velocidad_camion_kmh, 24) as v_camion,
         coalesce(pe.velocidad_camioneta_kmh, 30) as v_camioneta,
         coalesce(pe.radio_semaforo_m, 40) as radio,
         coalesce(pe.perdida_arranque_seg, 6) as perdida,
         coalesce(pe.factor_rodeo, 1.3) as rodeo
    into par
    from (select 1) x left join public.parametros_eta pe on pe.espacio_id = p_espacio;

  v_kmh := case when p_tipo = 'camion' then par.v_camion else par.v_camioneta end;
  v_ms := v_kmh / 3.6;
  radio_sem := par.radio;

  if n >= 2 then
    if n = 2 then
      rodeo := par.rodeo;
      radio_sem := greatest(par.radio, 300);
      extra_radio := 150;
    end if;

    for i in 0 .. n - 2 loop
      dist := dist + privado.haversine_m(
        (p_puntos -> i ->> 0)::float8, (p_puntos -> i ->> 1)::float8,
        (p_puntos -> (i + 1) ->> 0)::float8, (p_puntos -> (i + 1) ->> 1)::float8);
    end loop;

    -- Semáforos sobre el trayecto
    for s in select * from public.semaforos where espacio_id = p_espacio and activo order by cruce loop
      dmin := 1e12;
      for i in 0 .. n - 2 loop
        dmin := least(dmin, privado.dist_punto_segmento_m(s.lat, s.lng,
          (p_puntos -> i ->> 0)::float8, (p_puntos -> i ->> 1)::float8,
          (p_puntos -> (i + 1) ->> 0)::float8, (p_puntos -> (i + 1) ->> 1)::float8));
      end loop;
      if dmin <= radio_sem then
        espera := power(s.rojo_seg::float8, 2) / (2 * s.ciclo_seg)
                  + (s.rojo_seg::float8 / s.ciclo_seg) * par.perdida;
        n_sem := n_sem + 1;
        seg_sem := seg_sem + espera;
        sem := sem || jsonb_build_array(jsonb_build_object(
          'id', s.id, 'cruce', s.cruce, 'ciclo_seg', s.ciclo_seg, 'rojo_seg', s.rojo_seg,
          'espera_seg', round(espera::numeric, 1), 'distancia_m', round(dmin::numeric)));
      end if;
    end loop;

    -- Zonas escolares sobre el trayecto
    for e in select * from public.escuelas where espacio_id = p_espacio and activo order by nombre loop
      metros := 0; primer := null; acum := 0;
      for i in 0 .. n - 2 loop
        alat := (p_puntos -> i ->> 0)::float8; alng := (p_puntos -> i ->> 1)::float8;
        blat := (p_puntos -> (i + 1) ->> 0)::float8; blng := (p_puntos -> (i + 1) ->> 1)::float8;
        seg := privado.haversine_m(alat, alng, blat, blng);
        piezas := greatest(1, ceil(seg / 50)::int);
        for j in 0 .. piezas - 1 loop
          mlat := alat + (blat - alat) * (j + 0.5) / piezas;
          mlng := alng + (blng - alng) * (j + 0.5) / piezas;
          if privado.haversine_m(e.lat, e.lng, mlat, mlng) <= e.radio_m + extra_radio then
            metros := metros + seg / piezas;
            if primer is null then primer := acum + seg * j / piezas; end if;
          end if;
        end loop;
        acum := acum + seg;
      end loop;

      if metros > 0 then
        metros := metros * rodeo;
        primer := primer * rodeo;
        paso := p_salida + make_interval(secs => primer / v_ms);
        hora_local := (paso at time zone 'America/Mexico_City')::time;
        en_horario := extract(isodow from (paso at time zone 'America/Mexico_City'))::int = any (e.dias)
          and exists (
            select 1 from jsonb_array_elements(e.horarios) as h(v)
            where hora_local between (h.v ->> 0)::time and (h.v ->> 1)::time);
        extra := case when en_horario
          then greatest(0, metros / (e.velocidad_kmh / 3.6) - metros / v_ms) + e.congestion_min * 60
          else 0 end;
        n_esc := n_esc + 1;
        seg_esc := seg_esc + extra;
        esc := esc || jsonb_build_array(jsonb_build_object(
          'id', e.id, 'nombre', e.nombre, 'nivel', e.nivel,
          'metros_en_zona', round(metros::numeric), 'hora_paso', paso,
          'en_horario', en_horario, 'extra_seg', round(extra::numeric, 1)));
      end if;
    end loop;
  end if;

  dist := dist * rodeo;
  seg_base := dist / v_ms;
  total := seg_base + seg_sem + seg_esc;

  return jsonb_build_object(
    'salida', p_salida,
    'eta', p_salida + make_interval(secs => total),
    'distancia_km', round((dist / 1000)::numeric, 2),
    'velocidad_base_kmh', v_kmh,
    'factor_rodeo', rodeo,
    'linea_recta', n = 2,
    'min_base', round((seg_base / 60)::numeric, 1),
    'n_semaforos', n_sem,
    'min_semaforos', round((seg_sem / 60)::numeric, 1),
    'n_escuelas', n_esc,
    'n_escuelas_en_horario', (select count(*) from jsonb_array_elements(esc) x where (x ->> 'en_horario')::boolean),
    'min_escuelas', round((seg_esc / 60)::numeric, 1),
    'min_total', round((total / 60)::numeric, 1),
    'semaforos', sem,
    'escuelas', esc);
end $$;

create or replace function privado.guardar_estimacion(p_espacio uuid, p_ruta uuid, p_traspaso uuid, p_est jsonb)
returns void language sql as $$
  insert into public.estimaciones (espacio_id, ruta_id, traspaso_id, salida, eta, distancia_km, min_base,
    n_semaforos, min_semaforos, n_escuelas, min_escuelas, min_total, detalle)
  values (p_espacio, p_ruta, p_traspaso, (p_est ->> 'salida')::timestamptz, (p_est ->> 'eta')::timestamptz,
    (p_est ->> 'distancia_km')::numeric, (p_est ->> 'min_base')::numeric,
    (p_est ->> 'n_semaforos')::int, (p_est ->> 'min_semaforos')::numeric,
    (p_est ->> 'n_escuelas')::int, (p_est ->> 'min_escuelas')::numeric,
    (p_est ->> 'min_total')::numeric, p_est)
$$;

create or replace function privado.estimar_ruta(p_ruta uuid) returns jsonb
language plpgsql as $$
declare r record; v_est jsonb;
begin
  select ru.*, u.tipo as unidad_tipo into r
  from public.rutas ru left join public.unidades u on u.id = ru.unidad_id where ru.id = p_ruta;
  if not found then return null; end if;
  v_est := privado.estimar(r.espacio_id, r.geometria, coalesce(r.unidad_tipo, 'camioneta'), coalesce(r.salida, now()));
  perform privado.guardar_estimacion(r.espacio_id, r.id, null, v_est);
  update public.rutas set eta = (v_est ->> 'eta')::timestamptz where id = r.id;
  return v_est;
end $$;

create or replace function privado.geometria_traspaso(p_traspaso uuid) returns jsonb
language sql stable as $$
  select case
    when r.id is not null and jsonb_array_length(r.geometria) >= 2 then r.geometria
    else jsonb_build_array(jsonb_build_array(o.lat, o.lng), jsonb_build_array(d.lat, d.lng))
  end
  from public.traspasos t
  join public.sucursales o on o.id = t.origen_id
  join public.sucursales d on d.id = t.destino_id
  left join public.rutas r on r.id = t.ruta_id
  where t.id = p_traspaso
$$;

create or replace function privado.estimar_traspaso(p_traspaso uuid) returns jsonb
language plpgsql as $$
declare t record; v_est jsonb;
begin
  select tr.*, u.tipo as unidad_tipo into t
  from public.traspasos tr left join public.unidades u on u.id = tr.unidad_id where tr.id = p_traspaso;
  if not found then return null; end if;
  v_est := privado.estimar(t.espacio_id, privado.geometria_traspaso(t.id),
    coalesce(t.unidad_tipo, 'camioneta'), coalesce(t.salida_en, t.programado_para));
  perform privado.guardar_estimacion(t.espacio_id, null, t.id, v_est);
  update public.traspasos set eta_estimada = (v_est ->> 'eta')::timestamptz where id = t.id;
  return v_est;
end $$;

create or replace function privado.recalcular_espacio(p_espacio uuid) returns void
language plpgsql as $$
declare x record;
begin
  for x in select id from public.rutas where espacio_id = p_espacio and estado <> 'completada' loop
    perform privado.estimar_ruta(x.id);
  end loop;
  for x in select id from public.traspasos where espacio_id = p_espacio and estado <> 'entregado' loop
    perform privado.estimar_traspaso(x.id);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Sesión y permisos
-- ---------------------------------------------------------------------
create or replace function privado.perfil_actual() returns public.perfiles
language plpgsql stable as $$
declare p public.perfiles;
begin
  select * into p from public.perfiles where id = auth.uid();
  if not found then
    raise exception 'Tu sesión no tiene un espacio demo. Inicia la demo desde la portada.' using errcode = '28000';
  end if;
  return p;
end $$;

create or replace function privado.requiere_operador() returns public.perfiles
language plpgsql stable as $$
declare p public.perfiles;
begin
  p := privado.perfil_actual();
  if p.rol <> 'operador' then
    raise exception 'Solo el operador puede hacer este cambio.' using errcode = '42501';
  end if;
  return p;
end $$;

-- Validación de entradas con mensajes en español: la UI muestra el mensaje tal cual,
-- así que no se deja que lleguen los textos en inglés de las restricciones CHECK / NOT NULL.
-- Un resultado NULL (p. ej. por un parámetro nulo) también se rechaza.
create or replace function privado.exigir(p_ok boolean, p_mensaje text) returns void
language plpgsql as $$
begin
  if p_ok is not true then
    raise exception '%', p_mensaje using errcode = '22023';
  end if;
end $$;

-- ["HH:MM","HH:MM"] con horas válidas e inicio < fin. Cualquier otra forma (nulos,
-- números, "25:00", texto libre, más o menos de 2 elementos) devuelve false.
create or replace function privado.horario_valido(h jsonb) returns boolean
language plpgsql immutable as $$
begin
  if jsonb_typeof(h) is distinct from 'array' or jsonb_array_length(h) <> 2
     or jsonb_typeof(h -> 0) <> 'string' or jsonb_typeof(h -> 1) <> 'string'
     or (h ->> 0) !~ '^\d{1,2}:\d{2}(:\d{2})?$' or (h ->> 1) !~ '^\d{1,2}:\d{2}(:\d{2})?$' then
    return false;
  end if;
  return (h ->> 0)::time < (h ->> 1)::time;
exception when others then
  return false;
end $$;

-- ---------------------------------------------------------------------
-- Datos ficticios de cada espacio demo
-- ---------------------------------------------------------------------
create or replace function privado.sembrar_demo(p_espacio uuid, p_usuario uuid) returns void
language plpgsql as $$
declare
  v_hoy timestamptz := ((now() at time zone 'America/Mexico_City')::date)::timestamp at time zone 'America/Mexico_City';
  v_ahora timestamptz := date_trunc('minute', now());
  s_cedis uuid; s_nau uuid; s_azc uuid; s_sat uuid; s_ati uuid;
  c_carlos uuid; c_luis uuid; c_ana uuid; c_jorge uuid;
  u_t08 uuid; u_v01 uuid; u_v02 uuid; u_v03 uuid;
  r_t08 uuid; r_norte uuid; r_poniente uuid; r_centro uuid;
  t024 uuid; t025 uuid; t021 uuid; t022 uuid; t023 uuid;
begin
  insert into public.parametros_eta (espacio_id) values (p_espacio) on conflict (espacio_id) do nothing;

  insert into public.sucursales (espacio_id, nombre, tipo, direccion, lat, lng, nodo_x, nodo_y) values
    (p_espacio, 'CEDIS Tlalnepantla', 'cedis', 'Zona industrial, Tlalnepantla de Baz (demo)', 19.5370, -99.1960, 0, 160)
    returning id into s_cedis;
  insert into public.sucursales (espacio_id, nombre, tipo, direccion, lat, lng, nodo_x, nodo_y) values
    (p_espacio, 'Sucursal Naucalpan', 'sucursal', 'Centro de Naucalpan de Juárez (demo)', 19.4790, -99.2370, 420, 40)
    returning id into s_nau;
  insert into public.sucursales (espacio_id, nombre, tipo, direccion, lat, lng, nodo_x, nodo_y) values
    (p_espacio, 'Sucursal Azcapotzalco', 'sucursal', 'Centro de Azcapotzalco, CDMX (demo)', 19.4850, -99.1850, 420, 280)
    returning id into s_azc;
  insert into public.sucursales (espacio_id, nombre, tipo, direccion, lat, lng, nodo_x, nodo_y) values
    (p_espacio, 'Sucursal Satélite', 'sucursal', 'Ciudad Satélite, Naucalpan (demo)', 19.5100, -99.2330, 420, -200)
    returning id into s_sat;
  insert into public.sucursales (espacio_id, nombre, tipo, direccion, lat, lng, nodo_x, nodo_y) values
    (p_espacio, 'Sucursal Atizapán', 'sucursal', 'Atizapán de Zaragoza (demo)', 19.5580, -99.2500, 420, 520)
    returning id into s_ati;

  insert into public.choferes (espacio_id, nombre, telefono, licencia) values
    (p_espacio, 'Carlos Méndez', '55 3187 4021', 'Federal tipo C') returning id into c_carlos;
  insert into public.choferes (espacio_id, nombre, telefono, licencia) values
    (p_espacio, 'Luis Ortega', '55 2290 1187', 'Estatal tipo A') returning id into c_luis;
  insert into public.choferes (espacio_id, nombre, telefono, licencia) values
    (p_espacio, 'Ana Ruiz', '55 4011 7735', 'Estatal tipo A') returning id into c_ana;
  insert into public.choferes (espacio_id, nombre, telefono, licencia) values
    (p_espacio, 'Jorge Salinas', '55 6620 9043', 'Estatal tipo A') returning id into c_jorge;

  insert into public.unidades (espacio_id, codigo, tipo, descripcion, placa, capacidad_kg, estado, chofer_id) values
    (p_espacio, 'T-08', 'camion', 'Camión rígido (caja seca)', '84-AT-9K', 2000, 'en_ruta', c_carlos) returning id into u_t08;
  insert into public.unidades (espacio_id, codigo, tipo, descripcion, placa, capacidad_kg, estado, chofer_id) values
    (p_espacio, 'V-01', 'camioneta', 'Camioneta de reparto', 'NLR-21-07', 900, 'en_ruta', c_ana) returning id into u_v01;
  insert into public.unidades (espacio_id, codigo, tipo, descripcion, placa, capacidad_kg, estado, chofer_id) values
    (p_espacio, 'V-02', 'camioneta', 'Camioneta de reparto', 'NLR-21-08', 900, 'en_ruta', c_luis) returning id into u_v02;
  insert into public.unidades (espacio_id, codigo, tipo, descripcion, placa, capacidad_kg, estado, chofer_id) values
    (p_espacio, 'V-03', 'camioneta', 'Camioneta de reparto', 'NLR-21-09', 900, 'programada', c_jorge) returning id into u_v03;

  insert into public.rutas (espacio_id, nombre, unidad_id, estado, salida, paradas, geometria) values
    (p_espacio, 'Traspaso CEDIS → Naucalpan', u_t08, 'en_ruta', v_ahora - interval '10 minutes',
     jsonb_build_array(
       jsonb_build_object('nombre', 'CEDIS Tlalnepantla', 'lat', 19.5370, 'lng', -99.1960, 'sucursal_id', s_cedis, 'completada', true),
       jsonb_build_object('nombre', 'Periférico · Satélite', 'lat', 19.5100, 'lng', -99.2300, 'sucursal_id', null, 'completada', true),
       jsonb_build_object('nombre', 'Sucursal Naucalpan', 'lat', 19.4790, 'lng', -99.2370, 'sucursal_id', s_nau, 'completada', false)),
     '[[19.5370,-99.1960],[19.5325,-99.2035],[19.5260,-99.2120],[19.5180,-99.2210],[19.5100,-99.2300],[19.5000,-99.2330],[19.4900,-99.2350],[19.4790,-99.2370]]'::jsonb)
    returning id into r_t08;
  insert into public.rutas (espacio_id, nombre, unidad_id, estado, salida, paradas, geometria) values
    (p_espacio, 'Ruta Norte', u_v01, 'en_ruta', v_ahora - interval '40 minutes',
     '[{"nombre":"Parada 1 · Tlalnepantla Centro","lat":19.5420,"lng":-99.1880,"sucursal_id":null,"completada":true},
       {"nombre":"Parada 2 · Los Reyes Ixtacala","lat":19.5450,"lng":-99.1790,"sucursal_id":null,"completada":true},
       {"nombre":"Parada 3 · Valle Dorado","lat":19.5500,"lng":-99.1700,"sucursal_id":null,"completada":false},
       {"nombre":"Parada 4 · Lomas de San Juan","lat":19.5610,"lng":-99.1530,"sucursal_id":null,"completada":false}]'::jsonb,
     '[[19.5370,-99.1960],[19.5420,-99.1880],[19.5450,-99.1790],[19.5500,-99.1700],[19.5560,-99.1610],[19.5610,-99.1530]]'::jsonb)
    returning id into r_norte;
  insert into public.rutas (espacio_id, nombre, unidad_id, estado, salida, paradas, geometria) values
    (p_espacio, 'Ruta Poniente', u_v02, 'en_ruta', v_ahora - interval '15 minutes',
     '[{"nombre":"Parada 1 · San Bartolo","lat":19.4760,"lng":-99.2520,"sucursal_id":null,"completada":true},
       {"nombre":"Parada 2 · El Molinito","lat":19.4820,"lng":-99.2450,"sucursal_id":null,"completada":false},
       {"nombre":"Parada 3 · Lomas Verdes","lat":19.4930,"lng":-99.2380,"sucursal_id":null,"completada":false}]'::jsonb,
     '[[19.4700,-99.2600],[19.4760,-99.2520],[19.4820,-99.2450],[19.4870,-99.2400],[19.4930,-99.2380]]'::jsonb)
    returning id into r_poniente;
  insert into public.rutas (espacio_id, nombre, unidad_id, estado, salida, paradas, geometria) values
    (p_espacio, 'Ruta Centro', u_v03, 'programada', v_ahora + interval '2 hours',
     '[{"nombre":"Parada 1 · Azcapotzalco Centro","lat":19.4850,"lng":-99.1850,"sucursal_id":null,"completada":false},
       {"nombre":"Parada 2 · Av. Cuitláhuac","lat":19.4880,"lng":-99.1750,"sucursal_id":null,"completada":false},
       {"nombre":"Parada 3 · Vallejo","lat":19.4960,"lng":-99.1560,"sucursal_id":null,"completada":false}]'::jsonb,
     '[[19.4850,-99.1850],[19.4880,-99.1750],[19.4920,-99.1650],[19.4960,-99.1560]]'::jsonb)
    returning id into r_centro;

  -- Caso de aceptación (hoy): TR-024 en tránsito, TR-025 programado.
  insert into public.traspasos (espacio_id, folio, origen_id, destino_id, unidad_id, chofer_id, ruta_id, mercancia,
      cantidad, presentacion, peso_kg, programado_para, compromiso, salida_en, estado) values
    (p_espacio, 'TR-024', s_cedis, s_nau, u_t08, c_carlos, r_t08, 'Detergente, limpiador y papel higiénico',
      24, 'cajas', 1480, greatest(v_ahora - interval '40 minutes', v_hoy), v_ahora + interval '2 hours',
      greatest(v_ahora - interval '10 minutes', v_hoy), 'en_transito')
    returning id into t024;
  insert into public.traspasos (espacio_id, folio, origen_id, destino_id, unidad_id, chofer_id, mercancia,
      cantidad, presentacion, peso_kg, programado_para, compromiso, estado) values
    (p_espacio, 'TR-025', s_cedis, s_azc, u_v02, c_luis, 'Abarrotes surtidos', 12, 'cajas', 198,
      v_ahora, v_ahora + interval '4 hours', 'programado')
    returning id into t025;

  -- Historial (días anteriores): a tiempo, demorada y pendiente vencida.
  insert into public.traspasos (espacio_id, folio, origen_id, destino_id, unidad_id, chofer_id, mercancia,
      cantidad, presentacion, peso_kg, programado_para, compromiso, salida_en, estado) values
    (p_espacio, 'TR-021', s_cedis, s_sat, u_v01, c_ana, 'Bebidas y botanas', 18, 'cajas', 410,
      v_ahora - interval '26 hours', v_ahora - interval '23 hours', v_ahora - interval '25 hours', 'entregado')
    returning id into t021;
  insert into public.traspasos (espacio_id, folio, origen_id, destino_id, unidad_id, chofer_id, mercancia,
      cantidad, presentacion, peso_kg, programado_para, compromiso, salida_en, estado) values
    (p_espacio, 'TR-022', s_cedis, s_ati, u_v03, c_jorge, 'Artículos de limpieza', 10, 'cajas', 260,
      v_ahora - interval '27 hours', v_ahora - interval '25 hours', v_ahora - interval '26 hours', 'entregado')
    returning id into t022;
  insert into public.traspasos (espacio_id, folio, origen_id, destino_id, unidad_id, chofer_id, mercancia,
      cantidad, presentacion, peso_kg, programado_para, compromiso, estado) values
    (p_espacio, 'TR-023', s_cedis, s_nau, u_v01, c_ana, 'Papelería', 8, 'cajas', 95,
      v_ahora - interval '30 hours', v_ahora - interval '27 hours', 'programado')
    returning id into t023;

  insert into public.entregas (espacio_id, traspaso_id, chofer_id, registrada_por, hora_entrega, nota) values
    (p_espacio, t021, c_ana, p_usuario, v_ahora - interval '23 hours 20 minutes', 'Recibió encargado de turno'),
    (p_espacio, t022, c_jorge, p_usuario, v_ahora - interval '24 hours 25 minutes', 'Tráfico en Periférico');

  insert into public.cargas (espacio_id, traspaso_id, sku, descripcion, cantidad, presentacion, peso_kg, pallet) values
    (p_espacio, t024, 'ALM-001', 'Detergente en polvo 10 kg', 12, 'Caja (4 pzas)', 720, 'Pallet 1'),
    (p_espacio, t024, 'LIM-002', 'Limpiador multiusos 1 L', 8, 'Caja (12 pzas)', 480, 'Pallet 2'),
    (p_espacio, t024, 'HIG-003', 'Papel higiénico 4 rollos', 4, 'Caja (16 pzas)', 280, 'Pallet 3'),
    (p_espacio, t025, 'ABA-010', 'Arroz 1 kg', 6, 'Caja (20 pzas)', 120, 'Pallet 1'),
    (p_espacio, t025, 'ABA-012', 'Aceite vegetal 1 L', 6, 'Caja (12 pzas)', 78, 'Pallet 1');

  -- Semáforos de ejemplo (ubicaciones aproximadas, no oficiales).
  insert into public.semaforos (espacio_id, cruce, lat, lng, ciclo_seg, rojo_seg) values
    (p_espacio, 'Periférico Norte / Av. Gustavo Baz', 19.53475, -99.19975, 120, 60),
    (p_espacio, 'Periférico Norte / Av. Mario Colín', 19.52925, -99.20775, 110, 55),
    (p_espacio, 'Periférico Norte / Av. Santa Mónica', 19.5260, -99.2120, 100, 45),
    (p_espacio, 'Periférico Norte / Calz. de los Jinetes', 19.5220, -99.2165, 100, 50),
    (p_espacio, 'Periférico / Circuito Centro Comercial', 19.5140, -99.2255, 120, 65),
    (p_espacio, 'Periférico / Av. Lomas Verdes', 19.5050, -99.2315, 110, 50),
    (p_espacio, 'Periférico / Av. 16 de Septiembre', 19.4950, -99.2340, 90, 40),
    (p_espacio, 'Av. 1° de Mayo / Av. Juárez', 19.4845, -99.2360, 90, 45),
    (p_espacio, 'Av. Gustavo Baz / Av. Hidalgo', 19.5395, -99.1920, 100, 50),
    (p_espacio, 'Av. Hidalgo / Calle Ixtacala', 19.5435, -99.1835, 90, 40),
    (p_espacio, 'Av. Ixtacala / Av. de los Barrios', 19.5475, -99.1745, 90, 45),
    (p_espacio, 'Av. de los Barrios / Valle Dorado', 19.5530, -99.1655, 80, 35),
    (p_espacio, 'Av. San Bartolo / Calz. San Agustín', 19.4730, -99.2560, 90, 40),
    (p_espacio, 'Av. Primero de Mayo / El Molinito', 19.4790, -99.2485, 100, 50),
    (p_espacio, 'Av. Lomas Verdes / Blvd. Molinito', 19.4845, -99.2425, 100, 45),
    (p_espacio, 'Av. Azcapotzalco / Av. Cuitláhuac', 19.4865, -99.1800, 120, 60),
    (p_espacio, 'Av. Cuitláhuac / Calz. Vallejo', 19.4900, -99.1700, 120, 55),
    (p_espacio, 'Calz. Vallejo / Av. Ceylán', 19.5110, -99.1905, 110, 50);

  -- Escuelas de ejemplo: zona de velocidad reducida en horario de entrada/salida.
  insert into public.escuelas (espacio_id, nombre, nivel, lat, lng, radio_m, velocidad_kmh, horarios, congestion_min) values
    (p_espacio, 'Primaria Satélite (demo)', 'primaria', 19.5195, -99.2205, 180, 20, '[["07:30","08:30"],["12:30","13:30"]]', 3),
    (p_espacio, 'Secundaria Técnica Naucalpan (demo)', 'secundaria', 19.4870, -99.2340, 160, 20, '[["06:50","07:40"],["13:50","14:40"]]', 2.5),
    (p_espacio, 'Jardín de Niños Tlalnepantla (demo)', 'preescolar', 19.5440, -99.1860, 150, 20, '[["08:45","09:30"],["11:45","12:30"]]', 3),
    (p_espacio, 'Bachillerato Azcapotzalco (demo)', 'bachillerato', 19.4880, -99.1760, 170, 20, '[["06:50","07:30"],["14:00","14:40"]]', 2),
    (p_espacio, 'Primaria vespertina El Molinito (demo)', 'primaria', 19.4790, -99.2480, 150, 20, '[["13:30","14:30"],["18:00","18:45"]]', 3),
    (p_espacio, 'Primaria Vallejo Norte (demo)', 'primaria', 19.5100, -99.1900, 160, 20, '[["07:30","08:30"],["12:30","13:30"]]', 2.5);

  perform privado.recalcular_espacio(p_espacio);
end $$;

-- =====================================================================
-- RPC públicas
-- =====================================================================

create or replace function public.estado_sesion() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p public.perfiles;
begin
  select * into p from public.perfiles where id = auth.uid();
  if not found then
    return jsonb_build_object('usuario', auth.uid(), 'iniciada', false);
  end if;
  return jsonb_build_object(
    'usuario', auth.uid(),
    'iniciada', true,
    'espacio_id', p.espacio_id,
    'rol', p.rol,
    'nombre', p.nombre,
    'chofer', (select jsonb_build_object('id', c.id, 'nombre', c.nombre)
               from public.choferes c where c.id = p.chofer_id and p.rol = 'chofer'),
    'choferes', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'nombre', c.nombre,
        'unidad', (select string_agg(u.codigo, ', ' order by u.codigo) from public.unidades u where u.chofer_id = c.id))
        order by c.nombre)
      from public.choferes c where c.espacio_id = p.espacio_id), '[]'::jsonb));
end $$;

create or replace function public.iniciar_demo() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_esp uuid;
begin
  if v_uid is null then
    raise exception 'Necesitas una sesión para iniciar la demo.' using errcode = '28000';
  end if;
  insert into public.espacios (propietario) values (v_uid)
    on conflict (propietario) do update set propietario = excluded.propietario
    returning id into v_esp;
  perform 1 from public.espacios where id = v_esp for update;
  insert into public.perfiles (id, espacio_id, nombre, rol) values (v_uid, v_esp, 'Operador demo', 'operador')
    on conflict (id) do nothing;
  if not exists (select 1 from public.sucursales where espacio_id = v_esp) then
    perform privado.sembrar_demo(v_esp, v_uid);
  end if;
  return public.estado_sesion();
end $$;

create or replace function public.reiniciar_demo() returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.perfiles;
begin
  p := privado.perfil_actual();
  perform 1 from public.espacios where id = p.espacio_id for update;
  update public.perfiles set rol = 'operador', chofer_id = null where id = p.id;
  delete from public.entregas where espacio_id = p.espacio_id;
  delete from public.estimaciones where espacio_id = p.espacio_id;
  delete from public.cargas where espacio_id = p.espacio_id;
  delete from public.traspasos where espacio_id = p.espacio_id;
  delete from public.rutas where espacio_id = p.espacio_id;
  delete from public.unidades where espacio_id = p.espacio_id;
  delete from public.choferes where espacio_id = p.espacio_id;
  delete from public.sucursales where espacio_id = p.espacio_id;
  delete from public.semaforos where espacio_id = p.espacio_id;
  delete from public.escuelas where espacio_id = p.espacio_id;
  delete from public.parametros_eta where espacio_id = p.espacio_id;
  perform privado.sembrar_demo(p.espacio_id, p.id);
  return public.estado_sesion();
end $$;

-- En la demo, el visitante cambia de rol dentro de su propio espacio.
-- En producción el rol lo asignaría un administrador.
create or replace function public.cambiar_rol(p_rol text, p_chofer uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.perfiles;
begin
  p := privado.perfil_actual();
  if p_rol = 'operador' then
    update public.perfiles set rol = 'operador', chofer_id = null where id = p.id;
  elsif p_rol = 'chofer' then
    if not exists (select 1 from public.choferes where id = p_chofer and espacio_id = p.espacio_id) then
      raise exception 'Ese chofer no existe en tu espacio demo.' using errcode = 'P0002';
    end if;
    update public.perfiles set rol = 'chofer', chofer_id = p_chofer where id = p.id;
  else
    raise exception 'Rol no válido: %', p_rol using errcode = '22023';
  end if;
  return public.estado_sesion();
end $$;

-- Lecturas (security invoker: RLS decide qué ve cada rol) -----------------

create or replace function public.tablero_traspasos() returns jsonb
language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'sucursales', coalesce((select jsonb_agg(to_jsonb(s) order by s.tipo, s.nombre) from public.sucursales s where s.espacio_id = public.mi_espacio()), '[]'::jsonb),
    'traspasos', coalesce((
      select jsonb_agg(to_jsonb(v) || jsonb_build_object(
        'estimacion', (select es.detalle from public.estimaciones es where es.traspaso_id = v.id order by es.calculada_en desc limit 1))
        order by v.folio desc)
      from public.v_traspasos v where v.espacio_id = public.mi_espacio()), '[]'::jsonb),
    'unidades', coalesce((
      select jsonb_agg(jsonb_build_object('id', u.id, 'codigo', u.codigo, 'tipo', u.tipo, 'descripcion', u.descripcion,
        'capacidad_kg', u.capacidad_kg, 'estado', u.estado, 'chofer_id', u.chofer_id) order by u.codigo)
      from public.unidades u where u.espacio_id = public.mi_espacio()), '[]'::jsonb),
    'choferes', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'nombre', c.nombre, 'telefono', c.telefono) order by c.nombre)
      from public.choferes c where c.espacio_id = public.mi_espacio()), '[]'::jsonb))
$$;

create or replace function privado.ruta_json(r public.rutas) returns jsonb
language sql stable as $$
  select to_jsonb(r) || jsonb_build_object(
    'paradas_total', jsonb_array_length(r.paradas),
    'paradas_completadas', (select count(*) from jsonb_array_elements(r.paradas) q where coalesce((q ->> 'completada')::boolean, false)))
$$;

create or replace function public.flota() returns jsonb
language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'unidades', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', u.id, 'codigo', u.codigo, 'tipo', u.tipo, 'descripcion', u.descripcion, 'placa', u.placa,
        'capacidad_kg', u.capacidad_kg, 'estado', u.estado,
        'chofer', (select jsonb_build_object('id', c.id, 'nombre', c.nombre, 'telefono', c.telefono)
                   from public.choferes c where c.id = u.chofer_id),
        'ruta', (select privado.ruta_json(r) from public.rutas r where r.unidad_id = u.id
                 order by (r.estado = 'en_ruta') desc, (r.estado = 'programada') desc, r.salida desc nulls last limit 1),
        'traspaso_activo', (select to_jsonb(v) from public.v_traspasos v where v.unidad_id = u.id and v.estado <> 'entregado'
                            order by (v.estado = 'en_transito') desc, v.programado_para limit 1),
        'carga_kg', coalesce((select sum(coalesce(t.peso_kg, 0)) from public.traspasos t
                              where t.unidad_id = u.id and t.estado = 'en_transito'), 0))
        order by u.tipo, u.codigo)
      from public.unidades u where u.espacio_id = public.mi_espacio()), '[]'::jsonb),
    'sucursales', coalesce((select jsonb_agg(to_jsonb(s) order by s.nombre) from public.sucursales s where s.espacio_id = public.mi_espacio()), '[]'::jsonb),
    'semaforos', coalesce((select jsonb_agg(to_jsonb(x) order by x.cruce) from public.semaforos x where x.espacio_id = public.mi_espacio()), '[]'::jsonb),
    'escuelas', coalesce((select jsonb_agg(to_jsonb(x) order by x.nombre) from public.escuelas x where x.espacio_id = public.mi_espacio()), '[]'::jsonb))
$$;

create or replace function public.detalle_unidad(p_codigo text) returns jsonb
language plpgsql stable security invoker set search_path = public as $$
declare u public.unidades; r public.rutas;
begin
  select * into u from public.unidades where codigo = p_codigo and espacio_id = public.mi_espacio();
  if not found then
    raise exception 'Unidad % no encontrada.', p_codigo using errcode = 'P0002';
  end if;
  select * into r from public.rutas where unidad_id = u.id
    order by (estado = 'en_ruta') desc, (estado = 'programada') desc, salida desc nulls last limit 1;
  return jsonb_build_object(
    'unidad', to_jsonb(u),
    'chofer', (select to_jsonb(c) from public.choferes c where c.id = u.chofer_id),
    'ruta', case when r.id is null then null else privado.ruta_json(r) end,
    'estimacion', (select es.detalle from public.estimaciones es where es.ruta_id = r.id order by es.calculada_en desc limit 1),
    'traspasos', coalesce((
      select jsonb_agg(to_jsonb(v) || jsonb_build_object(
        'estimacion', (select es.detalle from public.estimaciones es where es.traspaso_id = v.id order by es.calculada_en desc limit 1))
        order by (v.estado = 'en_transito') desc, (v.estado = 'programado') desc, v.programado_para desc)
      from public.v_traspasos v where v.unidad_id = u.id), '[]'::jsonb),
    'carga', coalesce((
      select jsonb_agg(to_jsonb(ca) || jsonb_build_object('folio', t.folio) order by ca.pallet, ca.sku)
      from public.cargas ca join public.traspasos t on t.id = ca.traspaso_id
      where t.unidad_id = u.id and t.estado <> 'entregado'), '[]'::jsonb),
    'sucursales', coalesce((select jsonb_agg(to_jsonb(s) order by s.nombre) from public.sucursales s where s.espacio_id = public.mi_espacio()), '[]'::jsonb),
    'semaforos', coalesce((select jsonb_agg(to_jsonb(x) order by x.cruce) from public.semaforos x where x.espacio_id = public.mi_espacio()), '[]'::jsonb),
    'escuelas', coalesce((select jsonb_agg(to_jsonb(x) order by x.nombre) from public.escuelas x where x.espacio_id = public.mi_espacio()), '[]'::jsonb));
end $$;

create or replace function public.capa_vial() returns jsonb
language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'semaforos', coalesce((select jsonb_agg(to_jsonb(x) order by x.cruce) from public.semaforos x where x.espacio_id = public.mi_espacio()), '[]'::jsonb),
    'escuelas', coalesce((select jsonb_agg(to_jsonb(x) order by x.nombre) from public.escuelas x where x.espacio_id = public.mi_espacio()), '[]'::jsonb),
    'parametros', (select to_jsonb(pe) from public.parametros_eta pe where pe.espacio_id = public.mi_espacio()),
    'sucursales', coalesce((select jsonb_agg(to_jsonb(s) order by s.nombre) from public.sucursales s where s.espacio_id = public.mi_espacio()), '[]'::jsonb),
    'rutas', coalesce((
      select jsonb_agg(privado.ruta_json(r) || jsonb_build_object(
        'unidad', u.codigo, 'unidad_tipo', u.tipo,
        'estimacion', (select es.detalle from public.estimaciones es where es.ruta_id = r.id order by es.calculada_en desc limit 1),
        'estimaciones_guardadas', (select count(*) from public.estimaciones es where es.ruta_id = r.id))
        order by (r.estado = 'en_ruta') desc, r.nombre)
      from public.rutas r left join public.unidades u on u.id = r.unidad_id
      where r.espacio_id = public.mi_espacio()), '[]'::jsonb))
$$;

create or replace function public.mis_entregas() returns jsonb
language plpgsql stable security invoker set search_path = public as $$
declare v_chofer uuid := public.mi_chofer();
begin
  if v_chofer is null then
    raise exception 'Cambia al rol de chofer para ver tus entregas.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'chofer', (select jsonb_build_object('id', c.id, 'nombre', c.nombre, 'telefono', c.telefono)
               from public.choferes c where c.id = v_chofer),
    'entregas', coalesce((
      select jsonb_agg(
               to_jsonb(v) || jsonb_build_object('estimacion',
                 (select es.detalle from public.estimaciones es where es.traspaso_id = v.id order by es.calculada_en desc limit 1))
               order by (v.estado = 'entregado'), v.compromiso nulls last, v.folio)
      from public.v_traspasos v where v.chofer_id = v_chofer and v.espacio_id = public.mi_espacio()), '[]'::jsonb));
end $$;

create or replace function public.reporte(
  p_desde date, p_hasta date,
  p_destino uuid default null, p_unidad uuid default null, p_chofer uuid default null, p_estado text default null)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
begin
  if public.mi_rol() is distinct from 'operador' then
    raise exception 'El reporte general es para el operador.' using errcode = '42501';
  end if;
  return (
    with pob as (
      select v.* from public.v_traspasos v
      where v.espacio_id = public.mi_espacio()
        and (v.programado_para at time zone 'America/Mexico_City')::date between p_desde and p_hasta
        and (p_destino is null or v.destino_id = p_destino)
        and (p_unidad is null or v.unidad_id = p_unidad)
        and (p_chofer is null or v.chofer_id = p_chofer)
    ), k as (
      select
        count(*) as programados,
        count(*) filter (where entrega_id is not null) as entregados,
        count(*) filter (where entrega_id is null) as pendientes,
        count(*) filter (where entrega_id is not null and compromiso is not null) as con_compromiso,
        count(*) filter (where puntualidad = 'a_tiempo') as a_tiempo,
        count(*) filter (where puntualidad = 'demorada') as demoradas,
        count(*) filter (where puntualidad = 'vencida') as vencidas
      from pob
    )
    select jsonb_build_object(
      'kpis', jsonb_build_object(
        'programados', k.programados,
        'entregados', k.entregados,
        'pendientes', k.pendientes,
        'pct_completado', case when k.programados > 0 then round(100.0 * k.entregados / k.programados, 1) end,
        'pct_puntual', case when k.con_compromiso > 0 then round(100.0 * k.a_tiempo / k.con_compromiso, 1) end,
        'demoradas', k.demoradas,
        'vencidas', k.vencidas,
        'con_compromiso', k.con_compromiso),
      'filas', coalesce((
        select jsonb_agg(to_jsonb(pob) order by pob.programado_para desc, pob.folio desc)
        from pob where p_estado is null or pob.estado::text = p_estado), '[]'::jsonb),
      'generado_en', now())
    from k);
end $$;

create or replace function public.vitrina() returns jsonb
language sql stable security invoker set search_path = public as $$
  select coalesce(jsonb_object_agg(clave, datos), '{}'::jsonb) from public.vitrina_demo
$$;

-- Escrituras del operador ------------------------------------------------

create or replace function public.crear_sucursal(
  p_nombre text, p_lat double precision, p_lng double precision,
  p_direccion text default null, p_nodo_x double precision default 0, p_nodo_y double precision default 0,
  p_tipo text default 'sucursal')
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.perfiles; s public.sucursales;
begin
  p := privado.requiere_operador();
  perform privado.exigir(coalesce(trim(p_nombre), '') <> '', 'Indica el nombre de la sucursal.');
  perform privado.exigir(p_lat between -90 and 90 and p_lng between -180 and 180, 'Latitud o longitud fuera de rango.');
  perform privado.exigir(coalesce(p_tipo, 'sucursal') in ('cedis', 'sucursal'), 'Tipo de sucursal no válido (cedis o sucursal).');
  insert into public.sucursales (espacio_id, nombre, tipo, direccion, lat, lng, nodo_x, nodo_y)
  values (p.espacio_id, trim(p_nombre), coalesce(p_tipo, 'sucursal'), nullif(trim(p_direccion), ''), p_lat, p_lng,
          coalesce(p_nodo_x, 0), coalesce(p_nodo_y, 0))
  returning * into s;
  return to_jsonb(s);
end $$;

create or replace function public.actualizar_sucursal(
  p_id uuid, p_nombre text, p_lat double precision, p_lng double precision, p_direccion text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.perfiles; s public.sucursales;
begin
  p := privado.requiere_operador();
  perform privado.exigir(coalesce(trim(p_nombre), '') <> '', 'Indica el nombre de la sucursal.');
  perform privado.exigir(p_lat between -90 and 90 and p_lng between -180 and 180, 'Latitud o longitud fuera de rango.');
  update public.sucursales set nombre = trim(p_nombre), lat = p_lat, lng = p_lng, direccion = nullif(trim(p_direccion), '')
  where id = p_id and espacio_id = p.espacio_id returning * into s;
  if s.id is null then raise exception 'Sucursal no encontrada.' using errcode = 'P0002'; end if;
  perform privado.recalcular_espacio(p.espacio_id);
  return to_jsonb(s);
end $$;

-- Solo cambia la posición en el lienzo; la ubicación geográfica se edita en la ficha.
create or replace function public.mover_nodo(p_id uuid, p_x double precision, p_y double precision)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.perfiles;
begin
  p := privado.requiere_operador();
  update public.sucursales set nodo_x = p_x, nodo_y = p_y where id = p_id and espacio_id = p.espacio_id;
  if not found then raise exception 'Sucursal no encontrada.' using errcode = 'P0002'; end if;
  return jsonb_build_object('id', p_id, 'nodo_x', p_x, 'nodo_y', p_y);
end $$;

create or replace function public.crear_traspaso(
  p_origen uuid, p_destino uuid, p_mercancia text, p_cantidad integer,
  p_unidad uuid default null, p_chofer uuid default null, p_peso_kg numeric default null,
  p_programado_para timestamptz default null, p_compromiso timestamptz default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  p public.perfiles; v_id uuid; v_folio text; v_est jsonb; v_chofer uuid := p_chofer;
begin
  p := privado.requiere_operador();
  if p_origen = p_destino then raise exception 'El origen y el destino deben ser distintos.' using errcode = '22023'; end if;
  if coalesce(p_cantidad, 0) <= 0 then raise exception 'La cantidad debe ser mayor que cero.' using errcode = '22023'; end if;
  if coalesce(trim(p_mercancia), '') = '' then raise exception 'Indica la mercancía.' using errcode = '22023'; end if;
  perform privado.exigir(p_peso_kg is null or p_peso_kg >= 0, 'El peso no puede ser negativo.');
  if (select count(*) from public.sucursales where id in (p_origen, p_destino) and espacio_id = p.espacio_id) <> 2 then
    raise exception 'Origen o destino no válidos.' using errcode = 'P0002';
  end if;
  if p_unidad is not null and not exists (select 1 from public.unidades where id = p_unidad and espacio_id = p.espacio_id) then
    raise exception 'Unidad no válida.' using errcode = 'P0002';
  end if;
  if v_chofer is null and p_unidad is not null then
    select chofer_id into v_chofer from public.unidades where id = p_unidad;
  end if;
  if v_chofer is not null and not exists (select 1 from public.choferes where id = v_chofer and espacio_id = p.espacio_id) then
    raise exception 'Chofer no válido.' using errcode = 'P0002';
  end if;

  perform 1 from public.espacios where id = p.espacio_id for update;
  select 'TR-' || lpad((coalesce(max(substring(folio from 'TR-(\d+)')::int), 0) + 1)::text, 3, '0')
    into v_folio from public.traspasos where espacio_id = p.espacio_id;

  insert into public.traspasos (espacio_id, folio, origen_id, destino_id, unidad_id, chofer_id, mercancia, cantidad,
      peso_kg, programado_para, compromiso, estado)
  values (p.espacio_id, v_folio, p_origen, p_destino, p_unidad, v_chofer, trim(p_mercancia), p_cantidad,
      p_peso_kg, coalesce(p_programado_para, date_trunc('minute', now())), p_compromiso, 'programado')
  returning id into v_id;

  v_est := privado.estimar_traspaso(v_id);
  if p_compromiso is null then
    -- Compromiso sugerido: llegada estimada (con semáforos y escuelas) + 15 min de margen.
    update public.traspasos
      set compromiso = date_trunc('minute', (v_est ->> 'eta')::timestamptz + interval '15 minutes')
      where id = v_id;
  end if;
  return (select to_jsonb(v) || jsonb_build_object('estimacion', v_est) from public.v_traspasos v where v.id = v_id);
end $$;

-- El operador marca la salida: programado → en_transito.
create or replace function public.despachar_traspaso(p_traspaso uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.perfiles; t public.traspasos; v_est jsonb;
begin
  p := privado.requiere_operador();
  select * into t from public.traspasos where id = p_traspaso and espacio_id = p.espacio_id for update;
  if not found then raise exception 'Traspaso no encontrado.' using errcode = 'P0002'; end if;
  if t.estado <> 'programado' then
    raise exception 'El folio % ya no está programado (estado: %).', t.folio, t.estado using errcode = '22023';
  end if;
  if t.unidad_id is null or t.chofer_id is null then
    raise exception 'Asigna unidad y chofer antes de despachar.' using errcode = '22023';
  end if;
  update public.traspasos set estado = 'en_transito', salida_en = now() where id = t.id;
  update public.unidades set estado = 'en_ruta' where id = t.unidad_id;
  v_est := privado.estimar_traspaso(t.id);
  return (select to_jsonb(v) || jsonb_build_object('estimacion', v_est) from public.v_traspasos v where v.id = t.id);
end $$;

-- Confirmación de entrega del chofer: una sola transacción, idempotente.
create or replace function public.confirmar_entrega(p_traspaso uuid, p_nota text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.perfiles; t public.traspasos; e public.entregas;
begin
  p := privado.perfil_actual();
  if p.rol <> 'chofer' or p.chofer_id is null then
    raise exception 'Solo el chofer asignado puede confirmar la entrega.' using errcode = '42501';
  end if;
  select * into t from public.traspasos where id = p_traspaso and espacio_id = p.espacio_id for update;
  if not found then raise exception 'Traspaso no encontrado.' using errcode = 'P0002'; end if;
  if t.chofer_id is distinct from p.chofer_id then
    raise exception 'El folio % no está asignado a ti.', t.folio using errcode = '42501';
  end if;

  select * into e from public.entregas where traspaso_id = t.id;
  if found then
    -- Solicitud repetida: devuelve la confirmación existente, sin duplicar.
    return jsonb_build_object('entrega', to_jsonb(e), 'ya_existia', true, 'folio', t.folio, 'estado', t.estado);
  end if;
  if t.estado <> 'en_transito' then
    raise exception 'El folio % no está en tránsito (estado: %).', t.folio, t.estado using errcode = '22023';
  end if;

  insert into public.entregas (espacio_id, traspaso_id, chofer_id, registrada_por, nota)
  values (p.espacio_id, t.id, p.chofer_id, auth.uid(), nullif(trim(p_nota), ''))
  returning * into e;

  update public.traspasos set estado = 'entregado' where id = t.id;
  update public.unidades u set estado = 'disponible'
    where u.id = t.unidad_id
      and not exists (select 1 from public.traspasos x where x.unidad_id = u.id and x.estado = 'en_transito');
  if t.ruta_id is not null then
    update public.rutas r set paradas = coalesce((
        select jsonb_agg(case when (q ->> 'sucursal_id') = t.destino_id::text
                              then q || '{"completada": true}'::jsonb else q end order by o)
        from jsonb_array_elements(r.paradas) with ordinality as a(q, o)), '[]'::jsonb)
      where r.id = t.ruta_id;
    update public.rutas r set estado = 'completada'
      where r.id = t.ruta_id
        and not exists (select 1 from jsonb_array_elements(r.paradas) q
                        where not coalesce((q ->> 'completada')::boolean, false));
  end if;
  return jsonb_build_object('entrega', to_jsonb(e), 'ya_existia', false, 'folio', t.folio, 'estado', 'entregado');
end $$;

-- Capa vial: semáforos, escuelas y parámetros (operador) -----------------

create or replace function public.guardar_semaforo(
  p_cruce text, p_lat double precision, p_lng double precision, p_ciclo_seg integer, p_rojo_seg integer,
  p_activo boolean default true, p_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.perfiles;
begin
  p := privado.requiere_operador();
  perform privado.exigir(coalesce(trim(p_cruce), '') <> '', 'Indica el cruce del semáforo.');
  perform privado.exigir(p_lat between -90 and 90 and p_lng between -180 and 180, 'Latitud o longitud fuera de rango.');
  perform privado.exigir(p_ciclo_seg between 20 and 300, 'El ciclo del semáforo debe durar entre 20 y 300 segundos.');
  perform privado.exigir(p_rojo_seg >= 0 and p_rojo_seg < p_ciclo_seg, 'La luz roja debe durar menos que el ciclo completo.');
  if p_id is null then
    insert into public.semaforos (espacio_id, cruce, lat, lng, ciclo_seg, rojo_seg, activo)
    values (p.espacio_id, trim(p_cruce), p_lat, p_lng, p_ciclo_seg, p_rojo_seg, coalesce(p_activo, true));
  else
    update public.semaforos set cruce = trim(p_cruce), lat = p_lat, lng = p_lng, ciclo_seg = p_ciclo_seg,
      rojo_seg = p_rojo_seg, activo = coalesce(p_activo, true)
    where id = p_id and espacio_id = p.espacio_id;
    if not found then raise exception 'Semáforo no encontrado.' using errcode = 'P0002'; end if;
  end if;
  perform privado.recalcular_espacio(p.espacio_id);
  return public.capa_vial();
end $$;

create or replace function public.eliminar_semaforo(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.perfiles;
begin
  p := privado.requiere_operador();
  delete from public.semaforos where id = p_id and espacio_id = p.espacio_id;
  perform privado.recalcular_espacio(p.espacio_id);
  return public.capa_vial();
end $$;

create or replace function public.guardar_escuela(
  p_nombre text, p_lat double precision, p_lng double precision,
  p_nivel text default 'primaria', p_radio_m integer default 150, p_velocidad_kmh numeric default 20,
  p_horarios jsonb default '[["07:30","08:30"],["13:00","14:00"]]'::jsonb, p_congestion_min numeric default 2,
  p_activo boolean default true, p_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.perfiles; h jsonb;
begin
  p := privado.requiere_operador();
  perform privado.exigir(coalesce(trim(p_nombre), '') <> '', 'Indica el nombre de la escuela.');
  perform privado.exigir(p_lat between -90 and 90 and p_lng between -180 and 180, 'Latitud o longitud fuera de rango.');
  perform privado.exigir(coalesce(p_radio_m, 150) between 20 and 1000, 'El radio de la zona escolar debe estar entre 20 y 1000 m.');
  perform privado.exigir(coalesce(p_velocidad_kmh, 20) > 0, 'La velocidad en zona escolar debe ser mayor que cero.');
  perform privado.exigir(coalesce(p_congestion_min, 2) >= 0, 'Los minutos de congestión no pueden ser negativos.');
  -- Antes: un horario nulo pasaba (["07:30", null] → comparación NULL → IF no se cumple) y se guardaba;
  -- y "25:00", "abc" o números devolvían errores de conversión en inglés.
  perform privado.exigir(jsonb_typeof(p_horarios) = 'array', 'Horarios inválidos: usa [["07:30","08:30"], ...].');
  for h in select value from jsonb_array_elements(p_horarios) loop
    perform privado.exigir(privado.horario_valido(h),
      'Cada horario debe ser ["inicio","fin"] en formato HH:MM, con inicio antes del fin.');
  end loop;
  if p_id is null then
    insert into public.escuelas (espacio_id, nombre, nivel, lat, lng, radio_m, velocidad_kmh, horarios, congestion_min, activo)
    values (p.espacio_id, trim(p_nombre), coalesce(p_nivel, 'primaria'), p_lat, p_lng, coalesce(p_radio_m, 150),
            coalesce(p_velocidad_kmh, 20), p_horarios, coalesce(p_congestion_min, 2), coalesce(p_activo, true));
  else
    update public.escuelas set nombre = trim(p_nombre), nivel = coalesce(p_nivel, 'primaria'), lat = p_lat, lng = p_lng,
      radio_m = coalesce(p_radio_m, 150), velocidad_kmh = coalesce(p_velocidad_kmh, 20), horarios = p_horarios,
      congestion_min = coalesce(p_congestion_min, 2), activo = coalesce(p_activo, true)
    where id = p_id and espacio_id = p.espacio_id;
    if not found then raise exception 'Escuela no encontrada.' using errcode = 'P0002'; end if;
  end if;
  perform privado.recalcular_espacio(p.espacio_id);
  return public.capa_vial();
end $$;

create or replace function public.eliminar_escuela(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.perfiles;
begin
  p := privado.requiere_operador();
  delete from public.escuelas where id = p_id and espacio_id = p.espacio_id;
  perform privado.recalcular_espacio(p.espacio_id);
  return public.capa_vial();
end $$;

create or replace function public.guardar_parametros_eta(
  p_velocidad_camion_kmh numeric, p_velocidad_camioneta_kmh numeric, p_radio_semaforo_m numeric,
  p_perdida_arranque_seg numeric, p_factor_rodeo numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.perfiles;
begin
  p := privado.requiere_operador();
  perform privado.exigir(p_velocidad_camion_kmh > 0 and p_velocidad_camioneta_kmh > 0, 'Las velocidades deben ser mayores que cero.');
  perform privado.exigir(p_radio_semaforo_m > 0, 'El radio de detección de semáforos debe ser mayor que cero.');
  perform privado.exigir(p_perdida_arranque_seg >= 0, 'La pérdida por frenado y arranque no puede ser negativa.');
  perform privado.exigir(p_factor_rodeo >= 1, 'El factor de rodeo debe ser 1 o mayor.');
  insert into public.parametros_eta (espacio_id, velocidad_camion_kmh, velocidad_camioneta_kmh, radio_semaforo_m,
      perdida_arranque_seg, factor_rodeo)
  values (p.espacio_id, p_velocidad_camion_kmh, p_velocidad_camioneta_kmh, p_radio_semaforo_m, p_perdida_arranque_seg, p_factor_rodeo)
  on conflict (espacio_id) do update set
    velocidad_camion_kmh = excluded.velocidad_camion_kmh, velocidad_camioneta_kmh = excluded.velocidad_camioneta_kmh,
    radio_semaforo_m = excluded.radio_semaforo_m, perdida_arranque_seg = excluded.perdida_arranque_seg,
    factor_rodeo = excluded.factor_rodeo;
  perform privado.recalcular_espacio(p.espacio_id);
  return public.capa_vial();
end $$;

create or replace function public.recalcular_etas() returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.perfiles;
begin
  p := privado.requiere_operador();
  perform privado.recalcular_espacio(p.espacio_id);
  return public.capa_vial();
end $$;

-- Vista previa sin guardar: ¿cómo cambia la llegada si sale a otra hora?
create or replace function public.simular_estimacion(p_ruta uuid, p_salida timestamptz) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.perfiles; r record;
begin
  p := privado.perfil_actual();
  select ru.*, u.tipo as unidad_tipo into r
  from public.rutas ru left join public.unidades u on u.id = ru.unidad_id
  where ru.id = p_ruta and ru.espacio_id = p.espacio_id;
  if not found then raise exception 'Ruta no encontrada.' using errcode = 'P0002'; end if;
  return privado.estimar(p.espacio_id, r.geometria, coalesce(r.unidad_tipo, 'camioneta'), coalesce(p_salida, now()));
end $$;

-- ---------------------------------------------------------------------
-- Portada pública (datos ficticios, separados de la operación)
-- ---------------------------------------------------------------------
insert into public.vitrina_demo (clave, datos) values
  ('red', '{
    "sucursales": [
      {"nombre": "CEDIS Tlalnepantla", "tipo": "cedis", "lat": 19.5370, "lng": -99.1960},
      {"nombre": "Sucursal Naucalpan", "tipo": "sucursal", "lat": 19.4790, "lng": -99.2370},
      {"nombre": "Sucursal Azcapotzalco", "tipo": "sucursal", "lat": 19.4850, "lng": -99.1850},
      {"nombre": "Sucursal Satélite", "tipo": "sucursal", "lat": 19.5100, "lng": -99.2330},
      {"nombre": "Sucursal Atizapán", "tipo": "sucursal", "lat": 19.5580, "lng": -99.2500}
    ],
    "traspasos": [
      {"folio": "TR-024", "origen": "CEDIS Tlalnepantla", "destino": "Sucursal Naucalpan", "cantidad": 24, "unidad": "T-08", "estado": "en_transito"},
      {"folio": "TR-025", "origen": "CEDIS Tlalnepantla", "destino": "Sucursal Azcapotzalco", "cantidad": 12, "unidad": "V-02", "estado": "programado"}
    ],
    "unidades": 4,
    "semaforos": 18,
    "escuelas": 6
  }'::jsonb)
on conflict (clave) do update set datos = excluded.datos;

-- ---------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------
revoke all on schema privado from public;
revoke execute on all functions in schema privado from public;
grant usage on schema privado to authenticated;
-- Solo este auxiliar de lectura se usa desde funciones security invoker.
grant execute on function privado.ruta_json(public.rutas) to authenticated;
grant usage on schema public to anon, authenticated;

revoke all on all tables in schema public from anon, authenticated;
grant select on all tables in schema public to authenticated;
grant select on public.vitrina_demo to anon;

revoke execute on all functions in schema public from public;
revoke execute on all functions in schema public from anon;
grant execute on all functions in schema public to authenticated;
grant execute on function public.vitrina() to anon;
