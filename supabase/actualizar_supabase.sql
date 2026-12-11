-- Ruta Control: actualización para un proyecto Supabase que ya tiene la migración base.
-- Pégalo completo en Supabase > SQL Editor y presiona Run.
-- Funciones de la base actualizadas: public.mis_entregas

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

-- =====================================================================
-- Ruta Control · Flota 3D, plan de carga e inventario
-- Se aplica después de 20261210000000_ruta_control.sql (no la modifica).
--
--  · Catálogo GLOBAL de modelos de vehículo (medidas interiores de la caja
--    de carga, capacidad y carrocería) para el modelado 3D paramétrico.
--  · Cada unidad tiene un modelo; la carga a bordo se controla por peso y
--    por volumen contra ese modelo.
--  · Inventario por espacio: productos (medidas y peso POR CAJA),
--    existencias por sucursal y un REGISTRO (bitácora) inmutable de
--    movimientos con la existencia resultante exacta de cada uno.
--
-- Mismo modelo de seguridad que la base: toda escritura pasa por RPC
-- SECURITY DEFINER con chequeo de rol; dentro de ellas el RLS no aplica,
-- así que TODA lectura filtra explícitamente por espacio.
-- Unidades: vehículo en METROS; cajas en CENTÍMETROS y KG por caja.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Catálogo global de modelos de vehículo
-- ---------------------------------------------------------------------
create table public.modelos_vehiculo (
  id text primary key check (id ~ '^[a-z0-9-]+$'),
  nombre text not null check (length(trim(nombre)) > 0),
  tipo text not null check (tipo in ('camion', 'camioneta')),
  descripcion text not null default '',
  capacidad_kg numeric not null check (capacidad_kg > 0),
  -- caja de carga INTERIOR (m)
  largo_m numeric not null check (largo_m > 0),
  ancho_m numeric not null check (ancho_m > 0),
  alto_m numeric not null check (alto_m > 0),
  volumen_m3 numeric generated always as (round(largo_m * ancho_m * alto_m, 3)) stored,
  carroceria text not null check (carroceria in ('van', 'cabina')),
  ejes smallint not null default 2 check (ejes in (2, 3)),
  color text not null default '#F2F2F0' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  orden integer not null default 0
);

insert into public.modelos_vehiculo (id, nombre, tipo, descripcion, capacidad_kg, largo_m, ancho_m, alto_m, carroceria, ejes, color, orden) values
  ('van-compacta', 'Van compacta', 'camioneta',
   'Van de reparto urbano con caja integrada; entra en calles angostas. Medidas de referencia (demo).',
   900, 2.6, 1.6, 1.4, 'van', 2, '#F4F4F2', 10),
  ('van-alta', 'Van de techo alto', 'camioneta',
   'Van larga de techo alto para paquetería voluminosa. Medidas de referencia (demo).',
   1400, 3.7, 1.75, 1.9, 'van', 2, '#ECEDEF', 20),
  ('camion-2t', 'Camión ligero 2 t caja seca', 'camion',
   'Cabina con caja seca para traspasos entre CEDIS y sucursales. Medidas de referencia (demo).',
   2000, 4.0, 2.1, 2.0, 'cabina', 2, '#F7F7F5', 30),
  ('camion-35', 'Camión 3.5 t caja seca', 'camion',
   'Camión mediano con caja seca y cortina trasera. Medidas de referencia (demo).',
   3500, 4.6, 2.2, 2.2, 'cabina', 2, '#E9EBED', 40),
  ('rabon', 'Rabón', 'camion',
   'Camión rígido de dos ejes para abasto de sucursales grandes. Medidas de referencia (demo).',
   8000, 6.5, 2.45, 2.4, 'cabina', 2, '#F2F2F0', 50),
  ('torton', 'Tortón', 'camion',
   'Camión rígido de tres ejes para surtido completo desde el CEDIS. Medidas de referencia (demo).',
   14000, 8.5, 2.5, 2.6, 'cabina', 3, '#DFE2E5', 60)
on conflict (id) do update set
  nombre = excluded.nombre, tipo = excluded.tipo, descripcion = excluded.descripcion,
  capacidad_kg = excluded.capacidad_kg, largo_m = excluded.largo_m, ancho_m = excluded.ancho_m,
  alto_m = excluded.alto_m, carroceria = excluded.carroceria, ejes = excluded.ejes,
  color = excluded.color, orden = excluded.orden;

-- ---------------------------------------------------------------------
-- 2) Modelo de cada unidad
-- ---------------------------------------------------------------------
alter table public.unidades
  add column modelo_id text references public.modelos_vehiculo(id) on update cascade on delete set null;
create index on public.unidades (modelo_id);

-- ---------------------------------------------------------------------
-- 3) Inventario: productos, existencias y registro de movimientos
-- ---------------------------------------------------------------------
create table public.productos (
  id uuid primary key default gen_random_uuid(),
  espacio_id uuid not null references public.espacios(id) on delete cascade,
  sku text not null check (length(trim(sku)) > 0),
  descripcion text not null check (length(trim(descripcion)) > 0),
  presentacion text,
  -- medidas y peso POR CAJA
  largo_cm numeric not null check (largo_cm > 0 and largo_cm <= 400),
  ancho_cm numeric not null check (ancho_cm > 0 and ancho_cm <= 400),
  alto_cm numeric not null check (alto_cm > 0 and alto_cm <= 400),
  peso_kg numeric not null check (peso_kg > 0 and peso_kg <= 2000),
  apilable boolean not null default true,
  max_apilado integer not null default 5 check (max_apilado between 1 and 20),
  color text check (color is null or color ~ '^#[0-9A-Fa-f]{6}$'),
  unique (espacio_id, sku)
);

create table public.existencias (
  espacio_id uuid not null references public.espacios(id) on delete cascade,
  sucursal_id uuid not null references public.sucursales(id) on delete cascade,
  producto_id uuid not null references public.productos(id) on delete cascade,
  existencia integer not null default 0 check (existencia >= 0),
  minimo integer not null default 0 check (minimo >= 0),
  actualizado_en timestamptz not null default now(),
  primary key (sucursal_id, producto_id)
);

-- REGISTRO inmutable: no se actualiza nunca; solo desaparece por cascada de su espacio, sucursal
-- o producto (al reiniciar el espacio demo). Borrar una unidad o un traspaso NO borra movimientos:
-- la llave queda en null y el código de unidad y el folio se conservan como texto.
create table public.movimientos_inventario (
  id uuid primary key default gen_random_uuid(),
  n bigint generated always as identity, -- orden exacto de captura (desempate de creado_en)
  espacio_id uuid not null references public.espacios(id) on delete cascade,
  creado_en timestamptz not null default now(),
  tipo text not null check (tipo in ('entrada', 'salida', 'ajuste', 'carga', 'descarga', 'recepcion')),
  -- con signo: + entra a la sucursal, − sale de ella
  cantidad integer not null check (cantidad <> 0),
  existencia_resultante integer not null check (existencia_resultante >= 0),
  sucursal_id uuid not null references public.sucursales(id) on delete cascade,
  producto_id uuid not null references public.productos(id) on delete cascade,
  unidad_id uuid references public.unidades(id) on delete set null,
  traspaso_id uuid references public.traspasos(id) on delete set null,
  unidad_codigo text, -- copia al momento del movimiento
  folio text,         -- copia al momento del movimiento
  -- referencia informativa a la línea de carga (la línea puede borrarse al bajar toda la carga)
  carga_id uuid,
  usuario uuid default auth.uid(),
  nota text,
  check (
    (tipo in ('entrada', 'descarga', 'recepcion') and cantidad > 0)
    or (tipo in ('salida', 'carga') and cantidad < 0)
    or tipo = 'ajuste')
);

create index on public.productos (espacio_id);
create index on public.existencias (espacio_id);
create index on public.existencias (producto_id);
create index on public.movimientos_inventario (espacio_id, creado_en desc, n desc);
create index on public.movimientos_inventario (sucursal_id);
create index on public.movimientos_inventario (producto_id);
create index on public.movimientos_inventario (unidad_id);
create index on public.movimientos_inventario (traspaso_id);
create index on public.movimientos_inventario (carga_id);

create or replace function privado.movimientos_inmutables() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    -- Única excepción: la llave foránea (ON DELETE SET NULL, profundidad ≥ 2) suelta la unidad o el
    -- traspaso borrados; todo lo demás del movimiento queda idéntico.
    if pg_trigger_depth() >= 2
       and (new.unidad_id is null or new.unidad_id is not distinct from old.unidad_id)
       and (new.traspaso_id is null or new.traspaso_id is not distinct from old.traspaso_id)
       and (to_jsonb(new) - 'unidad_id' - 'traspaso_id') = (to_jsonb(old) - 'unidad_id' - 'traspaso_id') then
      return new;
    end if;
    raise exception 'El registro de inventario no se puede modificar.' using errcode = '42501';
  end if;
  -- DELETE directo (profundidad 1) bloqueado; por cascada de llave foránea la profundidad es ≥ 2.
  if pg_trigger_depth() < 2 then
    raise exception 'El registro de inventario no se puede borrar.' using errcode = '42501';
  end if;
  return old;
end $$;

create trigger movimientos_inmutables
  before update or delete on public.movimientos_inventario
  for each row execute function privado.movimientos_inmutables();

-- ---------------------------------------------------------------------
-- 4) Carga a bordo de una unidad y recepción en destino
-- "A bordo" = cargas con unidad_id de la unidad cuyo traspaso es null o no está entregado
-- (más la carga declarada de un traspaso EN TRÁNSITO que se creó sin líneas).
-- Una línea sin traspaso ("suelta") solo existe con la unidad en patio: se liga sola al
-- traspaso programado que se le asigne después a la unidad desde la misma sucursal, y una
-- unidad con líneas sueltas no se puede despachar (ver triggers de traspasos más abajo).
-- ---------------------------------------------------------------------
alter table public.cargas alter column traspaso_id drop not null;
alter table public.cargas add column producto_id uuid references public.productos(id) on delete set null;
alter table public.cargas add column unidad_id uuid references public.unidades(id) on delete cascade;
alter table public.cargas add constraint cargas_unidad_o_traspaso check (traspaso_id is not null or unidad_id is not null);
create index on public.cargas (unidad_id);
create index on public.cargas (producto_id);

-- Recepción de inventario en destino (separada de la confirmación del chofer).
alter table public.traspasos add column recibido_en timestamptz;

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.modelos_vehiculo enable row level security;
alter table public.productos enable row level security;
alter table public.existencias enable row level security;
alter table public.movimientos_inventario enable row level security;

create policy modelos_lectura on public.modelos_vehiculo for select to authenticated using (true);
create policy productos_espacio on public.productos for select to authenticated
  using (espacio_id = public.mi_espacio());
create policy existencias_operador on public.existencias for select to authenticated
  using (espacio_id = public.mi_espacio() and public.mi_rol() = 'operador');
create policy movimientos_operador on public.movimientos_inventario for select to authenticated
  using (espacio_id = public.mi_espacio() and public.mi_rol() = 'operador');

-- Cargas: las de un traspaso visible, o (sin traspaso) las de la unidad propia / todas para el operador.
drop policy if exists cargas_lectura on public.cargas;
create policy cargas_lectura on public.cargas for select to authenticated
  using (espacio_id = public.mi_espacio() and (
    (cargas.traspaso_id is not null and exists (select 1 from public.traspasos t where t.id = cargas.traspaso_id))
    or (cargas.traspaso_id is null and (
      public.mi_rol() = 'operador'
      or exists (select 1 from public.unidades u where u.id = cargas.unidad_id and u.chofer_id = public.mi_chofer())))));

-- ---------------------------------------------------------------------
-- Auxiliares (privado)
-- ---------------------------------------------------------------------

-- Número legible para mensajes: 1480.00 → 1480, 16.80 → 16.8
create or replace function privado.num(x numeric) returns text
language sql immutable as $$
  select case when x is null then '—'
    else rtrim(rtrim(round(x, 2)::text, '0'), '.') end
$$;

create or replace function privado.modelo_json(m public.modelos_vehiculo) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'id', m.id, 'nombre', m.nombre, 'tipo', m.tipo, 'descripcion', m.descripcion,
    'capacidad_kg', m.capacidad_kg, 'largo_m', m.largo_m, 'ancho_m', m.ancho_m, 'alto_m', m.alto_m,
    'volumen_m3', m.volumen_m3, 'carroceria', m.carroceria, 'ejes', m.ejes, 'color', m.color)
$$;

-- Modelo por omisión: el más chico que aguanta la capacidad actual, de preferencia del mismo tipo.
-- Si ninguno la aguanta: null (el operador elige el modelo; nunca un modelo que aguante menos que la unidad).
create or replace function privado.modelo_sugerido(p_tipo text, p_capacidad numeric) returns text
language sql stable as $$
  select mo.id from public.modelos_vehiculo mo
  where mo.capacidad_kg >= p_capacidad
  order by (mo.tipo = p_tipo) desc, mo.capacidad_kg, mo.orden, mo.id
  limit 1
$$;

create or replace function privado.cedis(p_espacio uuid) returns uuid
language sql stable as $$
  select s.id from public.sucursales s
  where s.espacio_id = p_espacio and s.tipo = 'cedis'
  order by s.nombre, s.id limit 1
$$;

-- Traspaso activo de la unidad: primero el que va en tránsito, luego el programado más próximo.
create or replace function privado.traspaso_activo(p_espacio uuid, p_unidad uuid) returns public.traspasos
language sql stable as $$
  select tr.* from public.traspasos tr
  where tr.espacio_id = p_espacio and tr.unidad_id = p_unidad and tr.estado in ('programado', 'en_transito')
  order by (tr.estado = 'en_transito') desc, tr.programado_para, tr.folio
  limit 1
$$;

-- Totales de la carga a bordo: cajas, kg, m³ y m² de piso que ocupan las cajas NO apilables.
--  · volumen_m3 = Σ volumen de cada caja. Es una COTA SUPERIOR: no considera huecos, apilado ni
--    max_apilado; si "cabe una caja más" lo decide el acomodo 3D (src/lib/empaque.ts).
--  · piso_no_apilable_m2 = Σ largo × ancho de las cajas no apilables. Nada puede ir encima de ellas,
--    así que sus huellas no se enciman en planta y deben caber en el piso (cota segura).
--  · Un traspaso EN TRÁNSITO sin líneas (creado con cantidad y peso declarados) cuenta su carga declarada.
create or replace function privado.carga_a_bordo(p_espacio uuid, p_unidad uuid)
returns table (cajas integer, peso_kg numeric, volumen_m3 numeric, piso_no_apilable_m2 numeric)
language sql stable as $$
  select coalesce(sum(x.cajas), 0)::int, coalesce(sum(x.peso), 0), coalesce(sum(x.vol), 0), coalesce(sum(x.piso), 0)
  from (
    select ca.cantidad as cajas,
           coalesce(ca.peso_kg, ca.cantidad * pd.peso_kg, 0) as peso,
           coalesce(ca.cantidad * pd.largo_cm * pd.ancho_cm * pd.alto_cm / 1000000.0, 0) as vol,
           case when pd.apilable = false then ca.cantidad * pd.largo_cm * pd.ancho_cm / 10000.0 else 0 end as piso
    from public.cargas ca
    left join public.productos pd on pd.id = ca.producto_id and pd.espacio_id = p_espacio
    left join public.traspasos tr on tr.id = ca.traspaso_id and tr.espacio_id = p_espacio
    where ca.espacio_id = p_espacio and ca.unidad_id = p_unidad
      and (ca.traspaso_id is null or tr.estado <> 'entregado')
    union all
    select tr.cantidad, coalesce(tr.peso_kg, 0), 0, 0
    from public.traspasos tr
    where tr.espacio_id = p_espacio and tr.unidad_id = p_unidad and tr.estado = 'en_transito'
      and not exists (select 1 from public.cargas ca where ca.traspaso_id = tr.id and ca.espacio_id = p_espacio)
  ) x
$$;

-- ¿Cabe una caja en la caja de carga del modelo? (se permite girarla 90° sobre el piso)
create or replace function privado.caja_cabe(p_largo numeric, p_ancho numeric, p_alto numeric, p_modelo text) returns boolean
language sql stable as $$
  select coalesce((
    select p_alto <= mo.alto_m * 100
       and ((p_largo <= mo.largo_m * 100 and p_ancho <= mo.ancho_m * 100)
         or (p_largo <= mo.ancho_m * 100 and p_ancho <= mo.largo_m * 100))
    from public.modelos_vehiculo mo where mo.id = p_modelo), true)
$$;

-- Cantidad, peso y mercancía del traspaso = sus líneas de carga (si tiene alguna).
-- Las líneas REEMPLAZAN lo declarado al crear el traspaso (crear_traspaso de la base): desde la primera
-- línea, el traspaso es exactamente lo que va en sus líneas, y por eso no puede quedarse sin líneas.
create or replace function privado.totalizar_traspaso(p_traspaso uuid) returns void
language sql as $$
  update public.traspasos tr set cantidad = s.cajas, peso_kg = s.peso,
         mercancia = coalesce(nullif(trim(s.mercancia), ''), tr.mercancia)
  from (
    select sum(ca.cantidad)::int as cajas, trim_scale(round(sum(coalesce(ca.peso_kg, 0)), 3)) as peso,
           left(string_agg(distinct ca.descripcion, ', ' order by ca.descripcion), 300) as mercancia
    from public.cargas ca join public.traspasos t2 on t2.id = ca.traspaso_id and t2.espacio_id = ca.espacio_id
    where ca.traspaso_id = p_traspaso) s
  where tr.id = p_traspaso and s.cajas > 0
$$;

-- Liga al traspaso PROGRAMADO las líneas sueltas (sin traspaso) de su unidad que salieron de su mismo
-- origen (según el registro; sin registro, del CEDIS) y lo totaliza. Devuelve cuántas líneas ligó.
create or replace function privado.ligar_sueltas(p_traspaso uuid) returns integer
language plpgsql as $$
declare
  v_t public.traspasos;
  v_n integer;
begin
  select * into v_t from public.traspasos tr where tr.id = p_traspaso;
  if not found or v_t.estado <> 'programado' or v_t.unidad_id is null then
    return 0;
  end if;
  update public.cargas ca set traspaso_id = v_t.id
   where ca.espacio_id = v_t.espacio_id and ca.unidad_id = v_t.unidad_id and ca.traspaso_id is null
     and coalesce(
       (select mv.sucursal_id from public.movimientos_inventario mv
         where mv.espacio_id = v_t.espacio_id and mv.carga_id = ca.id and mv.tipo = 'carga'
         order by mv.n desc limit 1),
       privado.cedis(v_t.espacio_id)) = v_t.origen_id;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    perform privado.totalizar_traspaso(v_t.id);
  end if;
  return v_n;
end $$;

-- Al crear un traspaso programado (o asignarle unidad), se lleva las cajas que ya estaban a bordo.
create or replace function privado.traspaso_liga_sueltas() returns trigger
language plpgsql as $$
begin
  -- Mismo orden de bloqueo que agregar_carga: traspaso → unidad → líneas.
  perform 1 from public.unidades un where un.id = new.unidad_id and un.espacio_id = new.espacio_id for update;
  perform privado.ligar_sueltas(new.id);
  return null;
end $$;

create trigger traspasos_ligan_sueltas
  after insert or update of unidad_id, estado on public.traspasos
  for each row when (new.estado = 'programado' and new.unidad_id is not null)
  execute function privado.traspaso_liga_sueltas();

-- Una unidad no sale con cajas sueltas: viajarían sin folio y nunca se recibirían en destino.
create or replace function privado.despacho_sin_sueltas() returns trigger
language plpgsql as $$
declare
  v_n integer;
  v_codigo text;
begin
  select coalesce(sum(ca.cantidad), 0)::int into v_n from public.cargas ca
   where ca.espacio_id = new.espacio_id and ca.unidad_id = new.unidad_id and ca.traspaso_id is null;
  if v_n > 0 then
    select un.codigo into v_codigo from public.unidades un where un.id = new.unidad_id and un.espacio_id = new.espacio_id;
    raise exception '% lleva % caja(s) cargadas que no son del % (salieron de otra sucursal): bájalas en el plan de carga antes de despachar.',
      v_codigo, v_n, new.folio using errcode = '22023';
  end if;
  return new;
end $$;

create trigger traspasos_despacho_sin_sueltas
  before update of estado on public.traspasos
  for each row when (old.estado = 'programado' and new.estado = 'en_transito' and new.unidad_id is not null)
  execute function privado.despacho_sin_sueltas();

-- Revisa la carga a bordo contra capacidad, volumen, piso y medidas del modelo. null = todo cabe.
create or replace function privado.revisar_carga(p_espacio uuid, p_unidad uuid) returns text
language plpgsql stable as $$
declare
  v_u public.unidades;
  v_m public.modelos_vehiculo;
  v_ab record;
  v_sku text;
begin
  select * into v_u from public.unidades un where un.id = p_unidad and un.espacio_id = p_espacio;
  if not found then
    return null;
  end if;
  select * into v_ab from privado.carga_a_bordo(p_espacio, v_u.id);
  if v_ab.peso_kg > v_u.capacidad_kg then
    return format('%s quedaría con %s kg de %s kg permitidos', v_u.codigo, privado.num(v_ab.peso_kg), privado.num(v_u.capacidad_kg));
  end if;
  select * into v_m from public.modelos_vehiculo mo where mo.id = v_u.modelo_id;
  if not found then
    return null;
  end if;
  if v_ab.volumen_m3 > v_m.volumen_m3 then
    return format('no cabría por volumen en %s: %s m³ de %s m³ de la caja de carga', v_u.codigo,
      privado.num(v_ab.volumen_m3), privado.num(v_m.volumen_m3));
  end if;
  if v_ab.piso_no_apilable_m2 > v_m.largo_m * v_m.ancho_m then
    return format('no cabría por piso en %s: las cajas no apilables ocuparían %s m² de %s m² de piso', v_u.codigo,
      privado.num(v_ab.piso_no_apilable_m2), privado.num(v_m.largo_m * v_m.ancho_m));
  end if;
  select pd.sku into v_sku
  from public.cargas ca
  join public.productos pd on pd.id = ca.producto_id and pd.espacio_id = p_espacio
  left join public.traspasos tr on tr.id = ca.traspaso_id and tr.espacio_id = p_espacio
  where ca.espacio_id = p_espacio and ca.unidad_id = v_u.id
    and (ca.traspaso_id is null or tr.estado <> 'entregado')
    and not privado.caja_cabe(pd.largo_cm, pd.ancho_cm, pd.alto_cm, v_m.id)
  order by pd.sku limit 1;
  if found then
    return format('las cajas de %s ya no caben en la caja de carga de %s', v_sku, v_u.codigo);
  end if;
  return null;
end $$;

-- Único punto que cambia existencias: bloquea la fila, valida que no quede negativa
-- y deja el movimiento en el registro con la existencia resultante exacta.
create or replace function privado.mover_inventario(
  p_espacio uuid, p_sucursal uuid, p_producto uuid, p_delta integer, p_tipo text,
  p_unidad uuid default null, p_traspaso uuid default null, p_carga uuid default null,
  p_nota text default null, p_creado_en timestamptz default null)
returns integer language plpgsql as $$
declare
  v_actual integer;
  v_nueva bigint;
  v_cuando timestamptz := coalesce(p_creado_en, now());
begin
  if coalesce(p_delta, 0) = 0 then
    raise exception 'Un movimiento de inventario no puede ser de 0 cajas.' using errcode = '22023';
  end if;
  insert into public.existencias (espacio_id, sucursal_id, producto_id, actualizado_en)
  values (p_espacio, p_sucursal, p_producto, v_cuando)
  on conflict (sucursal_id, producto_id) do nothing;
  select ex.existencia into v_actual from public.existencias ex
   where ex.sucursal_id = p_sucursal and ex.producto_id = p_producto and ex.espacio_id = p_espacio
   for update;
  if not found then
    raise exception 'Existencia no encontrada.' using errcode = 'P0002';
  end if;
  v_nueva := v_actual::bigint + p_delta;
  if v_nueva < 0 then
    raise exception 'No alcanza la existencia: hay % cajas y se necesitan %.', v_actual, -p_delta using errcode = '22023';
  end if;
  if v_nueva > 1000000000 then
    raise exception 'La existencia no puede pasar de 1,000,000,000 cajas.' using errcode = '22023';
  end if;
  update public.existencias ex set existencia = v_nueva, actualizado_en = greatest(ex.actualizado_en, v_cuando)
   where ex.sucursal_id = p_sucursal and ex.producto_id = p_producto and ex.espacio_id = p_espacio;
  insert into public.movimientos_inventario (espacio_id, creado_en, tipo, cantidad, existencia_resultante,
      sucursal_id, producto_id, unidad_id, traspaso_id, unidad_codigo, folio, carga_id, nota)
  values (p_espacio, v_cuando, p_tipo, p_delta, v_nueva, p_sucursal, p_producto, p_unidad, p_traspaso,
      (select un.codigo from public.unidades un where un.id = p_unidad and un.espacio_id = p_espacio),
      (select tr.folio from public.traspasos tr where tr.id = p_traspaso and tr.espacio_id = p_espacio),
      p_carga, p_nota);
  return v_nueva;
end $$;

-- ---------------------------------------------------------------------
-- 5) Siembra de inventario por espacio (datos ficticios)
-- ---------------------------------------------------------------------

-- Catálogo de ejemplo. Los SKU de las cargas sembradas toman descripción, presentación y
-- peso por caja (peso_kg / cantidad) de la propia carga; aquí van medidas, apilado y color.
create or replace function privado.catalogo_productos_demo()
returns table (sku text, descripcion text, presentacion text, largo_cm numeric, ancho_cm numeric, alto_cm numeric,
               peso_kg numeric, apilable boolean, max_apilado integer, color text, cedis_final integer, cedis_minimo integer)
language sql immutable as $$
  select v.sku, v.descripcion, v.presentacion, v.largo::numeric, v.ancho::numeric, v.alto::numeric, v.peso::numeric,
         v.apilable, v.max_ap::int, v.color, v.cedis_final::int, v.cedis_min::int
  from (values
    ('ALM-001', 'Detergente en polvo 10 kg', 'Caja (4 pzas)', 60, 40, 35, 60, true, 4, '#2F6DB5', 140, 40),
    ('LIM-002', 'Limpiador multiusos 1 L', 'Caja (12 pzas)', 40, 30, 28, 60, true, 5, '#E0A030', 180, 40),
    ('HIG-003', 'Papel higiénico 4 rollos', 'Caja (16 pzas)', 60, 45, 50, 70, true, 3, '#8FB8DE', 95, 40),
    ('ABA-010', 'Arroz 1 kg', 'Caja (20 pzas)', 45, 30, 20, 20, true, 6, '#D9B98C', 260, 60),
    ('ABA-012', 'Aceite vegetal 1 L', 'Caja (12 pzas)', 35, 27, 30, 13, true, 5, '#E8C547', 210, 60),
    ('ABA-020', 'Frijol negro 900 g', 'Caja (20 pzas)', 45, 30, 18, 18.5, true, 6, '#7A4E2D', 230, 60),
    ('ABA-031', 'Azúcar estándar 2 kg', 'Caja (10 pzas)', 40, 30, 22, 20.5, true, 6, '#EDE3CF', 35, 50),
    ('ABA-045', 'Atún en agua 140 g', 'Caja (48 latas)', 38, 26, 12, 7.8, true, 8, '#5B8DB8', 300, 80),
    ('LIM-015', 'Cloro 3.75 L', 'Caja (4 pzas)', 32, 32, 30, 16, true, 4, '#9FC5E8', 150, 40),
    ('LIM-021', 'Lavatrastes líquido 750 ml', 'Caja (12 pzas)', 36, 24, 22, 9.8, true, 6, '#F6B26B', 170, 40),
    ('HIG-010', 'Shampoo 750 ml', 'Caja (12 pzas)', 34, 26, 24, 10, true, 6, '#C27BA0', 120, 30),
    ('BEB-020', 'Garrafón de agua purificada 20 L', 'Pieza', 27, 27, 50, 21, false, 1, '#A4C2F4', 48, 30)
  ) as v(sku, descripcion, presentacion, largo, ancho, alto, peso, apilable, max_ap, color, cedis_final, cedis_min)
$$;

create or replace function privado.sembrar_inventario(p_espacio uuid) returns void
language plpgsql as $$
declare
  v_cedis uuid := privado.cedis(p_espacio);
  -- inventario inicial: hace 3 días a las 07:00 (hora de Ciudad de México)
  v_inicio timestamptz := (((now() at time zone 'America/Mexico_City')::date - 3) + time '07:00') at time zone 'America/Mexico_City';
  r record;
begin
  -- Reinicio: borra el inventario previo del espacio (cascada a existencias y registro).
  delete from public.productos where espacio_id = p_espacio;

  update public.unidades un set modelo_id = privado.modelo_sugerido(un.tipo, un.capacidad_kg)
   where un.espacio_id = p_espacio and un.modelo_id is null;

  insert into public.productos (espacio_id, sku, descripcion, presentacion, largo_cm, ancho_cm, alto_cm, peso_kg,
      apilable, max_apilado, color)
  -- Productos ficticios: la presentación lleva "(demo)" (el cruce con las cargas sembradas es por SKU).
  select p_espacio, coalesce(dc.sku, k.sku), coalesce(dc.descripcion, k.descripcion),
         coalesce(dc.presentacion, k.presentacion, 'Caja') || ' (demo)',
         coalesce(k.largo_cm, 40), coalesce(k.ancho_cm, 30), coalesce(k.alto_cm, 25),
         least(coalesce(dc.peso_caja, k.peso_kg, 10), 2000), coalesce(k.apilable, true), coalesce(k.max_apilado, 5),
         coalesce(k.color, '#C9A27A')
  from privado.catalogo_productos_demo() k
  full join (
    select distinct on (ca.sku) ca.sku, ca.descripcion, ca.presentacion,
           nullif(round(ca.peso_kg / ca.cantidad, 3), 0) as peso_caja
    from public.cargas ca
    where ca.espacio_id = p_espacio and length(trim(ca.sku)) > 0
    order by ca.sku, (ca.peso_kg is null), ca.cantidad desc) dc on dc.sku = k.sku;

  -- Liga las cargas sembradas a su producto y a la unidad de su traspaso.
  update public.cargas ca set
    producto_id = (select pd.id from public.productos pd where pd.espacio_id = p_espacio and pd.sku = ca.sku),
    unidad_id = coalesce(ca.unidad_id,
      (select tr.unidad_id from public.traspasos tr where tr.id = ca.traspaso_id and tr.espacio_id = p_espacio))
  where ca.espacio_id = p_espacio;

  -- Existencias en todas las sucursales (CEDIS alto; sucursales bajas, algunas bajo mínimo).
  insert into public.existencias (espacio_id, sucursal_id, producto_id, existencia, minimo, actualizado_en)
  select p_espacio, s.id, pd.id, 0,
         case when s.id = v_cedis then coalesce(k.cedis_minimo, 40) else 8 end, v_inicio
  from public.productos pd
  cross join public.sucursales s
  left join privado.catalogo_productos_demo() k on k.sku = pd.sku
  where pd.espacio_id = p_espacio and s.espacio_id = p_espacio;

  -- Entrada inicial = existencia objetivo + lo que después sale cargado (así nunca queda negativa).
  for r in
    with prods as (
      select pd.id, pd.sku, row_number() over (order by pd.sku) as kp
      from public.productos pd where pd.espacio_id = p_espacio),
    sucs as (
      select s.id, row_number() over (order by (s.id = v_cedis) desc, s.nombre, s.id) - 1 as ks
      from public.sucursales s where s.espacio_id = p_espacio),
    salidas as (
      select coalesce(tr.origen_id, v_cedis) as sucursal_id, ca.producto_id, sum(ca.cantidad) as n
      from public.cargas ca
      left join public.traspasos tr on tr.id = ca.traspaso_id and tr.espacio_id = p_espacio
      where ca.espacio_id = p_espacio and ca.producto_id is not null
      group by 1, 2)
    select su.id as sucursal_id, pr.id as producto_id,
           (case when su.id = v_cedis then coalesce(k.cedis_final, 120 + pr.kp * 10)::bigint
                 else (pr.kp * 7 + su.ks * 5) % 23 end + coalesce(sa.n, 0))::int as entrada
    from prods pr
    cross join sucs su
    left join privado.catalogo_productos_demo() k on k.sku = pr.sku
    left join salidas sa on sa.sucursal_id = su.id and sa.producto_id = pr.id
    order by su.ks, pr.sku
  loop
    if r.entrada > 0 then
      perform privado.mover_inventario(p_espacio, r.sucursal_id, r.producto_id, r.entrada, 'entrada',
        null, null, null, 'Inventario inicial (demo)', v_inicio);
    end if;
  end loop;

  -- Después, en orden cronológico: 'carga' por cada línea sembrada (sale del origen) y
  -- 'recepcion' en destino de los traspasos ya entregados que llevaban carga.
  for r in
    select * from (
      select 'carga'::text as tipo, ca.id as carga_id, ca.producto_id, coalesce(tr.origen_id, v_cedis) as sucursal_id,
             -ca.cantidad as delta, coalesce(ca.unidad_id, tr.unidad_id) as unidad_id, tr.id as traspaso_id,
             greatest(v_inicio + interval '1 hour',
                      least(coalesce(tr.salida_en, tr.programado_para, now()), now()) - interval '15 minutes') as cuando,
             case when tr.folio is null then 'Carga inicial (demo)' else 'Carga del ' || tr.folio || ' (demo)' end as nota,
             ca.sku
      from public.cargas ca
      left join public.traspasos tr on tr.id = ca.traspaso_id and tr.espacio_id = p_espacio
      where ca.espacio_id = p_espacio and ca.producto_id is not null
      union all
      select 'recepcion', ca.id, ca.producto_id, tr.destino_id, ca.cantidad, coalesce(ca.unidad_id, tr.unidad_id), tr.id,
             greatest(v_inicio + interval '2 hours', e.hora_entrega), 'Recepción del ' || tr.folio || ' (demo)', ca.sku
      from public.cargas ca
      join public.traspasos tr on tr.id = ca.traspaso_id and tr.espacio_id = p_espacio
      join public.entregas e on e.traspaso_id = tr.id and e.espacio_id = p_espacio
      where ca.espacio_id = p_espacio and ca.producto_id is not null and tr.estado = 'entregado'
    ) ev
    order by ev.cuando, (ev.tipo = 'recepcion'), ev.sku, ev.carga_id
  loop
    if r.sucursal_id is not null then
      perform privado.mover_inventario(p_espacio, r.sucursal_id, r.producto_id, r.delta, r.tipo,
        r.unidad_id, r.traspaso_id, r.carga_id, r.nota, r.cuando);
    end if;
  end loop;

  -- El historial ya entregado queda recibido a la hora de entrega.
  update public.traspasos tr set recibido_en = e.hora_entrega
  from public.entregas e
  where tr.espacio_id = p_espacio and tr.estado = 'entregado' and tr.recibido_en is null
    and e.traspaso_id = tr.id and e.espacio_id = p_espacio;
end $$;

-- Para espacios creados antes de esta migración (Supabase): siembra si no hay productos,
-- asigna modelo a unidades sin modelo y completa existencias de sucursales/productos nuevos.
create or replace function privado.asegurar_inventario(p_espacio uuid) returns void
language plpgsql as $$
begin
  if p_espacio is null then
    return;
  end if;
  if not exists (select 1 from public.productos where espacio_id = p_espacio) then
    perform 1 from public.espacios where id = p_espacio for update;
    if not exists (select 1 from public.productos where espacio_id = p_espacio)
       and exists (select 1 from public.sucursales where espacio_id = p_espacio) then
      perform privado.sembrar_inventario(p_espacio);
    end if;
  end if;
  -- Solo escribe si hace falta (se llama en cada lectura: patio, plan de carga, inventario).
  if exists (select 1 from public.unidades un
             where un.espacio_id = p_espacio and un.modelo_id is null
               and privado.modelo_sugerido(un.tipo, un.capacidad_kg) is not null) then
    update public.unidades un set modelo_id = privado.modelo_sugerido(un.tipo, un.capacidad_kg)
     where un.espacio_id = p_espacio and un.modelo_id is null
       and privado.modelo_sugerido(un.tipo, un.capacidad_kg) is not null;
  end if;
  if (select count(*) from public.existencias ex where ex.espacio_id = p_espacio)
     < (select count(*) from public.sucursales s where s.espacio_id = p_espacio)
       * (select count(*) from public.productos pd where pd.espacio_id = p_espacio) then
    insert into public.existencias (espacio_id, sucursal_id, producto_id)
    select p_espacio, s.id, pd.id
    from public.sucursales s cross join public.productos pd
    where s.espacio_id = p_espacio and pd.espacio_id = p_espacio
    on conflict (sucursal_id, producto_id) do nothing;
  end if;
end $$;

-- Envoltura de la siembra base: misma firma, agrega el inventario al final.
alter function privado.sembrar_demo(uuid, uuid) rename to sembrar_demo_base;

create or replace function privado.sembrar_demo(p_espacio uuid, p_usuario uuid) returns void
language plpgsql as $$
begin
  perform privado.sembrar_demo_base(p_espacio, p_usuario);
  perform privado.sembrar_inventario(p_espacio);
end $$;

-- Datos ya existentes (Supabase): unidad de las cargas y modelo de las unidades.
update public.cargas ca set unidad_id = tr.unidad_id
  from public.traspasos tr
  where tr.id = ca.traspaso_id and tr.espacio_id = ca.espacio_id and ca.unidad_id is null and tr.unidad_id is not null;
update public.unidades un set modelo_id = privado.modelo_sugerido(un.tipo, un.capacidad_kg)
  where un.modelo_id is null;

-- ---------------------------------------------------------------------
-- Respuestas JSON (forma exacta del contrato en src/lib/api.ts)
-- ---------------------------------------------------------------------
create or replace function privado.plan_carga_json(p_espacio uuid, p_unidad uuid) returns jsonb
language plpgsql stable as $$
declare
  v_u public.unidades;
  v_m public.modelos_vehiculo;
  v_t public.traspasos;
  v_origen uuid;
  v_lineas jsonb;
  v_cajas integer;
  v_peso numeric;
  v_vol numeric;
  v_vmax numeric;
begin
  select * into v_u from public.unidades un where un.id = p_unidad and un.espacio_id = p_espacio;
  if not found then
    raise exception 'Unidad no encontrada.' using errcode = 'P0002';
  end if;
  select * into v_m from public.modelos_vehiculo mo where mo.id = v_u.modelo_id;
  v_t := privado.traspaso_activo(p_espacio, v_u.id);
  v_origen := coalesce(v_t.origen_id, privado.cedis(p_espacio));

  select coalesce(jsonb_agg(l.j order by l.pallet nulls last, l.sku, l.id), '[]'::jsonb)
    into v_lineas
  from (
    select ca.id, ca.pallet, ca.sku,
           jsonb_build_object(
             'id', ca.id, 'producto_id', ca.producto_id, 'sku', ca.sku, 'descripcion', ca.descripcion,
             'presentacion', ca.presentacion, 'cantidad', ca.cantidad,
             'peso_kg', round(coalesce(ca.peso_kg, ca.cantidad * pd.peso_kg, 0), 3),
             'largo_cm', pd.largo_cm, 'ancho_cm', pd.ancho_cm, 'alto_cm', pd.alto_cm,
             'peso_caja_kg', coalesce(pd.peso_kg, round(ca.peso_kg / ca.cantidad, 3)),
             'apilable', coalesce(pd.apilable, true), 'max_apilado', pd.max_apilado, 'color', pd.color,
             'pallet', ca.pallet, 'traspaso_id', ca.traspaso_id, 'folio', tr.folio) as j
    from public.cargas ca
    left join public.productos pd on pd.id = ca.producto_id and pd.espacio_id = p_espacio
    left join public.traspasos tr on tr.id = ca.traspaso_id and tr.espacio_id = p_espacio
    where ca.espacio_id = p_espacio and ca.unidad_id = v_u.id
      and (ca.traspaso_id is null or tr.estado <> 'entregado')) l;

  -- Totales de la misma fuente que patio_flota y las validaciones (volumen = cota superior por suma de cajas).
  select ab.cajas, ab.peso_kg, ab.volumen_m3 into v_cajas, v_peso, v_vol
  from privado.carga_a_bordo(p_espacio, v_u.id) ab;
  v_vmax := coalesce(v_m.volumen_m3, 0);
  return jsonb_build_object(
    'unidad', jsonb_build_object(
      'id', v_u.id, 'codigo', v_u.codigo, 'tipo', v_u.tipo, 'descripcion', v_u.descripcion, 'placa', v_u.placa,
      'estado', v_u.estado, 'capacidad_kg', v_u.capacidad_kg, 'modelo_id', v_u.modelo_id,
      'chofer', (select ch.nombre from public.choferes ch where ch.id = v_u.chofer_id and ch.espacio_id = p_espacio)),
    'modelo', case when v_m.id is null then null else privado.modelo_json(v_m) end,
    'lineas', v_lineas,
    'totales', jsonb_build_object(
      'cajas', v_cajas,
      'peso_kg', round(v_peso, 2),
      'volumen_m3', round(v_vol, 3),
      'capacidad_kg', v_u.capacidad_kg,
      'volumen_max_m3', v_vmax,
      'pct_peso', case when v_u.capacidad_kg > 0 then round(100 * v_peso / v_u.capacidad_kg, 1) else 0 end,
      'pct_volumen', case when v_vmax > 0 then round(100 * v_vol / v_vmax, 1) else 0 end),
    'origen', (select to_jsonb(s) from public.sucursales s where s.id = v_origen and s.espacio_id = p_espacio),
    'disponibles', coalesce((
      select jsonb_agg(to_jsonb(pd) || jsonb_build_object('existencia', ex.existencia) order by pd.sku)
      from public.existencias ex
      join public.productos pd on pd.id = ex.producto_id and pd.espacio_id = p_espacio
      where ex.espacio_id = p_espacio and ex.sucursal_id = v_origen and ex.existencia > 0), '[]'::jsonb),
    'traspaso', case when v_t.id is null then null else jsonb_build_object(
      'id', v_t.id, 'folio', v_t.folio, 'estado', v_t.estado,
      'destino', (select s.nombre from public.sucursales s where s.id = v_t.destino_id and s.espacio_id = p_espacio)) end);
end $$;

create or replace function privado.inventario_json(p_espacio uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'productos', coalesce((
      select jsonb_agg(to_jsonb(pd) order by pd.sku) from public.productos pd where pd.espacio_id = p_espacio), '[]'::jsonb),
    'sucursales', coalesce((
      select jsonb_agg(to_jsonb(s) order by s.tipo, s.nombre) from public.sucursales s where s.espacio_id = p_espacio), '[]'::jsonb),
    'existencias', coalesce((
      select jsonb_agg(jsonb_build_object('sucursal_id', ex.sucursal_id, 'producto_id', ex.producto_id,
               'existencia', ex.existencia, 'minimo', ex.minimo) order by ex.sucursal_id, ex.producto_id)
      from public.existencias ex where ex.espacio_id = p_espacio), '[]'::jsonb),
    'movimientos', coalesce((
      select jsonb_agg(x.j order by x.creado_en desc, x.n desc)
      from (
        select mv.creado_en, mv.n, jsonb_build_object(
          'id', mv.id, 'creado_en', mv.creado_en, 'tipo', mv.tipo, 'cantidad', mv.cantidad,
          'existencia_resultante', mv.existencia_resultante, 'sucursal_id', mv.sucursal_id, 'sucursal', s.nombre,
          'producto_id', mv.producto_id, 'sku', pd.sku, 'descripcion', pd.descripcion,
          'unidad', coalesce(un.codigo, mv.unidad_codigo), 'folio', coalesce(tr.folio, mv.folio), 'nota', mv.nota) as j
        from public.movimientos_inventario mv
        join public.sucursales s on s.id = mv.sucursal_id and s.espacio_id = p_espacio
        join public.productos pd on pd.id = mv.producto_id and pd.espacio_id = p_espacio
        left join public.unidades un on un.id = mv.unidad_id and un.espacio_id = p_espacio
        left join public.traspasos tr on tr.id = mv.traspaso_id and tr.espacio_id = p_espacio
        where mv.espacio_id = p_espacio
        order by mv.creado_en desc, mv.n desc
        limit 300) x), '[]'::jsonb),
    'recepciones_pendientes', coalesce((
      select jsonb_agg(jsonb_build_object(
          'traspaso_id', tr.id, 'folio', tr.folio, 'destino_id', tr.destino_id, 'destino', d.nombre,
          'hora_entrega', e.hora_entrega,
          'cajas', (select coalesce(sum(ca.cantidad), 0)::int from public.cargas ca
                    where ca.traspaso_id = tr.id and ca.espacio_id = p_espacio))
        order by e.hora_entrega, tr.folio)
      from public.traspasos tr
      join public.sucursales d on d.id = tr.destino_id and d.espacio_id = p_espacio
      join public.entregas e on e.traspaso_id = tr.id and e.espacio_id = p_espacio
      where tr.espacio_id = p_espacio and tr.estado = 'entregado' and tr.recibido_en is null
        and exists (select 1 from public.cargas ca where ca.traspaso_id = tr.id and ca.espacio_id = p_espacio)), '[]'::jsonb))
$$;

-- =====================================================================
-- 6) RPC públicas
-- =====================================================================

-- Flota 3D y plan de carga ---------------------------------------------

create or replace function public.modelos_vehiculo() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(privado.modelo_json(mo) order by mo.orden, mo.capacidad_kg), '[]'::jsonb)
  from public.modelos_vehiculo mo
$$;

-- Operador: todas las unidades del espacio; chofer: solo la suya.
create or replace function public.patio_flota() returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.perfiles;
begin
  p := privado.perfil_actual();
  perform privado.asegurar_inventario(p.espacio_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', un.id, 'codigo', un.codigo, 'tipo', un.tipo, 'estado', un.estado, 'modelo_id', un.modelo_id,
        'capacidad_kg', un.capacidad_kg, 'carga_kg', round(ab.peso_kg, 2), 'cajas', ab.cajas,
        'chofer', (select ch.nombre from public.choferes ch where ch.id = un.chofer_id and ch.espacio_id = p.espacio_id))
      order by un.tipo, un.codigo)
    from public.unidades un
    cross join lateral privado.carga_a_bordo(p.espacio_id, un.id) ab
    where un.espacio_id = p.espacio_id
      and (p.rol = 'operador' or (p.chofer_id is not null and un.chofer_id = p.chofer_id))), '[]'::jsonb);
end $$;

-- Operador: cualquier unidad de su espacio; chofer: solo la suya (solo lectura).
create or replace function public.plan_carga(p_codigo text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.perfiles; v_u public.unidades;
begin
  p := privado.perfil_actual();
  perform privado.asegurar_inventario(p.espacio_id);
  select * into v_u from public.unidades un where un.espacio_id = p.espacio_id and un.codigo = trim(p_codigo);
  if not found then
    raise exception 'Unidad % no encontrada.', p_codigo using errcode = 'P0002';
  end if;
  if p.rol <> 'operador' and (p.chofer_id is null or v_u.chofer_id is distinct from p.chofer_id) then
    raise exception 'Solo puedes ver el plan de carga de tu unidad.' using errcode = '42501';
  end if;
  return privado.plan_carga_json(p.espacio_id, v_u.id);
end $$;

create or replace function public.asignar_modelo(p_unidad uuid, p_modelo text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p public.perfiles;
  v_u public.unidades;
  v_m public.modelos_vehiculo;
  v_transito public.traspasos;
  v_ab record;
  v_caja record;
  v_x record;
begin
  p := privado.requiere_operador();
  perform privado.asegurar_inventario(p.espacio_id);
  -- Mismo orden de bloqueo que despachar_traspaso: traspasos activos → unidad.
  perform 1 from public.traspasos tr
   where tr.espacio_id = p.espacio_id and tr.unidad_id = p_unidad and tr.estado <> 'entregado'
   order by tr.id for update;
  select * into v_u from public.unidades un where un.id = p_unidad and un.espacio_id = p.espacio_id for update;
  if not found then
    raise exception 'Unidad no encontrada.' using errcode = 'P0002';
  end if;
  select * into v_m from public.modelos_vehiculo mo where mo.id = p_modelo;
  if not found then
    raise exception 'Modelo de vehículo no válido.' using errcode = 'P0002';
  end if;
  select * into v_transito from public.traspasos tr
   where tr.espacio_id = p.espacio_id and tr.unidad_id = v_u.id and tr.estado = 'en_transito'
   order by tr.salida_en desc nulls last limit 1;
  if found then
    raise exception '% va en ruta con %: el modelo se cambia antes del despacho.', v_u.codigo, v_transito.folio
      using errcode = '22023';
  end if;

  select * into v_ab from privado.carga_a_bordo(p.espacio_id, v_u.id);
  if v_ab.peso_kg > v_m.capacidad_kg then
    raise exception 'La carga a bordo de % (% kg) excede la capacidad del % (% kg). Baja carga antes de cambiar el modelo.',
      v_u.codigo, privado.num(v_ab.peso_kg), v_m.nombre, privado.num(v_m.capacidad_kg) using errcode = '22023';
  end if;
  if v_ab.volumen_m3 > v_m.volumen_m3 then
    raise exception 'La carga a bordo de % (% m³) no cabe en la caja de carga del % (% m³). Baja carga antes de cambiar el modelo.',
      v_u.codigo, privado.num(v_ab.volumen_m3), v_m.nombre, privado.num(v_m.volumen_m3) using errcode = '22023';
  end if;
  if v_ab.piso_no_apilable_m2 > v_m.largo_m * v_m.ancho_m then
    raise exception 'Las cajas no apilables a bordo de % (% m² de piso) no caben en el piso del % (% m²). Baja carga antes de cambiar el modelo.',
      v_u.codigo, privado.num(v_ab.piso_no_apilable_m2), v_m.nombre, privado.num(v_m.largo_m * v_m.ancho_m) using errcode = '22023';
  end if;
  select pd.sku into v_caja
  from public.cargas ca
  join public.productos pd on pd.id = ca.producto_id and pd.espacio_id = p.espacio_id
  left join public.traspasos tr on tr.id = ca.traspaso_id and tr.espacio_id = p.espacio_id
  where ca.espacio_id = p.espacio_id and ca.unidad_id = v_u.id
    and (ca.traspaso_id is null or tr.estado <> 'entregado')
    and not privado.caja_cabe(pd.largo_cm, pd.ancho_cm, pd.alto_cm, v_m.id)
  order by pd.sku limit 1;
  if found then
    raise exception 'Las cajas de % no caben en la caja de carga del %. Bájalas antes de cambiar el modelo.',
      v_caja.sku, v_m.nombre using errcode = '22023';
  end if;

  -- La descripción capturada de la unidad se conserva (la del modelo ya viaja en PlanCarga.modelo).
  update public.unidades set modelo_id = v_m.id, tipo = v_m.tipo, capacidad_kg = v_m.capacidad_kg
   where id = v_u.id and espacio_id = p.espacio_id;

  -- El tipo de unidad cambia la velocidad base: recalcula la llegada estimada de su ruta y traspasos.
  for v_x in select ru.id from public.rutas ru
              where ru.espacio_id = p.espacio_id and ru.unidad_id = v_u.id and ru.estado <> 'completada' loop
    perform privado.estimar_ruta(v_x.id);
  end loop;
  for v_x in select tr.id from public.traspasos tr
              where tr.espacio_id = p.espacio_id and tr.unidad_id = v_u.id and tr.estado <> 'entregado' loop
    perform privado.estimar_traspaso(v_x.id);
  end loop;

  return privado.plan_carga_json(p.espacio_id, v_u.id);
end $$;

-- Sube n cajas desde el origen (traspaso programado o CEDIS). Todo o nada.
create or replace function public.agregar_carga(p_unidad uuid, p_producto uuid, p_cantidad integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p public.perfiles;
  v_u public.unidades;
  v_m public.modelos_vehiculo;
  v_pr public.productos;
  v_t public.traspasos;
  v_transito public.traspasos;
  v_origen uuid;
  v_origen_nombre text;
  v_ex integer;
  v_ab record;
  v_peso numeric;
  v_vol numeric;
  v_piso numeric;
  v_linea uuid;
begin
  p := privado.requiere_operador();
  perform privado.exigir(p_cantidad > 0, 'La cantidad de cajas debe ser mayor que cero.');
  perform privado.exigir(p_cantidad <= 10000, 'Son demasiadas cajas para una sola operación (máximo 10,000).');
  perform privado.asegurar_inventario(p.espacio_id);

  perform 1 from public.traspasos tr
   where tr.espacio_id = p.espacio_id and tr.unidad_id = p_unidad and tr.estado <> 'entregado'
   order by tr.id for update;
  select * into v_u from public.unidades un where un.id = p_unidad and un.espacio_id = p.espacio_id for update;
  if not found then
    raise exception 'Unidad no encontrada.' using errcode = 'P0002';
  end if;
  select * into v_transito from public.traspasos tr
   where tr.espacio_id = p.espacio_id and tr.unidad_id = v_u.id and tr.estado = 'en_transito'
   order by tr.salida_en desc nulls last limit 1;
  if found then
    raise exception '% va en ruta con %: la carga se edita antes del despacho.', v_u.codigo, v_transito.folio
      using errcode = '22023';
  end if;
  select * into v_pr from public.productos pd where pd.id = p_producto and pd.espacio_id = p.espacio_id;
  if not found then
    raise exception 'Producto no encontrado.' using errcode = 'P0002';
  end if;

  select * into v_t from public.traspasos tr
   where tr.espacio_id = p.espacio_id and tr.unidad_id = v_u.id and tr.estado = 'programado'
   order by tr.programado_para, tr.folio limit 1;
  v_origen := coalesce(v_t.origen_id, privado.cedis(p.espacio_id));
  if v_origen is null then
    raise exception 'No hay CEDIS ni traspaso de origen desde el cual cargar %.', v_u.codigo using errcode = '22023';
  end if;
  -- Cajas sueltas que ya iban a bordo desde el mismo origen pasan a ese traspaso (viajan y se reciben con su folio).
  if v_t.id is not null then
    perform privado.ligar_sueltas(v_t.id);
  end if;
  select s.nombre into v_origen_nombre from public.sucursales s where s.id = v_origen and s.espacio_id = p.espacio_id;

  -- Existencia del origen bloqueada hasta el final de la transacción.
  insert into public.existencias (espacio_id, sucursal_id, producto_id)
  values (p.espacio_id, v_origen, v_pr.id)
  on conflict (sucursal_id, producto_id) do nothing;
  select ex.existencia into v_ex from public.existencias ex
   where ex.sucursal_id = v_origen and ex.producto_id = v_pr.id and ex.espacio_id = p.espacio_id
   for update;
  if v_ex < p_cantidad then
    raise exception 'No alcanza la existencia de % en %: hay % cajas y pides %.',
      v_pr.sku, v_origen_nombre, v_ex, p_cantidad using errcode = '22023';
  end if;

  select * into v_ab from privado.carga_a_bordo(p.espacio_id, v_u.id);
  v_peso := v_ab.peso_kg + p_cantidad * v_pr.peso_kg;
  if v_peso > v_u.capacidad_kg then
    raise exception 'Se excede la capacidad de %: quedaría con % kg de % kg permitidos.',
      v_u.codigo, privado.num(v_peso), privado.num(v_u.capacidad_kg) using errcode = '22023';
  end if;
  if v_u.modelo_id is not null then
    select * into v_m from public.modelos_vehiculo mo where mo.id = v_u.modelo_id;
    if not privado.caja_cabe(v_pr.largo_cm, v_pr.ancho_cm, v_pr.alto_cm, v_m.id) then
      raise exception 'Las cajas de % (% × % × % cm) no caben en la caja de carga de % (% × % × % m).',
        v_pr.sku, privado.num(v_pr.largo_cm), privado.num(v_pr.ancho_cm), privado.num(v_pr.alto_cm),
        v_u.codigo, privado.num(v_m.largo_m), privado.num(v_m.ancho_m), privado.num(v_m.alto_m) using errcode = '22023';
    end if;
    -- Volumen por suma de cajas: cota superior (el acomodo 3D decide si de verdad cabe una caja más).
    v_vol := v_ab.volumen_m3 + p_cantidad * v_pr.largo_cm * v_pr.ancho_cm * v_pr.alto_cm / 1000000.0;
    if v_vol > v_m.volumen_m3 then
      raise exception 'No cabe por volumen en %: quedaría con % m³ de % m³ de la caja de carga.',
        v_u.codigo, privado.num(v_vol), privado.num(v_m.volumen_m3) using errcode = '22023';
    end if;
    -- Nada va encima de una caja no apilable: todas juntas deben caber en el piso.
    if not v_pr.apilable then
      v_piso := v_ab.piso_no_apilable_m2 + p_cantidad * v_pr.largo_cm * v_pr.ancho_cm / 10000.0;
      if v_piso > v_m.largo_m * v_m.ancho_m then
        raise exception 'No caben en el piso de %: las cajas no apilables ocuparían % m² de % m² (nada puede ir encima de ellas).',
          v_u.codigo, privado.num(v_piso), privado.num(v_m.largo_m * v_m.ancho_m) using errcode = '22023';
      end if;
    end if;
  end if;

  -- Une con la línea del mismo producto, unidad y traspaso; si no existe, la crea.
  select ca.id into v_linea from public.cargas ca
   where ca.espacio_id = p.espacio_id and ca.unidad_id = v_u.id and ca.producto_id = v_pr.id
     and ca.traspaso_id is not distinct from v_t.id
   order by ca.id limit 1
   for update;
  if v_linea is not null then
    update public.cargas set
      cantidad = cantidad + p_cantidad,
      peso_kg = coalesce(peso_kg, cantidad * v_pr.peso_kg) + p_cantidad * v_pr.peso_kg
     where id = v_linea and espacio_id = p.espacio_id;
  else
    insert into public.cargas (espacio_id, traspaso_id, unidad_id, producto_id, sku, descripcion, cantidad, presentacion, peso_kg)
    values (p.espacio_id, v_t.id, v_u.id, v_pr.id, v_pr.sku, v_pr.descripcion, p_cantidad, v_pr.presentacion,
            p_cantidad * v_pr.peso_kg)
    returning id into v_linea;
  end if;
  if v_t.id is not null then
    perform privado.totalizar_traspaso(v_t.id);
  end if;

  perform privado.mover_inventario(p.espacio_id, v_origen, v_pr.id, -p_cantidad, 'carga', v_u.id, v_t.id, v_linea);
  return privado.plan_carga_json(p.espacio_id, v_u.id);
end $$;

-- Baja n cajas de una línea (todas si p_cantidad es null) y las regresa al inventario del origen.
create or replace function public.quitar_carga(p_carga uuid, p_cantidad integer default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p public.perfiles;
  v_c public.cargas;
  v_u public.unidades;
  v_t public.traspasos;
  v_transito public.traspasos;
  v_unidad uuid;
  v_n integer;
  v_restantes integer;
  v_producto uuid;
  v_origen uuid;
begin
  p := privado.requiere_operador();
  perform privado.exigir(p_cantidad is null or p_cantidad > 0, 'La cantidad de cajas a bajar debe ser mayor que cero.');

  select coalesce(ca.unidad_id, tr.unidad_id) into v_unidad
  from public.cargas ca
  left join public.traspasos tr on tr.id = ca.traspaso_id and tr.espacio_id = p.espacio_id
  where ca.id = p_carga and ca.espacio_id = p.espacio_id;
  if not found then
    raise exception 'Línea de carga no encontrada.' using errcode = 'P0002';
  end if;
  if v_unidad is null then
    raise exception 'Esa línea de carga no está asignada a ninguna unidad.' using errcode = '22023';
  end if;

  -- Orden de bloqueo: traspasos activos → unidad → línea.
  perform 1 from public.traspasos tr
   where tr.espacio_id = p.espacio_id and tr.unidad_id = v_unidad and tr.estado <> 'entregado'
   order by tr.id for update;
  select * into v_u from public.unidades un where un.id = v_unidad and un.espacio_id = p.espacio_id for update;
  select * into v_c from public.cargas ca where ca.id = p_carga and ca.espacio_id = p.espacio_id for update;
  if not found then
    raise exception 'Línea de carga no encontrada.' using errcode = 'P0002';
  end if;

  if v_c.traspaso_id is not null then
    select * into v_t from public.traspasos tr where tr.id = v_c.traspaso_id and tr.espacio_id = p.espacio_id for update;
    if v_t.estado = 'entregado' then
      raise exception 'Esa carga ya se entregó con %; ya no se puede bajar.', v_t.folio using errcode = '22023';
    end if;
    if v_t.estado = 'en_transito' then
      raise exception '% va en ruta con %: la carga se edita antes del despacho.', v_u.codigo, v_t.folio using errcode = '22023';
    end if;
  end if;
  select * into v_transito from public.traspasos tr
   where tr.espacio_id = p.espacio_id and tr.unidad_id = v_u.id and tr.estado = 'en_transito'
   order by tr.salida_en desc nulls last limit 1;
  if found then
    raise exception '% va en ruta con %: la carga se edita antes del despacho.', v_u.codigo, v_transito.folio using errcode = '22023';
  end if;

  v_n := coalesce(p_cantidad, v_c.cantidad);
  if v_n > v_c.cantidad then
    raise exception 'Esa línea solo tiene % cajas; no puedes bajar %.', v_c.cantidad, v_n using errcode = '22023';
  end if;
  if v_t.id is not null and v_n = v_c.cantidad then
    select coalesce(sum(ca.cantidad), 0) into v_restantes from public.cargas ca
     where ca.traspaso_id = v_t.id and ca.espacio_id = p.espacio_id and ca.id <> v_c.id;
    if v_restantes = 0 then
      raise exception 'No se puede dejar el % sin cajas: un traspaso necesita al menos una línea de carga.', v_t.folio
        using errcode = '22023';
    end if;
  end if;

  v_producto := coalesce(v_c.producto_id,
    (select pd.id from public.productos pd where pd.espacio_id = p.espacio_id and pd.sku = v_c.sku));
  -- Regresa a la sucursal de donde salió (según el registro); si no hay registro, al origen del traspaso o al CEDIS.
  v_origen := coalesce(
    (select mv.sucursal_id from public.movimientos_inventario mv
      where mv.espacio_id = p.espacio_id and mv.carga_id = v_c.id and mv.tipo = 'carga'
      order by mv.n desc limit 1),
    v_t.origen_id, privado.cedis(p.espacio_id));

  if v_n = v_c.cantidad then
    delete from public.cargas where id = v_c.id and espacio_id = p.espacio_id;
  else
    update public.cargas set
      cantidad = cantidad - v_n,
      peso_kg = case when peso_kg is null then null else trim_scale(round(peso_kg - v_n * (peso_kg / cantidad), 3)) end
     where id = v_c.id and espacio_id = p.espacio_id;
  end if;
  if v_t.id is not null then
    perform privado.totalizar_traspaso(v_t.id);
  end if;
  if v_producto is not null and v_origen is not null then
    perform privado.mover_inventario(p.espacio_id, v_origen, v_producto, v_n, 'descarga', v_u.id, v_t.id, v_c.id);
  end if;
  return privado.plan_carga_json(p.espacio_id, v_u.id);
end $$;

-- Inventario (solo operador) --------------------------------------------

create or replace function public.inventario() returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.perfiles;
begin
  p := privado.requiere_operador();
  perform privado.asegurar_inventario(p.espacio_id);
  return privado.inventario_json(p.espacio_id);
end $$;

-- Inserta (p_id null) o actualiza un producto. Al insertar crea existencias en 0 en todas las sucursales.
create or replace function public.guardar_producto(
  p_sku text, p_descripcion text, p_largo_cm numeric, p_ancho_cm numeric, p_alto_cm numeric, p_peso_kg numeric,
  p_presentacion text default null, p_apilable boolean default true, p_max_apilado integer default 5,
  p_color text default null, p_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  p public.perfiles;
  v_id uuid;
  v_sku text := upper(trim(p_sku));
  v_desc text := trim(p_descripcion);
  v_pres text := nullif(trim(p_presentacion), '');
  v_color text := nullif(trim(p_color), '');
  v_apilable boolean := coalesce(p_apilable, true);
  v_max integer;
  v_x record;
  v_msg text;
begin
  p := privado.requiere_operador();
  perform privado.asegurar_inventario(p.espacio_id);
  perform privado.exigir(coalesce(v_sku, '') <> '', 'Indica el SKU del producto.');
  perform privado.exigir(length(v_sku) <= 40, 'El SKU puede tener máximo 40 caracteres.');
  perform privado.exigir(coalesce(v_desc, '') <> '', 'Indica la descripción del producto.');
  perform privado.exigir(p_largo_cm > 0 and p_ancho_cm > 0 and p_alto_cm > 0, 'Las medidas de la caja deben ser mayores que cero.');
  perform privado.exigir(p_largo_cm <= 400 and p_ancho_cm <= 400 and p_alto_cm <= 400, 'Cada medida de la caja puede ser de máximo 400 cm.');
  perform privado.exigir(p_peso_kg > 0 and p_peso_kg <= 2000, 'El peso por caja debe ser mayor que cero y de máximo 2,000 kg.');
  v_max := case when v_apilable then coalesce(p_max_apilado, 5) else 1 end;
  perform privado.exigir(v_max between 1 and 20, 'El máximo de cajas apiladas debe estar entre 1 y 20.');
  perform privado.exigir(v_color is null or v_color ~ '^#[0-9A-Fa-f]{6}$', 'El color debe ser hexadecimal, por ejemplo #C41230.');

  perform 1 from public.espacios where id = p.espacio_id for update;
  if exists (select 1 from public.productos pd where pd.espacio_id = p.espacio_id and pd.sku = v_sku and pd.id is distinct from p_id) then
    raise exception 'Ya existe un producto con el SKU %.', v_sku using errcode = '23505';
  end if;

  if p_id is null then
    insert into public.productos (espacio_id, sku, descripcion, presentacion, largo_cm, ancho_cm, alto_cm, peso_kg,
        apilable, max_apilado, color)
    values (p.espacio_id, v_sku, v_desc, v_pres, p_largo_cm, p_ancho_cm, p_alto_cm, p_peso_kg, v_apilable, v_max, v_color)
    returning id into v_id;
    insert into public.existencias (espacio_id, sucursal_id, producto_id)
    select p.espacio_id, s.id, v_id from public.sucursales s where s.espacio_id = p.espacio_id
    on conflict (sucursal_id, producto_id) do nothing;
  else
    -- Orden de bloqueo igual que agregar_carga / quitar_carga: traspasos → unidades → líneas
    -- (evita interbloqueos con quien esté subiendo o bajando cajas de este producto).
    perform 1 from public.traspasos tr
     where tr.espacio_id = p.espacio_id and tr.estado <> 'entregado'
       and (tr.unidad_id in (select ca.unidad_id from public.cargas ca
                              where ca.espacio_id = p.espacio_id and ca.producto_id = p_id)
            or exists (select 1 from public.cargas ca
                       where ca.traspaso_id = tr.id and ca.espacio_id = p.espacio_id and ca.producto_id = p_id))
     order by tr.id for update;
    perform 1 from public.unidades un
     where un.espacio_id = p.espacio_id
       and un.id in (select ca.unidad_id from public.cargas ca where ca.espacio_id = p.espacio_id and ca.producto_id = p_id)
     order by un.id for update;

    update public.productos set sku = v_sku, descripcion = v_desc, presentacion = v_pres, largo_cm = p_largo_cm,
        ancho_cm = p_ancho_cm, alto_cm = p_alto_cm, peso_kg = p_peso_kg, apilable = v_apilable, max_apilado = v_max,
        color = v_color
     where id = p_id and espacio_id = p.espacio_id
     returning id into v_id;
    if v_id is null then
      raise exception 'Producto no encontrado.' using errcode = 'P0002';
    end if;
    -- Las líneas aún no despachadas reflejan los datos nuevos. Lo que va en ruta no cambia: ni las líneas de un
    -- traspaso ya despachado o entregado, ni nada a bordo de una unidad que tiene un traspaso en tránsito.
    update public.cargas ca set sku = v_sku, descripcion = v_desc, presentacion = v_pres, peso_kg = ca.cantidad * p_peso_kg
     where ca.espacio_id = p.espacio_id and ca.producto_id = v_id
       and (ca.traspaso_id is null or exists (
         select 1 from public.traspasos tr
         where tr.id = ca.traspaso_id and tr.espacio_id = p.espacio_id and tr.estado = 'programado'))
       and not exists (
         select 1 from public.traspasos tr
         where tr.espacio_id = p.espacio_id and tr.unidad_id = ca.unidad_id and tr.estado = 'en_transito');
    for v_x in select tr.id from public.traspasos tr
                where tr.espacio_id = p.espacio_id and tr.estado = 'programado'
                  and exists (select 1 from public.cargas ca
                              where ca.traspaso_id = tr.id and ca.espacio_id = p.espacio_id and ca.producto_id = v_id) loop
      perform privado.totalizar_traspaso(v_x.id);
    end loop;
    -- Las unidades en patio que llevan este producto deben seguir dentro de su capacidad, volumen, piso y medidas.
    for v_x in select un.id from public.unidades un
                where un.espacio_id = p.espacio_id
                  and exists (select 1 from public.cargas ca
                              left join public.traspasos tr on tr.id = ca.traspaso_id and tr.espacio_id = p.espacio_id
                              where ca.espacio_id = p.espacio_id and ca.unidad_id = un.id and ca.producto_id = v_id
                                and (ca.traspaso_id is null or tr.estado = 'programado'))
                  and not exists (select 1 from public.traspasos tr
                                  where tr.espacio_id = p.espacio_id and tr.unidad_id = un.id and tr.estado = 'en_transito')
                order by un.codigo loop
      v_msg := privado.revisar_carga(p.espacio_id, v_x.id);
      if v_msg is not null then
        raise exception 'No se guardó %: con sus datos nuevos, %. Baja esas cajas o elige otro modelo primero.', v_sku, v_msg
          using errcode = '22023';
      end if;
    end loop;
  end if;
  return privado.inventario_json(p.espacio_id);
end $$;

-- entrada (+cantidad), salida (−cantidad, nunca negativa) o ajuste (fija la existencia y registra la diferencia).
create or replace function public.registrar_movimiento(
  p_sucursal uuid, p_producto uuid, p_tipo text, p_cantidad integer, p_nota text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  p public.perfiles;
  v_suc text;
  v_pr public.productos;
  v_ex integer;
  v_delta integer;
  v_nota text := nullif(trim(p_nota), '');
begin
  p := privado.requiere_operador();
  perform privado.asegurar_inventario(p.espacio_id);
  perform privado.exigir(p_tipo in ('entrada', 'salida', 'ajuste'), 'Tipo de movimiento no válido: usa entrada, salida o ajuste.');
  select s.nombre into v_suc from public.sucursales s where s.id = p_sucursal and s.espacio_id = p.espacio_id;
  if not found then
    raise exception 'Sucursal no encontrada.' using errcode = 'P0002';
  end if;
  select * into v_pr from public.productos pd where pd.id = p_producto and pd.espacio_id = p.espacio_id;
  if not found then
    raise exception 'Producto no encontrado.' using errcode = 'P0002';
  end if;
  if p_tipo = 'ajuste' then
    perform privado.exigir(p_cantidad >= 0, 'La existencia ajustada no puede ser negativa.');
  else
    perform privado.exigir(p_cantidad > 0, 'La cantidad debe ser mayor que cero.');
  end if;
  perform privado.exigir(p_cantidad <= 1000000, 'La cantidad es demasiado grande (máximo 1,000,000 cajas).');
  perform privado.exigir(v_nota is null or length(v_nota) <= 500, 'La nota puede tener máximo 500 caracteres.');

  insert into public.existencias (espacio_id, sucursal_id, producto_id)
  values (p.espacio_id, p_sucursal, v_pr.id)
  on conflict (sucursal_id, producto_id) do nothing;
  select ex.existencia into v_ex from public.existencias ex
   where ex.sucursal_id = p_sucursal and ex.producto_id = v_pr.id and ex.espacio_id = p.espacio_id
   for update;

  if p_tipo = 'salida' and v_ex < p_cantidad then
    raise exception 'No hay suficiente existencia de % en %: hay % cajas y quieres sacar %.',
      v_pr.sku, v_suc, v_ex, p_cantidad using errcode = '22023';
  end if;
  v_delta := case p_tipo when 'entrada' then p_cantidad when 'salida' then -p_cantidad else p_cantidad - v_ex end;
  if v_delta = 0 then
    raise exception 'La existencia de % en % ya es %: no hay nada que ajustar.', v_pr.sku, v_suc, v_ex using errcode = '22023';
  end if;
  perform privado.mover_inventario(p.espacio_id, p_sucursal, v_pr.id, v_delta, p_tipo, null, null, null, v_nota);
  return privado.inventario_json(p.espacio_id);
end $$;

create or replace function public.fijar_minimo(p_sucursal uuid, p_producto uuid, p_minimo integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.perfiles;
begin
  p := privado.requiere_operador();
  perform privado.asegurar_inventario(p.espacio_id);
  perform privado.exigir(p_minimo >= 0, 'El mínimo no puede ser negativo.');
  perform privado.exigir(p_minimo <= 1000000, 'El mínimo es demasiado grande (máximo 1,000,000 cajas).');
  if not exists (select 1 from public.sucursales s where s.id = p_sucursal and s.espacio_id = p.espacio_id) then
    raise exception 'Sucursal no encontrada.' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.productos pd where pd.id = p_producto and pd.espacio_id = p.espacio_id) then
    raise exception 'Producto no encontrado.' using errcode = 'P0002';
  end if;
  insert into public.existencias (espacio_id, sucursal_id, producto_id, minimo)
  values (p.espacio_id, p_sucursal, p_producto, p_minimo)
  on conflict (sucursal_id, producto_id) do update set minimo = excluded.minimo;
  return privado.inventario_json(p.espacio_id);
end $$;

-- Recepción en destino de un traspaso ENTREGADO: suma sus cajas con movimientos 'recepcion'. Idempotente.
create or replace function public.recibir_traspaso(p_traspaso uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p public.perfiles;
  v_t public.traspasos;
  v_c record;
begin
  p := privado.requiere_operador();
  perform privado.asegurar_inventario(p.espacio_id);
  select * into v_t from public.traspasos tr where tr.id = p_traspaso and tr.espacio_id = p.espacio_id for update;
  if not found then
    raise exception 'Traspaso no encontrado.' using errcode = 'P0002';
  end if;
  if v_t.recibido_en is not null then
    -- Solicitud repetida: ya se recibió, no se duplica nada.
    return privado.inventario_json(p.espacio_id);
  end if;
  if v_t.estado <> 'entregado' then
    raise exception 'El folio % aún no se entrega (%): primero el chofer confirma la entrega.',
      v_t.folio, case v_t.estado when 'en_transito' then 'va en tránsito' else 'sigue programado' end
      using errcode = '22023';
  end if;
  for v_c in
    select ca.id, ca.cantidad, coalesce(ca.unidad_id, v_t.unidad_id) as unidad_id,
           coalesce(ca.producto_id, (select pd.id from public.productos pd
                                     where pd.espacio_id = p.espacio_id and pd.sku = ca.sku)) as producto_id
    from public.cargas ca
    where ca.traspaso_id = v_t.id and ca.espacio_id = p.espacio_id
    order by ca.pallet nulls last, ca.sku, ca.id
  loop
    if v_c.producto_id is not null then
      perform privado.mover_inventario(p.espacio_id, v_t.destino_id, v_c.producto_id, v_c.cantidad, 'recepcion',
        v_c.unidad_id, v_t.id, v_c.id);
    end if;
  end loop;
  update public.traspasos set recibido_en = now() where id = v_t.id and espacio_id = p.espacio_id;
  return privado.inventario_json(p.espacio_id);
end $$;

-- ---------------------------------------------------------------------
-- Permisos (igual que la base: anon sin acceso; authenticated solo lee y ejecuta RPC públicas)
-- ---------------------------------------------------------------------
revoke all on schema privado from public;
revoke execute on all functions in schema privado from public;
revoke execute on all functions in schema privado from anon, authenticated;
grant usage on schema privado to authenticated;
grant execute on function privado.ruta_json(public.rutas) to authenticated;

revoke all on all tables in schema public from anon, authenticated;
grant select on all tables in schema public to authenticated;
grant select on public.vitrina_demo to anon;
-- La secuencia del registro (identity) solo la usan las funciones.
revoke all on all sequences in schema public from anon, authenticated;

revoke execute on all functions in schema public from public;
revoke execute on all functions in schema public from anon;
grant execute on all functions in schema public to authenticated;
grant execute on function public.vitrina() to anon;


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


notify pgrst, 'reload schema';
