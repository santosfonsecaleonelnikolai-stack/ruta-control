// Pruebas de base de datos (PGlite: Postgres real en WASM) para la migración
// supabase/migrations/20261210010000_flota3d_inventario.sql:
// catálogo de modelos 3D, plan de carga (peso, volumen y existencia), inventario con registro (bitácora),
// recepción de traspasos, permisos por rol, aislamiento entre espacios, reinicio y siembra del inventario.
// Contrato: tipos ModeloVehiculo, Producto, Existencia, MovimientoInventario, RecepcionPendiente, Inventario,
// LineaCarga, PlanCarga y UnidadPatio + objetos apiCarga / apiInventario al final de src/lib/api.ts.
// Uso: node scripts/test-inventario.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const raiz = new URL('../', import.meta.url);
const dirMig = new URL('supabase/migrations/', raiz);
const MIG_NUEVA = '20261210010000_flota3d_inventario.sql';
const leerMig = (f) => readFileSync(new URL(f, dirMig), 'utf8');
const stub = readFileSync(new URL('supabase/local/auth_stub.sql', raiz), 'utf8');
const migraciones = readdirSync(dirMig).filter((f) => f.endsWith('.sql')).sort();
const iNueva = migraciones.indexOf(MIG_NUEVA);
const migPrevias = iNueva < 0 ? migraciones : migraciones.slice(0, iNueva);
const migPosteriores = iNueva < 0 ? [] : migraciones.slice(iNueva + 1); // p. ej. otras migraciones de flujos paralelos
const migNuevas = iNueva < 0 ? [] : migraciones.slice(iNueva);

// ---------------------------------------------------------------------
// Salida
// ---------------------------------------------------------------------
let total = 0;
let fallos = 0;
const fallidos = [];
const ok = (cond, msg, detalle) => {
  total++;
  if (cond) console.log(`  ✔ ${msg}`);
  else {
    fallos++;
    fallidos.push(msg);
    console.log(`  ✘ ${msg}${detalle !== undefined ? `\n      → ${detalle}` : ''}`);
  }
  return !!cond;
};
async function seccion(titulo, fn) {
  console.log(`\n== ${titulo} ==`);
  try {
    await fn();
  } catch (e) {
    ok(false, `${titulo}: error inesperado`, e?.message ?? String(e));
  }
}
function terminar() {
  console.log(
    fallos
      ? `\n✘ ${fallos} de ${total} prueba(s) fallaron:\n${fallidos.map((f) => `   - ${f}`).join('\n')}`
      : `\n✔ Todas las pruebas pasaron (${total})`,
  );
  process.exit(fallos ? 1 : 0);
}

// ---------------------------------------------------------------------
// Utilidades de base de datos (misma técnica que scripts/test-db.mjs)
// ---------------------------------------------------------------------
function cliente(db) {
  async function nuevoUsuario() {
    const id = randomUUID();
    await db.query('insert into auth.users (id) values ($1)', [id]);
    return id;
  }
  /** SQL como `authenticated` (uid) o `anon` (null), con el JWT simulado de Supabase. */
  async function conRol(uid, sql, params = []) {
    return db.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify({ sub: uid ?? '', role: uid ? 'authenticated' : 'anon' }),
      ]);
      await tx.query(`set local role ${uid ? 'authenticated' : 'anon'}`);
      return (await tx.query(sql, params)).rows;
    });
  }
  async function rpc(uid, fn, args = {}) {
    const keys = Object.keys(args);
    const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
    const filas = await conRol(
      uid,
      sql,
      keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k])),
    );
    return filas[0].r;
  }
  /** Consulta como superusuario (sin RLS) para verificar el estado real. */
  const contar = async (sql, params = []) => (await db.query(`select (${sql})::int as n`, params)).rows[0].n;
  return { nuevoUsuario, conRol, rpc, contar };
}
async function falla(p) {
  try {
    await p;
    return null;
  } catch (e) {
    return e?.message ?? String(e);
  }
}
/** La promesa debe fallar, el mensaje debe coincidir con `re` y (si se da) NO coincidir con `reNo`. */
async function debeFallar(p, re, msg, reNo) {
  const m = await falla(p);
  const bien = m !== null && (!re || re.test(m)) && (!reNo || !reNo.test(m));
  ok(bien, msg, m === null ? 'no falló' : `mensaje: ${m}`);
  return m;
}
const num = (x) => (x === null || x === undefined ? x : Number(x));
const cerca = (a, b, tol = 0.01) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;
const mismo = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fechaMX = (dias = 0) =>
  new Date(Date.now() + dias * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
const hoy = fechaMX(0);
const porNombre = (lista, nombre) => lista?.find((x) => x.nombre === nombre);
const porFolio = (lista, folio) => lista?.find((x) => x.folio === folio);

// Forma de los objetos según el contrato de src/lib/api.ts (campo por campo).
const CLAVES = {
  ModeloVehiculo: ['id', 'nombre', 'tipo', 'descripcion', 'capacidad_kg', 'largo_m', 'ancho_m', 'alto_m', 'volumen_m3', 'carroceria', 'ejes', 'color'],
  Producto: ['id', 'espacio_id', 'sku', 'descripcion', 'presentacion', 'largo_cm', 'ancho_cm', 'alto_cm', 'peso_kg', 'apilable', 'max_apilado', 'color'],
  Existencia: ['sucursal_id', 'producto_id', 'existencia', 'minimo'],
  MovimientoInventario: ['id', 'creado_en', 'tipo', 'cantidad', 'existencia_resultante', 'sucursal_id', 'sucursal', 'producto_id', 'sku', 'descripcion', 'unidad', 'folio', 'nota'],
  RecepcionPendiente: ['traspaso_id', 'folio', 'destino_id', 'destino', 'hora_entrega', 'cajas'],
  Inventario: ['productos', 'sucursales', 'existencias', 'movimientos', 'recepciones_pendientes'],
  Sucursal: ['id', 'espacio_id', 'nombre', 'tipo', 'direccion', 'lat', 'lng', 'nodo_x', 'nodo_y'],
  LineaCarga: ['id', 'producto_id', 'sku', 'descripcion', 'presentacion', 'cantidad', 'peso_kg', 'largo_cm', 'ancho_cm', 'alto_cm', 'peso_caja_kg', 'apilable', 'max_apilado', 'color', 'pallet', 'traspaso_id', 'folio'],
  PlanCarga: ['unidad', 'modelo', 'lineas', 'totales', 'origen', 'disponibles', 'traspaso'],
  'PlanCarga.unidad': ['id', 'codigo', 'tipo', 'descripcion', 'placa', 'estado', 'capacidad_kg', 'modelo_id', 'chofer'],
  'PlanCarga.totales': ['cajas', 'peso_kg', 'volumen_m3', 'capacidad_kg', 'volumen_max_m3', 'pct_peso', 'pct_volumen'],
  'PlanCarga.traspaso': ['id', 'folio', 'estado', 'destino'],
  Disponible: ['id', 'espacio_id', 'sku', 'descripcion', 'presentacion', 'largo_cm', 'ancho_cm', 'alto_cm', 'peso_kg', 'apilable', 'max_apilado', 'color', 'existencia'],
  UnidadPatio: ['id', 'codigo', 'tipo', 'estado', 'modelo_id', 'capacidad_kg', 'carga_kg', 'cajas', 'chofer'],
};
const NUMERICOS = {
  ModeloVehiculo: ['capacidad_kg', 'largo_m', 'ancho_m', 'alto_m', 'volumen_m3', 'ejes'],
  Producto: ['largo_cm', 'ancho_cm', 'alto_cm', 'peso_kg', 'max_apilado'],
  Disponible: ['largo_cm', 'ancho_cm', 'alto_cm', 'peso_kg', 'max_apilado', 'existencia'],
  Existencia: ['existencia', 'minimo'],
  MovimientoInventario: ['cantidad', 'existencia_resultante'],
  RecepcionPendiente: ['cajas'],
  LineaCarga: ['cantidad', 'peso_kg', 'largo_cm', 'ancho_cm', 'alto_cm', 'peso_caja_kg', 'max_apilado'],
  Sucursal: ['lat', 'lng', 'nodo_x', 'nodo_y'],
  'PlanCarga.unidad': ['capacidad_kg'],
  'PlanCarga.totales': ['cajas', 'peso_kg', 'volumen_m3', 'capacidad_kg', 'volumen_max_m3', 'pct_peso', 'pct_volumen'],
  UnidadPatio: ['capacidad_kg', 'carga_kg', 'cajas'],
};
const BOOLEANOS = { Producto: ['apilable'], Disponible: ['apilable'], LineaCarga: ['apilable'] };
// Campos que el contrato declara `| null`; el resto no puede venir null.
const NULABLES = {
  Producto: ['presentacion', 'color'],
  Disponible: ['presentacion', 'color'],
  Sucursal: ['direccion'],
  MovimientoInventario: ['unidad', 'folio', 'nota'],
  LineaCarga: ['producto_id', 'presentacion', 'largo_cm', 'ancho_cm', 'alto_cm', 'peso_caja_kg', 'max_apilado', 'color', 'pallet', 'traspaso_id', 'folio'],
  'PlanCarga.unidad': ['descripcion', 'placa', 'modelo_id', 'chofer'],
  UnidadPatio: ['modelo_id', 'chofer'],
};
// Tipos que contienen objetos/arreglos: solo se revisan claves (sus partes se revisan por separado).
const COMPUESTOS = new Set(['Inventario', 'PlanCarga']);
/** Lista de problemas de forma: claves faltantes o de más, y tipo de cada campo (number / boolean / string, null solo si el contrato lo permite). */
function problemasForma(obj, tipo) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return [`no es objeto: ${JSON.stringify(obj)?.slice(0, 120)}`];
  const claves = CLAVES[tipo];
  const p = [];
  const faltan = claves.filter((k) => !(k in obj));
  const sobran = Object.keys(obj).filter((k) => !claves.includes(k));
  if (faltan.length) p.push(`faltan: ${faltan.join(', ')}`);
  if (sobran.length) p.push(`de más: ${sobran.join(', ')}`);
  if (COMPUESTOS.has(tipo)) return p;
  const malos = [];
  for (const k of claves) {
    if (!(k in obj)) continue;
    const v = obj[k];
    if (v === null) {
      if (!(NULABLES[tipo] ?? []).includes(k)) malos.push(`${k}=null`);
      continue;
    }
    const esperado = (NUMERICOS[tipo] ?? []).includes(k) ? 'number' : (BOOLEANOS[tipo] ?? []).includes(k) ? 'boolean' : 'string';
    if (typeof v !== esperado || (esperado === 'number' && !Number.isFinite(v))) malos.push(`${k}=${JSON.stringify(v)} (se esperaba ${esperado})`);
  }
  if (malos.length) p.push(`tipos: ${malos.join(', ')}`);
  return p;
}
function forma(obj, tipo, etiqueta) {
  const p = problemasForma(obj, tipo);
  return ok(p.length === 0, `${etiqueta}: forma exacta de ${tipo} (claves y tipos)`, p.join('. '));
}
/** Forma exacta en TODOS los elementos del arreglo (un solo resultado). */
function formaLista(arr, tipo, etiqueta, { vacia = false } = {}) {
  if (!Array.isArray(arr)) return ok(false, `${etiqueta}: arreglo de ${tipo}`, `valor: ${JSON.stringify(arr)?.slice(0, 120)}`);
  if (!vacia && arr.length === 0) return ok(false, `${etiqueta}: arreglo de ${tipo} con elementos`, 'vacío');
  const malos = arr.map((x, i) => [i, problemasForma(x, tipo)]).filter(([, p]) => p.length);
  return ok(
    malos.length === 0,
    `${etiqueta}: los ${arr.length} elementos con la forma exacta de ${tipo}`,
    malos.slice(0, 3).map(([i, p]) => `[${i}] ${p.join('. ')}`).join(' | '),
  );
}

// Inventario: lecturas de apoyo.
const existenciaDe = (inv, suc, prod) =>
  num(inv?.existencias?.find((e) => e.sucursal_id === suc && e.producto_id === prod)?.existencia ?? 0);
const filaExistencia = (inv, suc, prod) => inv?.existencias?.find((e) => e.sucursal_id === suc && e.producto_id === prod);
const productoSku = (inv, sku) => inv?.productos?.find((p) => p.sku === sku);
/** Movimientos que aparecen en `despues` y no estaban en `antes`. */
const movsNuevos = (antes, despues) => {
  const vistos = new Set((antes?.movimientos ?? []).map((m) => m.id));
  return (despues?.movimientos ?? []).filter((m) => !vistos.has(m.id));
};
const cajasDe = (plan, prodId) => (plan?.lineas ?? []).filter((l) => l.producto_id === prodId).reduce((s, l) => s + num(l.cantidad), 0);
const descMov = (m) => (m ? `${m.tipo} ${m.cantidad} → ${m.existencia_resultante} (${m.sku} @ ${m.sucursal}, unidad ${m.unidad}, folio ${m.folio})` : 'sin movimiento');
function resumenInventario(inv) {
  const suc = (id) => inv.sucursales.find((s) => s.id === id)?.nombre ?? id;
  const sku = (id) => inv.productos.find((p) => p.id === id)?.sku ?? id;
  return {
    skus: inv.productos.map((p) => p.sku).sort(),
    existencias: inv.existencias
      .filter((e) => num(e.existencia) !== 0 || num(e.minimo) !== 0)
      .map((e) => `${suc(e.sucursal_id)}|${sku(e.producto_id)}|${num(e.existencia)}|${num(e.minimo)}`)
      .sort(),
    movimientos: inv.movimientos.length,
    pendientes: inv.recepciones_pendientes.map((r) => r.folio).sort(),
  };
}
/** Σ cantidades del registro por (sucursal, producto) = existencia actual; y el movimiento más reciente cuadra. */
function cuadreRegistro(inv) {
  const errores = [];
  const grupos = new Map();
  for (const m of inv.movimientos) {
    const k = `${m.sucursal_id}|${m.producto_id}`;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(m); // del más nuevo al más viejo
  }
  for (const [k, ms] of grupos) {
    const [s, p] = k.split('|');
    const ex = existenciaDe(inv, s, p);
    if (num(ms[0].existencia_resultante) !== ex) errores.push(`${ms[0].sku}@${ms[0].sucursal}: último resultante ${ms[0].existencia_resultante} ≠ existencia ${ex}`);
    const suma = ms.reduce((a, m) => a + num(m.cantidad), 0);
    if (suma !== ex) errores.push(`${ms[0].sku}@${ms[0].sucursal}: Σ registro ${suma} ≠ existencia ${ex}`);
  }
  for (const e of inv.existencias) {
    if (num(e.existencia) !== 0 && !grupos.has(`${e.sucursal_id}|${e.producto_id}`)) {
      errores.push(`existencia ${e.existencia} de ${inv.productos.find((p) => p.id === e.producto_id)?.sku} sin respaldo en el registro`);
    }
  }
  return errores;
}
/**
 * Cuadre sobre la TABLA completa (superusuario, sin el límite de 300 del JSON), en orden de captura (n):
 * cada existencia_resultante = suma acumulada; Σ cantidades = existencia; el último movimiento = existencia;
 * ningún movimiento sin fila de existencia.
 */
async function cuadreBD(dbx, espacio) {
  const r = (await dbx.query(`
    with mv as (
      select m.sucursal_id, m.producto_id, m.existencia_resultante, m.n,
             sum(m.cantidad) over (partition by m.sucursal_id, m.producto_id order by m.n) as acumulada,
             row_number() over (partition by m.sucursal_id, m.producto_id order by m.creado_en desc, m.n desc) as rk
        from public.movimientos_inventario m where m.espacio_id = $1),
    errores as (
      select 'acumulada ' || mv.acumulada || ' ≠ resultante ' || mv.existencia_resultante || ' (n=' || mv.n || ')' as e, mv.sucursal_id, mv.producto_id
        from mv where mv.acumulada <> mv.existencia_resultante
      union all
      select 'último resultante ' || coalesce(mv.existencia_resultante::text, 'sin registro') || ' ≠ existencia ' || ex.existencia, ex.sucursal_id, ex.producto_id
        from public.existencias ex left join mv on mv.sucursal_id = ex.sucursal_id and mv.producto_id = ex.producto_id and mv.rk = 1
       where ex.espacio_id = $1 and coalesce(mv.existencia_resultante, 0) <> ex.existencia
      union all
      select 'movimiento sin fila de existencia', mv.sucursal_id, mv.producto_id
        from mv where mv.rk = 1 and not exists (
          select 1 from public.existencias ex where ex.sucursal_id = mv.sucursal_id and ex.producto_id = mv.producto_id and ex.espacio_id = $1))
    select pd.sku || '@' || s.nombre || ': ' || e.e as x
      from errores e join public.productos pd on pd.id = e.producto_id join public.sucursales s on s.id = e.sucursal_id
     order by 1 limit 10`, [espacio])).rows;
  return r.map((x) => x.x);
}

async function catalogo(db) {
  const tablas = (await db.query(`select relname, relkind from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'v', 'm')`)).rows;
  const funcs = (await db.query(`select n.nspname || '.' || p.proname as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'privado')`)).rows.map((r) => r.f);
  return { tablas, funcs };
}

// RPC del contrato (src/lib/api.ts → apiCarga / apiInventario) con los nombres EXACTOS de parámetros.
const CONTRATO_RPC = {
  modelos_vehiculo: [],
  patio_flota: [],
  plan_carga: ['p_codigo'],
  asignar_modelo: ['p_unidad', 'p_modelo'],
  agregar_carga: ['p_unidad', 'p_producto', 'p_cantidad'],
  quitar_carga: ['p_carga', 'p_cantidad'],
  inventario: [],
  guardar_producto: ['p_id', 'p_sku', 'p_descripcion', 'p_presentacion', 'p_largo_cm', 'p_ancho_cm', 'p_alto_cm', 'p_peso_kg', 'p_apilable', 'p_max_apilado', 'p_color'],
  registrar_movimiento: ['p_sucursal', 'p_producto', 'p_tipo', 'p_cantidad', 'p_nota'],
  fijar_minimo: ['p_sucursal', 'p_producto', 'p_minimo'],
  recibir_traspaso: ['p_traspaso'],
};

// =====================================================================
// Carga de migraciones: primero las previas (para saber qué agrega la nueva), luego la nueva.
// =====================================================================
console.log(`Migraciones: ${migraciones.join(', ') || '(ninguna)'}`);
if (iNueva < 0) {
  ok(false, `existe supabase/migrations/${MIG_NUEVA}`, 'la migración nueva aún no está en el repositorio');
  terminar();
}
const db = new PGlite();
const { nuevoUsuario, conRol, rpc, contar } = cliente(db);
let antesCat;
let despuesCat;
try {
  await db.exec(stub);
  for (const f of migPrevias) await db.exec(leerMig(f));
  antesCat = await catalogo(db);
} catch (e) {
  ok(false, 'las migraciones previas cargan sin error', e.message);
  terminar();
}
try {
  await db.exec(leerMig(MIG_NUEVA));
  ok(true, `${MIG_NUEVA} carga en PGlite después de la migración base`);
} catch (e) {
  ok(false, `${MIG_NUEVA} carga en PGlite después de la migración base`, e.message);
  terminar();
}
despuesCat = await catalogo(db);
try {
  for (const f of migPosteriores) await db.exec(leerMig(f));
  if (migPosteriores.length) ok(true, `migraciones posteriores cargan encima (${migPosteriores.join(', ')})`);
} catch (e) {
  ok(false, `migraciones posteriores cargan encima (${migPosteriores.join(', ')})`, e.message);
  terminar();
}
const nombresAntes = new Set(antesCat.tablas.map((t) => t.relname));
const tablasNuevas = despuesCat.tablas.filter((t) => !nombresAntes.has(t.relname));
const tablasNuevasR = tablasNuevas.filter((t) => t.relkind === 'r').map((t) => t.relname);
const funcsNuevas = despuesCat.funcs.filter((f) => !antesCat.funcs.includes(f));
const tablaMov = tablasNuevasR.find((t) => /movim/.test(t));
const tablaExist = tablasNuevasR.find((t) => /existenc/.test(t));
const tablaProd = tablasNuevasR.find((t) => /producto/.test(t));
console.log(`Tablas nuevas: ${tablasNuevas.map((t) => t.relname).join(', ') || '(ninguna)'}`);
console.log(`Funciones nuevas: ${funcsNuevas.join(', ') || '(ninguna)'}`);
const columnas = async (t) =>
  (await db.query(`select column_name from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position`, [t])).rows.map((r) => r.column_name);
const huella = async (t) =>
  (await db.query(`select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) as h from public."${t}" x`)).rows[0].h;

// Estado compartido entre secciones.
let u, esp, s0, tab, CEDIS, NAU, T08, V01, V03, tr024, carlos, luis;
let modelos = [];
let inv0, resumen0, patio0, pT08_0, pV01_0;
let chico, pesado, voluminoso, largo, otro, espOtro;

/** Foto del estado visible (plan de la unidad + inventario) para verificar que un rechazo no deja cambios parciales. */
async function foto(uid, codigo) {
  const p = await rpc(uid, 'plan_carga', { p_codigo: codigo });
  const i = await rpc(uid, 'inventario');
  return JSON.stringify({
    unidad: p.unidad,
    lineas: p.lineas.map((x) => [x.id, num(x.cantidad), num(x.peso_kg)]).sort(),
    totales: p.totales,
    existencias: i.existencias.map((x) => [x.sucursal_id, x.producto_id, num(x.existencia), num(x.minimo)]).sort(),
    movimientos: i.movimientos.map((x) => x.id).sort(),
    productos: i.productos.map((x) => JSON.stringify(x)).sort(),
  });
}
async function rechazoLimpio(uid, codigo, fn, re, msg, reNo) {
  const a = await foto(uid, codigo);
  await debeFallar(fn(), re, msg, reNo);
  const d = await foto(uid, codigo);
  ok(a === d, `${msg}: sin cambios parciales (líneas, totales, existencias y registro intactos)`);
}
const plan = (uid, codigo) => rpc(uid, 'plan_carga', { p_codigo: codigo });
const inventario = (uid) => rpc(uid, 'inventario');
const mover = (uid, suc, prod, tipo, cantidad, nota = null) =>
  rpc(uid, 'registrar_movimiento', { p_sucursal: suc, p_producto: prod, p_tipo: tipo, p_cantidad: cantidad, p_nota: nota });
const agregar = (uid, unidad, prod, cantidad) => rpc(uid, 'agregar_carga', { p_unidad: unidad, p_producto: prod, p_cantidad: cantidad });
const quitar = (uid, linea, cantidad = null) => rpc(uid, 'quitar_carga', { p_carga: linea, p_cantidad: cantidad });
const productoBase = (sku, extra = {}) => ({
  p_id: null, p_sku: sku, p_descripcion: `Producto de prueba ${sku} (demo)`, p_presentacion: 'Caja (demo)',
  p_largo_cm: 20, p_ancho_cm: 20, p_alto_cm: 20, p_peso_kg: 1, p_apilable: true, p_max_apilado: 5, p_color: '#7a8b99', ...extra,
});
async function crearProducto(uid, sku, extra) {
  const inv = await rpc(uid, 'guardar_producto', productoBase(sku, extra));
  const p = productoSku(inv, sku);
  if (!p) throw new Error(`guardar_producto no devolvió el producto ${sku}`);
  return p;
}
const RE_OPERADOR = /operador/i;
// Peso y volumen con palabras EXCLUSIVAS: cada rechazo exige su regex y que NO coincida la otra.
const RE_PESO = /\bkg\b|peso|capacidad/i;
const RE_VOLUMEN = /volumen|m³|\bm3\b|no cabe/i;
const RE_NO_CABE = /no caben/i;
const RE_EXISTENCIA = /existencia|insuficiente|suficiente|disponible|inventario|alcanza|stock/i;
const RE_TRANSITO = /tr[aá]nsito|en ruta|en camino|despachad/i;
// Cantidades inválidas (0, negativas o fraccionarias: el parámetro es integer).
const RE_CANTIDAD = /cantidad|mayor que cero|negativ|entero|integer/i;
const RE_NO_ENCONTRADO = /no encontrad|no existe|no válid|ajen/i;
const RE_SIN_CAJAS = /sin cajas|al menos una/i;
const VOL_PESADO = 0.027; // 30 × 30 × 30 cm
const VOL_VOLUMINOSO = 0.64; // 100 × 80 × 80 cm
/** Sube la existencia del origen hasta `n` cajas (entrada por la diferencia). */
async function asegurarExistencia(uid, suc, prod, n) {
  const ex = existenciaDe(await inventario(uid), suc, prod);
  if (ex < n) await mover(uid, suc, prod, 'entrada', n - ex, 'Entrada para prueba (demo)');
}

// =====================================================================
await seccion('Contrato: RPC nuevas con los nombres exactos de parámetros', async () => {
  for (const [fn, params] of Object.entries(CONTRATO_RPC)) {
    const filas = (await db.query(
      `select coalesce(proargnames, '{}') as nombres, proargmodes as modos, prosecdef, proconfig,
              has_function_privilege('authenticated', oid, 'EXECUTE') as auth_exec,
              has_function_privilege('anon', oid, 'EXECUTE') as anon_exec
         from pg_proc where pronamespace = 'public'::regnamespace and proname = $1`, [fn])).rows;
    if (!ok(filas.length === 1, `public.${fn} existe (una sola firma)`, `firmas encontradas: ${filas.length}`)) continue;
    const f = filas[0];
    const entrada = (f.nombres ?? []).filter((_, i) => !f.modos || ['i', 'b', 'v'].includes(f.modos[i]));
    ok(mismo([...entrada].sort(), [...params].sort()), `public.${fn}(${params.join(', ')})`, `parámetros reales: (${entrada.join(', ')})`);
    ok(f.auth_exec && !f.anon_exec, `public.${fn}: authenticated sí ejecuta, anon no`, `authenticated=${f.auth_exec}, anon=${f.anon_exec}`);
  }
});

// =====================================================================
await seccion('Catálogo de modelos de vehículo', async () => {
  u = await nuevoUsuario();
  s0 = await rpc(u, 'iniciar_demo');
  esp = s0.espacio_id;
  modelos = await rpc(u, 'modelos_vehiculo');
  ok(Array.isArray(modelos) && modelos.length >= 6, `modelos_vehiculo devuelve ≥ 6 modelos (${modelos?.length}: ${modelos?.map((m) => m.id).join(', ')})`);
  formaLista(modelos, 'ModeloVehiculo', 'modelos_vehiculo()');
  const malos = modelos.filter(
    (m) =>
      !['camion', 'camioneta'].includes(m.tipo) || !['van', 'cabina'].includes(m.carroceria) || ![2, 3].includes(num(m.ejes)) ||
      !(num(m.capacidad_kg) > 0) || !(num(m.largo_m) > 0 && num(m.ancho_m) > 0 && num(m.alto_m) > 0) ||
      !/^#[0-9a-f]{6}$/i.test(m.color ?? '') || !m.nombre || !m.descripcion,
  );
  ok(malos.length === 0, 'cada modelo: tipo, carrocería, ejes, capacidad, medidas, color hex, nombre y descripción válidos', `inválidos: ${malos.map((m) => m.id).join(', ')}`);
  const vol = modelos.filter((m) => !cerca(num(m.volumen_m3), num(m.largo_m) * num(m.ancho_m) * num(m.alto_m), 0.06));
  ok(vol.length === 0, 'volumen_m3 = largo × ancho × alto (caja interior)', vol.map((m) => `${m.id}: ${m.volumen_m3} vs ${(m.largo_m * m.ancho_m * m.alto_m).toFixed(2)}`).join('; '));
  ok(new Set(modelos.map((m) => m.id)).size === modelos.length, 'ids de modelo únicos');
  ok(modelos.some((m) => m.tipo === 'camion') && modelos.some((m) => m.tipo === 'camioneta'), 'hay camionetas y camiones para elegir');
  ok(modelos.some((m) => m.id === 'camion-2t'), 'el catálogo incluye camion-2t', `ids: ${modelos.map((m) => m.id).join(', ')}`);
  const otroU = await nuevoUsuario();
  await rpc(otroU, 'iniciar_demo');
  ok(mismo(await rpc(otroU, 'modelos_vehiculo'), modelos), 'catálogo global: otro visitante ve los mismos modelos');
});

// =====================================================================
await seccion('Estado inicial: inventario sembrado, patio y plan de carga de T-08 (TR-024)', async () => {
  tab = await rpc(u, 'tablero_traspasos');
  CEDIS = porNombre(tab.sucursales, 'CEDIS Tlalnepantla');
  NAU = porNombre(tab.sucursales, 'Sucursal Naucalpan');
  T08 = tab.unidades.find((x) => x.codigo === 'T-08');
  V01 = tab.unidades.find((x) => x.codigo === 'V-01');
  tr024 = porFolio(tab.traspasos, 'TR-024');
  carlos = porNombre(s0.choferes, 'Carlos Méndez');
  luis = porNombre(s0.choferes, 'Luis Ortega');

  inv0 = await inventario(u);
  forma(inv0, 'Inventario', 'inventario()');
  ok(inv0.productos.length >= 3, `inventario sembrado: ${inv0.productos.length} productos, ${inv0.existencias.length} existencias, ${inv0.movimientos.length} movimientos`);
  formaLista(inv0.productos, 'Producto', 'inventario.productos');
  formaLista(inv0.existencias, 'Existencia', 'inventario.existencias');
  formaLista(inv0.sucursales, 'Sucursal', 'inventario.sucursales');
  formaLista(inv0.movimientos, 'MovimientoInventario', 'inventario.movimientos');
  formaLista(inv0.recepciones_pendientes, 'RecepcionPendiente', 'inventario.recepciones_pendientes', { vacia: true });
  ok(inv0.productos.every((p) => p.espacio_id === esp), 'los productos son del espacio propio');
  ok(mismo(inv0.sucursales.map((s) => s.id).sort(), tab.sucursales.map((s) => s.id).sort()), 'inventario lista las 5 sucursales del espacio');
  ok(inv0.existencias.some((e) => e.sucursal_id === CEDIS.id && num(e.existencia) > 0), 'el CEDIS tiene existencias');
  ok(
    ['ALM-001', 'LIM-002', 'HIG-003'].every((s) => productoSku(inv0, s)),
    'los SKU de la carga de TR-024 (ALM-001, LIM-002, HIG-003) existen como productos',
  );
  ok(inv0.productos.some((p) => /\(demo\)/.test(`${p.descripcion} ${p.presentacion ?? ''}`)), 'los productos simulados se rotulan "(demo)"');
  const nMovBD = await contar(`select count(*) from public.movimientos_inventario where espacio_id = $1`, [esp]);
  ok(inv0.movimientos.length === Math.min(300, nMovBD), `inventario() devuelve ${inv0.movimientos.length} de ${nMovBD} movimientos del espacio (tope 300; el tope se prueba aparte)`);
  const fechas = inv0.movimientos.map((m) => Date.parse(m.creado_en));
  ok(fechas.every((f, i) => i === 0 || fechas[i - 1] >= f), 'registro ordenado del más nuevo al más viejo');
  const desc = cuadreRegistro(inv0);
  ok(desc.length === 0, 'registro inicial cuadra: Σ cantidades = existencia y el último resultante coincide', desc.slice(0, 6).join('; '));
  const descBD = await cuadreBD(db, esp);
  ok(descBD.length === 0, 'registro inicial cuadra en la tabla completa (suma acumulada por orden de captura)', descBD.join('; '));
  ok(!porFolio(inv0.recepciones_pendientes, 'TR-024'), 'TR-024 (en tránsito) aún no aparece en recepciones pendientes');
  resumen0 = resumenInventario(inv0);

  patio0 = await rpc(u, 'patio_flota');
  ok(Array.isArray(patio0) && patio0.length === 4, `patio_flota: ${patio0?.length} unidades`);
  formaLista(patio0, 'UnidadPatio', 'patio_flota()');
  const p08 = patio0.find((x) => x.codigo === 'T-08');
  ok(
    p08?.modelo_id === 'camion-2t' && num(p08.carga_kg) === 1480 && num(p08.cajas) === 24 && p08.chofer === 'Carlos Méndez' && p08.tipo === 'camion',
    'patio: T-08 con modelo camion-2t, 24 cajas, 1480 kg, Carlos Méndez',
    JSON.stringify(p08),
  );
  ok(patio0.every((x) => x.modelo_id && modelos.some((m) => m.id === x.modelo_id)), 'todas las unidades sembradas tienen un modelo del catálogo', patio0.map((x) => `${x.codigo}:${x.modelo_id}`).join(', '));

  pT08_0 = await plan(u, 'T-08');
  forma(pT08_0, 'PlanCarga', 'plan_carga(T-08)');
  forma(pT08_0.unidad, 'PlanCarga.unidad', 'plan.unidad');
  forma(pT08_0.totales, 'PlanCarga.totales', 'plan.totales');
  if (pT08_0.traspaso) forma(pT08_0.traspaso, 'PlanCarga.traspaso', 'plan.traspaso');
  formaLista(pT08_0.lineas, 'LineaCarga', 'plan_carga(T-08).lineas');
  forma(pT08_0.modelo, 'ModeloVehiculo', 'plan.modelo');
  forma(pT08_0.origen, 'Sucursal', 'plan.origen');
  formaLista(pT08_0.disponibles, 'Disponible', 'plan_carga(T-08).disponibles');
  const t = pT08_0.totales;
  ok(num(t.cajas) === 24 && cerca(num(t.peso_kg), 1480), `plan_carga(T-08): ${t.cajas} cajas y ${t.peso_kg} kg a bordo (esperado 24 y 1480)`);
  ok(
    pT08_0.unidad.modelo_id === 'camion-2t' && pT08_0.modelo?.id === 'camion-2t' && pT08_0.unidad.codigo === 'T-08' && pT08_0.unidad.id === T08.id,
    'T-08 usa el modelo camion-2t',
    `unidad.modelo_id=${pT08_0.unidad.modelo_id}, modelo.id=${pT08_0.modelo?.id}`,
  );
  ok(
    pT08_0.unidad.estado === 'en_ruta' && pT08_0.traspaso?.folio === 'TR-024' && pT08_0.traspaso?.estado === 'en_transito' &&
      pT08_0.traspaso?.destino === 'Sucursal Naucalpan',
    'T-08 en tránsito: unidad en_ruta con TR-024 en_transito → Sucursal Naucalpan',
    `unidad.estado=${pT08_0.unidad.estado}, traspaso=${JSON.stringify(pT08_0.traspaso)}`,
  );
  ok(pT08_0.origen?.id === CEDIS.id, `origen de la carga: ${pT08_0.origen?.nombre}`);
  ok(pT08_0.unidad.chofer === 'Carlos Méndez', 'plan.unidad.chofer = Carlos Méndez');
  ok(
    num(t.capacidad_kg) === num(pT08_0.unidad.capacidad_kg) && cerca(num(t.volumen_max_m3), num(pT08_0.modelo?.volumen_m3), 0.01),
    `totales: capacidad ${t.capacidad_kg} kg = unidad; volumen máx ${t.volumen_max_m3} m³ = modelo`,
  );
  ok(cerca(num(t.pct_peso), (1480 / num(t.capacidad_kg)) * 100, 0.6), `pct_peso ${t.pct_peso} ≈ 1480 / ${t.capacidad_kg}`);
  const volLineas = pT08_0.lineas.reduce((s, l) => s + (num(l.cantidad) * num(l.largo_cm) * num(l.ancho_cm) * num(l.alto_cm)) / 1e6, 0);
  ok(volLineas > 0 && cerca(num(t.volumen_m3), volLineas, 0.02), `volumen a bordo ${t.volumen_m3} m³ = Σ cajas × medidas (${volLineas.toFixed(3)})`);
  ok(cerca(num(t.pct_volumen), (num(t.volumen_m3) / num(t.volumen_max_m3)) * 100, 0.6), `pct_volumen ${t.pct_volumen}`);
  const skus = pT08_0.lineas.map((l) => `${l.sku}×${l.cantidad}`).sort();
  ok(mismo(skus, ['ALM-001×12', 'HIG-003×4', 'LIM-002×8']), `líneas de T-08: ${skus.join(', ')}`);
  ok(
    pT08_0.lineas.every((l) => l.producto_id && num(l.largo_cm) > 0 && num(l.peso_caja_kg) > 0 && l.traspaso_id === tr024.id && l.folio === 'TR-024'),
    'líneas de T-08 ligadas a producto (con medidas y peso por caja) y a TR-024',
  );
  ok(pT08_0.lineas.every((l) => cerca(num(l.peso_kg), num(l.cantidad) * num(l.peso_caja_kg), 0.05)), 'peso de cada línea = cajas × peso por caja');
  ok(pT08_0.disponibles.every((d) => num(d.existencia) > 0), 'disponibles: solo productos con existencia en el origen');
  ok(
    pT08_0.disponibles.every((d) => num(d.existencia) === existenciaDe(inv0, pT08_0.origen.id, d.id)),
    'disponibles.existencia coincide con la existencia del origen en inventario()',
  );
  pV01_0 = await plan(u, 'V-01');
  ok(pV01_0.unidad.id === V01.id && pV01_0.origen?.id === CEDIS.id, `V-01: origen ${pV01_0.origen?.nombre}, traspaso ${pV01_0.traspaso?.folio ?? 'ninguno'}`);
  V03 = tab.unidades.find((x) => x.codigo === 'V-03');
  await debeFallar(plan(u, 'NO-EXISTE'), /no encontrad|no existe/i, 'plan_carga de un código inexistente se rechaza');
});

// =====================================================================
await seccion('agregar_carga en V-01: descuenta el CEDIS y registra movimiento "carga"', async () => {
  chico = await crearProducto(u, 'PRB-CHICO', { p_descripcion: 'Caja chica de prueba (demo)' });
  const iA = await inventario(u);
  await mover(u, CEDIS.id, chico.id, 'entrada', 10, 'Entrada de prueba');
  const iB = await inventario(u);
  const mE = movsNuevos(iA, iB);
  ok(
    existenciaDe(iB, CEDIS.id, chico.id) === 10 && mE.length === 1 && mE[0].tipo === 'entrada' && num(mE[0].cantidad) === 10 &&
      num(mE[0].existencia_resultante) === 10 && mE[0].nota === 'Entrada de prueba' && mE[0].unidad === null,
    'entrada de 10 cajas al CEDIS con su movimiento',
    descMov(mE[0]),
  );
  const antes = await plan(u, 'V-01');
  const p1 = await agregar(u, V01.id, chico.id, 2);
  forma(p1, 'PlanCarga', 'agregar_carga devuelve PlanCarga');
  ok(num(p1.totales.cajas) === num(antes.totales.cajas) + 2, `cajas a bordo ${antes.totales.cajas} → ${p1.totales.cajas}`);
  ok(cerca(num(p1.totales.peso_kg), num(antes.totales.peso_kg) + 2), `peso a bordo ${antes.totales.peso_kg} → ${p1.totales.peso_kg} kg`);
  ok(cerca(num(p1.totales.volumen_m3), num(antes.totales.volumen_m3) + 0.016, 0.006), `volumen a bordo ${antes.totales.volumen_m3} → ${p1.totales.volumen_m3} m³`);
  const l = p1.lineas.find((x) => x.producto_id === chico.id);
  forma(l, 'LineaCarga', 'línea nueva');
  ok(
    l && num(l.cantidad) === 2 && cerca(num(l.peso_kg), 2) && num(l.largo_cm) === 20 && num(l.peso_caja_kg) === 1 && l.sku === 'PRB-CHICO',
    'la línea nueva lleva 2 cajas, 2 kg y las medidas del producto',
    JSON.stringify(l),
  );
  ok(l && l.folio === (p1.traspaso?.folio ?? null) && l.traspaso_id === (p1.traspaso?.id ?? null), `la carga se asocia al traspaso activo (${p1.traspaso?.folio ?? 'ninguno'})`);
  ok(num(p1.disponibles.find((d) => d.id === chico.id)?.existencia) === 8, 'disponibles refleja 8 cajas restantes en el origen');
  const iC = await inventario(u);
  ok(existenciaDe(iC, CEDIS.id, chico.id) === 8, `existencia en CEDIS 10 → ${existenciaDe(iC, CEDIS.id, chico.id)}`);
  const m = movsNuevos(iB, iC);
  ok(
    m.length === 1 && m[0].tipo === 'carga' && num(m[0].cantidad) === -2 && num(m[0].existencia_resultante) === 8 &&
      m[0].sucursal_id === CEDIS.id && m[0].sucursal === 'CEDIS Tlalnepantla' && m[0].unidad === 'V-01' && m[0].sku === 'PRB-CHICO' &&
      m[0].producto_id === chico.id,
    'movimiento "carga" −2 con existencia_resultante 8, sucursal CEDIS y unidad V-01',
    `${m.length} movimiento(s): ${m.map(descMov).join(' | ')}`,
  );
  ok(m[0] && (m[0].folio ?? null) === (p1.traspaso?.folio ?? null), `el movimiento lleva el folio del traspaso (${m[0]?.folio ?? 'null'})`);
  const patio = await rpc(u, 'patio_flota');
  const pv = patio.find((x) => x.codigo === 'V-01');
  ok(num(pv.cajas) === num(p1.totales.cajas) && cerca(num(pv.carga_kg), num(p1.totales.peso_kg)), 'patio_flota refleja la carga de V-01');
});

// =====================================================================
await seccion('Rechazos de agregar_carga sin cambios parciales', async () => {
  pesado = await crearProducto(u, 'PRB-PESADO', { p_descripcion: 'Caja pesada de prueba (demo)', p_largo_cm: 30, p_ancho_cm: 30, p_alto_cm: 30, p_peso_kg: 100 });
  voluminoso = await crearProducto(u, 'PRB-VOLUMEN', { p_descripcion: 'Caja voluminosa de prueba (demo)', p_largo_cm: 100, p_ancho_cm: 80, p_alto_cm: 80, p_peso_kg: 2, p_max_apilado: 2 });
  largo = await crearProducto(u, 'PRB-LARGO', { p_descripcion: 'Tubo largo de prueba (demo)', p_largo_cm: 300, p_ancho_cm: 30, p_alto_cm: 30, p_peso_kg: 1 });
  const base = await plan(u, 'V-01');
  const libreKg = num(base.totales.capacidad_kg) - num(base.totales.peso_kg);
  const libreM3 = num(base.totales.volumen_max_m3) - num(base.totales.volumen_m3);
  const nPeso = Math.floor(libreKg / 100) + 1;
  // El rechazo debe ser SOLO por peso: el volumen de esas cajas sí cabe.
  ok(nPeso * VOL_PESADO <= libreM3, `(preparación) ${nPeso} cajas de 100 kg ocupan ${(nPeso * VOL_PESADO).toFixed(3)} m³ ≤ ${libreM3.toFixed(3)} m³ libres`);
  await mover(u, CEDIS.id, pesado.id, 'entrada', nPeso + 5);
  await rechazoLimpio(u, 'V-01', () => agregar(u, V01.id, pesado.id, nPeso), RE_PESO,
    `exceder capacidad: ${nPeso} cajas de 100 kg con ${libreKg} kg libres se rechaza (por peso, no por volumen)`, RE_VOLUMEN);

  const nVol = Math.floor(libreM3 / VOL_VOLUMINOSO) + 1;
  // El rechazo debe ser SOLO por volumen: el peso de esas cajas sí cabe.
  ok(nVol * 2 <= libreKg, `(preparación) ${nVol} cajas voluminosas pesan ${nVol * 2} kg ≤ ${libreKg} kg libres`);
  await mover(u, CEDIS.id, voluminoso.id, 'entrada', nVol + 2);
  await rechazoLimpio(u, 'V-01', () => agregar(u, V01.id, voluminoso.id, nVol), RE_VOLUMEN,
    `exceder volumen: ${nVol} cajas de 0.64 m³ (${nVol * 2} kg) con ${libreM3.toFixed(2)} m³ libres se rechaza (por volumen, no por peso)`, RE_PESO);

  // Caja que no cabe físicamente (300 cm) aunque sobren kg y m³.
  const mV = base.modelo;
  ok(mV && 300 > num(mV.largo_m) * 100 && 300 > num(mV.ancho_m) * 100, `(preparación) PRB-LARGO (300 cm) no entra en la caja de ${mV?.id} (${mV?.largo_m} × ${mV?.ancho_m} × ${mV?.alto_m} m) en ninguna orientación`);
  await mover(u, CEDIS.id, largo.id, 'entrada', 3);
  await rechazoLimpio(u, 'V-01', () => agregar(u, V01.id, largo.id, 1), RE_NO_CABE,
    `una caja de 300 × 30 × 30 cm (1 kg, 0.027 m³) que no cabe en ${mV?.id} se rechaza`);

  await rechazoLimpio(u, 'V-01', () => agregar(u, V01.id, chico.id, 9), RE_EXISTENCIA, 'existencia insuficiente (9 cajas con 8 en CEDIS) se rechaza');
  await rechazoLimpio(u, 'V-01', () => agregar(u, V01.id, chico.id, 0), RE_CANTIDAD, 'agregar 0 cajas se rechaza');
  await rechazoLimpio(u, 'V-01', () => agregar(u, V01.id, chico.id, -3), RE_CANTIDAD, 'agregar cantidad negativa se rechaza');
  await rechazoLimpio(u, 'V-01', () => agregar(u, V01.id, chico.id, 1.5), RE_CANTIDAD, 'agregar 1.5 cajas (fracción) se rechaza');
  await rechazoLimpio(u, 'V-01', () => agregar(u, V01.id, randomUUID(), 1), RE_NO_ENCONTRADO, 'agregar un producto inexistente se rechaza');
  await rechazoLimpio(u, 'V-01', () => agregar(u, randomUUID(), chico.id, 1), RE_NO_ENCONTRADO, 'agregar a una unidad inexistente se rechaza');
});

// =====================================================================
await seccion('Límite exacto de peso y volumen: llegar al 100 % se acepta; una caja más se rechaza', async () => {
  // Peso: 2 cajas que dejan peso_kg == capacidad_kg exacto.
  const b = await plan(u, 'V-01');
  const libreKg = Number((num(b.totales.capacidad_kg) - num(b.totales.peso_kg)).toFixed(3));
  const pesoCaja = libreKg / 2;
  const exKg = await crearProducto(u, 'PRB-EXACTO-KG', { p_descripcion: 'Caja de peso exacto (demo)', p_peso_kg: pesoCaja });
  await mover(u, CEDIS.id, exKg.id, 'entrada', 3);
  const pK = await agregar(u, V01.id, exKg.id, 2);
  ok(
    cerca(num(pK.totales.peso_kg), num(pK.totales.capacidad_kg), 0.001) && num(pK.totales.pct_peso) === 100,
    `2 cajas de ${pesoCaja} kg llenan V-01 al límite: ${pK.totales.peso_kg} de ${pK.totales.capacidad_kg} kg (pct_peso ${pK.totales.pct_peso})`,
    JSON.stringify(pK.totales),
  );
  await rechazoLimpio(u, 'V-01', () => agregar(u, V01.id, exKg.id, 1), RE_PESO, 'con la unidad al 100 % de peso, 1 caja más se rechaza', RE_VOLUMEN);
  const lK = pK.lineas.find((x) => x.producto_id === exKg.id);
  const pK2 = await quitar(u, lK.id, null);
  ok(num(pK2.totales.cajas) === num(b.totales.cajas) && cerca(num(pK2.totales.peso_kg), num(b.totales.peso_kg), 0.001), 'bajar la línea completa (el traspaso conserva otra línea) regresa al peso previo');

  // Volumen: 8 cajas de 100 × 80 × h cm que dejan volumen_m3 == volumen_max_m3 exacto.
  const libreCm3 = Math.round((num(b.totales.volumen_max_m3) - num(b.totales.volumen_m3)) * 1e6);
  const alto = Number((libreCm3 / (8 * 100 * 80)).toFixed(4));
  const altoMax = num(b.modelo.alto_m) * 100;
  if (!ok(alto > 0 && alto <= altoMax && alto * 8 * 100 * 80 === libreCm3, `(preparación) 8 cajas de 100 × 80 × ${alto} cm = ${libreCm3} cm³ libres exactos (alto ≤ ${altoMax} cm)`)) return;
  const exM3 = await crearProducto(u, 'PRB-EXACTO-M3', { p_descripcion: 'Caja de volumen exacto (demo)', p_largo_cm: 100, p_ancho_cm: 80, p_alto_cm: alto, p_peso_kg: 1 });
  await mover(u, CEDIS.id, exM3.id, 'entrada', 9);
  const pV = await agregar(u, V01.id, exM3.id, 8);
  ok(
    cerca(num(pV.totales.volumen_m3), num(pV.totales.volumen_max_m3), 0.0005) && num(pV.totales.pct_volumen) === 100,
    `8 cajas llenan la caja de carga al límite: ${pV.totales.volumen_m3} de ${pV.totales.volumen_max_m3} m³ (pct_volumen ${pV.totales.pct_volumen})`,
    JSON.stringify(pV.totales),
  );
  await rechazoLimpio(u, 'V-01', () => agregar(u, V01.id, exM3.id, 1), RE_VOLUMEN, 'con la caja de carga al 100 % de volumen, 1 caja más se rechaza', RE_PESO);
  const lV = pV.lineas.find((x) => x.producto_id === exM3.id);
  const pV2 = await quitar(u, lV.id, null);
  ok(num(pV2.totales.cajas) === num(b.totales.cajas) && cerca(num(pV2.totales.volumen_m3), num(b.totales.volumen_m3), 0.0005), 'bajar la línea completa regresa al volumen previo');
});

// =====================================================================
await seccion('T-08 en tránsito: no se puede cargar ni descargar', async () => {
  await rechazoLimpio(u, 'T-08', () => agregar(u, T08.id, chico.id, 1), RE_TRANSITO, 'agregar_carga en T-08 en tránsito se rechaza');
  const linea = pT08_0.lineas[0];
  await rechazoLimpio(u, 'T-08', () => quitar(u, linea.id, 1), RE_TRANSITO, `quitar_carga de T-08 en tránsito (${linea.sku}) se rechaza`);
  await rechazoLimpio(u, 'T-08', () => quitar(u, linea.id, null), RE_TRANSITO, 'quitar toda la línea de T-08 en tránsito se rechaza');
});

// =====================================================================
await seccion('quitar_carga: regresa la existencia con movimiento "descarga"', async () => {
  const p0 = await plan(u, 'V-01');
  const l = p0.lineas.find((x) => x.producto_id === chico.id);
  const i0 = await inventario(u);
  const p1 = await quitar(u, l.id, 1);
  const i1 = await inventario(u);
  ok(cajasDe(p1, chico.id) === 1 && num(p1.totales.cajas) === num(p0.totales.cajas) - 1, 'quitar 1 caja: queda 1 en la línea');
  ok(existenciaDe(i1, CEDIS.id, chico.id) === 9, `existencia en CEDIS 8 → ${existenciaDe(i1, CEDIS.id, chico.id)}`);
  const m1 = movsNuevos(i0, i1);
  ok(
    m1.length === 1 && m1[0].tipo === 'descarga' && num(m1[0].cantidad) === 1 && num(m1[0].existencia_resultante) === 9 &&
      m1[0].sucursal_id === CEDIS.id && m1[0].unidad === 'V-01',
    'movimiento "descarga" +1 con existencia_resultante 9',
    m1.map(descMov).join(' | '),
  );
  await rechazoLimpio(u, 'V-01', () => quitar(u, l.id, 5), null, 'quitar más cajas de las que tiene la línea se rechaza');
  await rechazoLimpio(u, 'V-01', () => quitar(u, l.id, 0), null, 'quitar 0 cajas se rechaza');
  const p2 = await quitar(u, l.id, null);
  const i2 = await inventario(u);
  ok(cajasDe(p2, chico.id) === 0 && !p2.lineas.some((x) => x.id === l.id), 'quitar sin cantidad baja toda la línea');
  ok(existenciaDe(i2, CEDIS.id, chico.id) === 10, `existencia en CEDIS vuelve a ${existenciaDe(i2, CEDIS.id, chico.id)}`);
  const m2 = movsNuevos(i1, i2);
  ok(m2.length === 1 && m2[0].tipo === 'descarga' && num(m2[0].cantidad) === 1 && num(m2[0].existencia_resultante) === 10, 'segundo "descarga" +1 → 10', m2.map(descMov).join(' | '));
  ok(mismo(p2.totales, p0.totales) || (num(p2.totales.cajas) === num(p0.totales.cajas) - 2), 'totales de V-01 vuelven a los de antes de la carga de prueba');
  await debeFallar(quitar(u, l.id, 1), /no encontrad|no existe/i, 'quitar una línea que ya no existe se rechaza');
});

// =====================================================================
await seccion('asignar_modelo: más chico con sobrecarga se rechaza; más grande actualiza capacidad y tipo', async () => {
  const p0 = await plan(u, 'V-01');
  const original = p0.modelo;
  const cap = num(p0.totales.capacidad_kg);
  const menores = modelos.filter((m) => num(m.capacidad_kg) < cap).sort((a, b) => num(a.capacidad_kg) - num(b.capacidad_kg));
  const grande = [...modelos].sort((a, b) => num(b.capacidad_kg) - num(a.capacidad_kg))[0];
  if (!ok(menores.length > 0, `hay un modelo más chico que el de V-01 (${original?.id}, ${cap} kg)`)) return;
  const mChico = menores[0];
  let carga = num(p0.totales.peso_kg);
  if (carga <= num(mChico.capacidad_kg)) {
    const k = Math.floor((num(mChico.capacidad_kg) - carga) / 100) + 1;
    if (!ok(carga + k * 100 <= cap, `se puede sobrecargar V-01 respecto a ${mChico.id} (${mChico.capacidad_kg} kg) sin exceder ${cap} kg`)) return;
    const ex = existenciaDe(await inventario(u), CEDIS.id, pesado.id);
    if (ex < k) await mover(u, CEDIS.id, pesado.id, 'entrada', k - ex);
    const pk = await agregar(u, V01.id, pesado.id, k);
    carga = num(pk.totales.peso_kg);
  }
  ok(carga > num(mChico.capacidad_kg), `V-01 lleva ${carga} kg, más que ${mChico.id} (${mChico.capacidad_kg} kg)`);
  const pPre = await plan(u, 'V-01');
  await rechazoLimpio(u, 'V-01', () => rpc(u, 'asignar_modelo', { p_unidad: V01.id, p_modelo: mChico.id }), RE_PESO,
    `asignar ${mChico.id} a V-01 sobrecargada se rechaza`);
  const pG = await rpc(u, 'asignar_modelo', { p_unidad: V01.id, p_modelo: grande.id });
  forma(pG, 'PlanCarga', 'asignar_modelo devuelve PlanCarga');
  ok(
    pG.unidad.modelo_id === grande.id && pG.modelo?.id === grande.id && num(pG.unidad.capacidad_kg) === num(grande.capacidad_kg) &&
      num(pG.totales.capacidad_kg) === num(grande.capacidad_kg) && pG.unidad.tipo === grande.tipo &&
      cerca(num(pG.totales.volumen_max_m3), num(grande.volumen_m3), 0.01),
    `asignar ${grande.id} (${grande.tipo}, ${grande.capacidad_kg} kg) actualiza modelo, capacidad, tipo y volumen máximo`,
    JSON.stringify({ unidad: pG.unidad, totales: pG.totales }),
  );
  ok(
    mismo(pG.lineas.map((x) => [x.id, num(x.cantidad)]).sort(), pPre.lineas.map((x) => [x.id, num(x.cantidad)]).sort()) &&
      cerca(num(pG.totales.peso_kg), num(pPre.totales.peso_kg)) && num(pG.totales.cajas) === num(pPre.totales.cajas),
    'la carga a bordo no cambia al cambiar de modelo',
  );
  const u2 = (await rpc(u, 'tablero_traspasos')).unidades.find((x) => x.id === V01.id);
  ok(num(u2.capacidad_kg) === num(grande.capacidad_kg) && u2.tipo === grande.tipo, `tabla unidades: V-01 queda ${u2.tipo} de ${u2.capacidad_kg} kg`);
  const pv = (await rpc(u, 'patio_flota')).find((x) => x.codigo === 'V-01');
  ok(pv.modelo_id === grande.id && num(pv.capacidad_kg) === num(grande.capacidad_kg), 'patio_flota refleja el modelo nuevo');
  await debeFallar(rpc(u, 'asignar_modelo', { p_unidad: V01.id, p_modelo: 'no-existe' }), /modelo|no encontrad|no existe|no válid/i, 'modelo inexistente se rechaza');
  const pR = await rpc(u, 'asignar_modelo', { p_unidad: V01.id, p_modelo: original.id });
  ok(pR.unidad.modelo_id === original.id && num(pR.unidad.capacidad_kg) === cap && pR.unidad.tipo === p0.unidad.tipo, `regresar a ${original.id} (la carga cabe) restaura capacidad ${cap} kg y tipo ${p0.unidad.tipo}`);
});

// =====================================================================
await seccion('registrar_movimiento y fijar_minimo: control exacto por sucursal', async () => {
  let iA = await inventario(u);
  const e0 = existenciaDe(iA, CEDIS.id, chico.id);
  await rechazoLimpio(u, 'V-01', () => mover(u, CEDIS.id, chico.id, 'salida', e0 + 1), RE_EXISTENCIA, `salida de ${e0 + 1} con existencia ${e0} se rechaza`);
  let iB = await mover(u, CEDIS.id, chico.id, 'salida', 3, 'Merma (demo)');
  forma(iB, 'Inventario', 'registrar_movimiento devuelve Inventario');
  let m = movsNuevos(iA, iB);
  ok(
    existenciaDe(iB, CEDIS.id, chico.id) === e0 - 3 && m.length === 1 && m[0].tipo === 'salida' && num(m[0].cantidad) === -3 &&
      num(m[0].existencia_resultante) === e0 - 3 && m[0].nota === 'Merma (demo)',
    `salida de 3: ${e0} → ${e0 - 3}, movimiento −3 con nota`,
    descMov(m[0]),
  );
  iA = iB;
  iB = await mover(u, CEDIS.id, chico.id, 'ajuste', 12, 'Conteo físico');
  m = movsNuevos(iA, iB);
  ok(
    existenciaDe(iB, CEDIS.id, chico.id) === 12 && m.length === 1 && m[0].tipo === 'ajuste' && num(m[0].cantidad) === 12 - (e0 - 3) &&
      num(m[0].existencia_resultante) === 12,
    `ajuste a 12 registra la diferencia (+${12 - (e0 - 3)})`,
    descMov(m[0]),
  );
  iA = iB;
  iB = await mover(u, CEDIS.id, chico.id, 'ajuste', 4);
  m = movsNuevos(iA, iB);
  ok(m.length === 1 && m[0].tipo === 'ajuste' && num(m[0].cantidad) === -8 && num(m[0].existencia_resultante) === 4, 'ajuste a 4 registra −8', descMov(m[0]));
  await rechazoLimpio(u, 'V-01', () => mover(u, CEDIS.id, chico.id, 'ajuste', -1), null, 'ajuste a existencia negativa se rechaza');
  await rechazoLimpio(u, 'V-01', () => mover(u, CEDIS.id, chico.id, 'entrada', 0), null, 'entrada de 0 cajas se rechaza');
  await rechazoLimpio(u, 'V-01', () => mover(u, CEDIS.id, chico.id, 'entrada', -5), null, 'entrada negativa se rechaza');
  await rechazoLimpio(u, 'V-01', () => mover(u, CEDIS.id, chico.id, 'carga', 1), null, 'registrar_movimiento no acepta tipo "carga" (solo entrada/salida/ajuste)');
  await rechazoLimpio(u, 'V-01', () => mover(u, CEDIS.id, chico.id, 'recepcion', 1), null, 'registrar_movimiento no acepta tipo "recepcion"');
  iA = await mover(u, NAU.id, chico.id, 'entrada', 5);
  ok(existenciaDe(iA, NAU.id, chico.id) === 5 && existenciaDe(iA, CEDIS.id, chico.id) === 4, 'existencias separadas por sucursal (Naucalpan 5, CEDIS 4)');
  const iM = await rpc(u, 'fijar_minimo', { p_sucursal: NAU.id, p_producto: chico.id, p_minimo: 6 });
  ok(num(filaExistencia(iM, NAU.id, chico.id)?.minimo) === 6 && existenciaDe(iM, NAU.id, chico.id) === 5, 'fijar_minimo guarda el mínimo sin tocar la existencia');
  ok(movsNuevos(iA, iM).length === 0, 'fijar_minimo no genera movimientos');
  await rechazoLimpio(u, 'V-01', () => rpc(u, 'fijar_minimo', { p_sucursal: NAU.id, p_producto: chico.id, p_minimo: -1 }), null, 'mínimo negativo se rechaza');
  const desc = cuadreRegistro(await inventario(u));
  ok(desc.length === 0, 'el registro cuadra con las existencias tras cargas, descargas, entradas, salidas y ajustes', desc.slice(0, 6).join('; '));
});

// =====================================================================
await seccion('guardar_producto: alta, edición y validaciones', async () => {
  const iA = await inventario(u);
  const iB = await rpc(u, 'guardar_producto', productoBase('PRB-CHICO', { p_id: chico.id, p_descripcion: 'Caja chica editada (demo)', p_color: '#112233' }));
  const pE = iB.productos.find((p) => p.id === chico.id);
  ok(iB.productos.length === iA.productos.length && pE?.descripcion === 'Caja chica editada (demo)' && pE.color === '#112233', 'guardar_producto con id edita sin duplicar');
  ok(existenciaDe(iB, CEDIS.id, chico.id) === existenciaDe(iA, CEDIS.id, chico.id), 'editar el producto no cambia existencias');
  await rechazoLimpio(u, 'V-01', () => rpc(u, 'guardar_producto', productoBase('PRB-CHICO')), /sku|existe|duplicad|repetid/i, 'SKU duplicado se rechaza');
  await rechazoLimpio(u, 'V-01', () => rpc(u, 'guardar_producto', productoBase('   ')), /sku|clave/i, 'SKU vacío se rechaza');
  await rechazoLimpio(u, 'V-01', () => rpc(u, 'guardar_producto', productoBase('PRB-X1', { p_descripcion: '  ' })), /descripci/i, 'descripción vacía se rechaza');
  await rechazoLimpio(u, 'V-01', () => rpc(u, 'guardar_producto', productoBase('PRB-X2', { p_largo_cm: 0 })), /medida|dimensi|largo|cm/i, 'largo 0 se rechaza');
  await rechazoLimpio(u, 'V-01', () => rpc(u, 'guardar_producto', productoBase('PRB-X3', { p_peso_kg: -1 })), /peso/i, 'peso negativo se rechaza');
  await rechazoLimpio(u, 'V-01', () => rpc(u, 'guardar_producto', productoBase('PRB-X4', { p_max_apilado: 0 })), /apil/i, 'máximo apilado 0 se rechaza');
});

// =====================================================================
await seccion('Registro inmutable y escrituras directas bloqueadas', async () => {
  if (!ok(!!tablaMov, `tabla del registro de movimientos identificada (${tablaMov})`, `tablas nuevas: ${tablasNuevasR.join(', ')}`)) return;
  const colsMov = await columnas(tablaMov);
  const hMov = await huella(tablaMov);
  const colCant = colsMov.includes('cantidad') ? 'cantidad' : colsMov.find((c) => c !== 'id');
  const filtroEsp = colsMov.includes('espacio_id') ? ' where espacio_id = $1' : '';
  const prm = filtroEsp ? [esp] : [];
  await debeFallar(conRol(u, `update public."${tablaMov}" set "${colCant}" = "${colCant}"${filtroEsp}`, prm), null, `UPDATE directo al registro (${tablaMov}) como authenticated falla`);
  await debeFallar(conRol(u, `delete from public."${tablaMov}"${filtroEsp}`, prm), null, 'DELETE directo al registro como authenticated falla');
  await debeFallar(conRol(u, `insert into public."${tablaMov}" default values`), null, 'INSERT directo al registro como authenticated falla');
  ok((await huella(tablaMov)) === hMov, 'el registro quedó idéntico');

  const huellas = {};
  for (const t of [...tablasNuevasR, 'cargas', 'unidades']) huellas[t] = await huella(t);
  for (const t of [...tablasNuevasR, 'cargas']) {
    const cols = await columnas(t);
    const c0 = cols.find((c) => c !== 'id') ?? cols[0];
    for (const [nombre, sql] of [
      ['INSERT', `insert into public."${t}" default values`],
      ['UPDATE', `update public."${t}" set "${c0}" = "${c0}"`],
      ['DELETE', `delete from public."${t}"`],
      ['TRUNCATE', `truncate public."${t}" cascade`],
    ]) {
      await debeFallar(conRol(u, sql), /permission denied|denegad|no se puede|solo lectura|inmutable/i, `authenticated (operador) no puede ${nombre} en ${t}`);
    }
  }
  await debeFallar(conRol(u, `update public.unidades set capacidad_kg = 99999, modelo_id = null where espacio_id = $1`, [esp]), /permission denied/, 'authenticated no puede cambiar capacidad/modelo de unidades con UPDATE directo');
  const cambiadas = [];
  for (const t of Object.keys(huellas)) if ((await huella(t)) !== huellas[t]) cambiadas.push(t);
  ok(cambiadas.length === 0, 'datos intactos tras los intentos de escritura directa', `cambiaron: ${cambiadas.join(', ')}`);
});

// =====================================================================
await seccion('Chofer: sin inventario ni carga; solo su propio plan_carga', async () => {
  const lV = (await plan(u, 'V-01')).lineas[0] ?? pT08_0.lineas[0];
  await rpc(u, 'cambiar_rol', { p_rol: 'chofer', p_chofer: carlos.id });
  try {
    await debeFallar(inventario(u), RE_OPERADOR, 'chofer no puede llamar inventario()');
    await debeFallar(agregar(u, V01.id, chico.id, 1), RE_OPERADOR, 'chofer no puede agregar_carga');
    await debeFallar(quitar(u, lV.id, 1), RE_OPERADOR, 'chofer no puede quitar_carga');
    await debeFallar(mover(u, CEDIS.id, chico.id, 'entrada', 1), RE_OPERADOR, 'chofer no puede registrar_movimiento');
    await debeFallar(rpc(u, 'guardar_producto', productoBase('PRB-CHOFER')), RE_OPERADOR, 'chofer no puede guardar_producto');
    await debeFallar(rpc(u, 'fijar_minimo', { p_sucursal: CEDIS.id, p_producto: chico.id, p_minimo: 1 }), RE_OPERADOR, 'chofer no puede fijar_minimo');
    await debeFallar(rpc(u, 'asignar_modelo', { p_unidad: V01.id, p_modelo: modelos[0].id }), RE_OPERADOR, 'chofer no puede asignar_modelo');
    await debeFallar(rpc(u, 'recibir_traspaso', { p_traspaso: tr024.id }), RE_OPERADOR, 'chofer no puede recibir_traspaso');
    const pC = await plan(u, 'T-08');
    ok(
      num(pC.totales.cajas) === 24 && cerca(num(pC.totales.peso_kg), 1480) && pC.lineas.length === 3 && pC.traspaso?.folio === 'TR-024',
      `Carlos ve su plan_carga de T-08 (${pC.totales.cajas} cajas, ${pC.totales.peso_kg} kg)`,
    );
    const pAjeno = await falla(plan(u, 'V-01'));
    if (pAjeno !== null) ok(true, `plan_carga de V-01 (ajena) se rechaza para Carlos: ${pAjeno}`);
    else {
      const p = await plan(u, 'V-01');
      ok(p.lineas.length === 0 && p.traspaso === null && num(p.totales.cajas) === 0, 'plan_carga de V-01 (ajena) no muestra líneas ni traspaso a Carlos', `líneas: ${p.lineas.length}, traspaso: ${p.traspaso?.folio}`);
    }
    if (tablaMov) {
      const n = (await conRol(u, `select count(*)::int as n from public."${tablaMov}"`))[0].n;
      ok(n === 0, `SELECT directo al registro (${tablaMov}) como chofer: ${n} filas`);
    }
  } finally {
    await rpc(u, 'cambiar_rol', { p_rol: 'operador' });
  }
});

// =====================================================================
await seccion('Aislamiento entre espacios', async () => {
  otro = await nuevoUsuario();
  const so = await rpc(otro, 'iniciar_demo');
  espOtro = so.espacio_id;
  const invU = await inventario(u);
  const pV = await plan(u, 'V-01');
  const lineaU = pV.lineas[0];
  const invO = await inventario(otro);
  const idsU = new Set(invU.productos.map((p) => p.id));
  const movU = new Set(invU.movimientos.map((m) => m.id));
  ok(invO.productos.length > 0 && !invO.productos.some((p) => idsU.has(p.id)), 'otro visitante no ve productos del primero');
  ok(!invO.productos.some((p) => p.sku.startsWith('PRB-')), 'otro visitante no ve los SKU de prueba del primero');
  ok(!invO.movimientos.some((m) => movU.has(m.id)), 'otro visitante no ve movimientos del primero');
  ok(!invO.existencias.some((e) => idsU.has(e.producto_id)), 'otro visitante no ve existencias del primero');
  ok(invO.sucursales.every((s) => s.espacio_id === espOtro), 'inventario del otro: solo sus sucursales');
  for (const t of tablasNuevasR) {
    if (!(await columnas(t)).includes('espacio_id')) continue;
    const n = (await conRol(otro, `select count(*)::int as n from public."${t}" where espacio_id = $1`, [esp]))[0].n;
    ok(n === 0, `SELECT directo a ${t} del espacio ajeno: ${n} filas`);
  }
  const tabO = await rpc(otro, 'tablero_traspasos');
  const V01o = tabO.unidades.find((x) => x.codigo === 'V-01');
  const CEDISo = porNombre(tabO.sucursales, 'CEDIS Tlalnepantla');
  const prodO = invO.productos.find((p) => num(invO.existencias.find((e) => e.producto_id === p.id && e.sucursal_id === CEDISo.id)?.existencia) > 0) ?? invO.productos[0];
  const antesU = await foto(u, 'V-01');
  const antesO = await foto(otro, 'V-01');
  await debeFallar(agregar(otro, V01.id, prodO.id, 1), null, 'no puede agregar_carga a la unidad_id ajena');
  await debeFallar(agregar(otro, V01o.id, chico.id, 1), null, 'no puede subir a su unidad un producto_id ajeno');
  if (lineaU) await debeFallar(quitar(otro, lineaU.id, null), null, 'no puede quitar_carga de una línea ajena');
  await debeFallar(rpc(otro, 'asignar_modelo', { p_unidad: V01.id, p_modelo: modelos[0].id }), null, 'no puede asignar_modelo a la unidad ajena');
  await debeFallar(mover(otro, CEDIS.id, chico.id, 'entrada', 5), null, 'no puede registrar_movimiento con sucursal y producto ajenos');
  await debeFallar(mover(otro, CEDISo.id, chico.id, 'entrada', 5), null, 'no puede registrar_movimiento con producto ajeno en su sucursal');
  await debeFallar(mover(otro, CEDIS.id, prodO.id, 'entrada', 5), null, 'no puede registrar_movimiento en sucursal ajena');
  await debeFallar(rpc(otro, 'fijar_minimo', { p_sucursal: CEDIS.id, p_producto: chico.id, p_minimo: 50 }), null, 'no puede fijar_minimo con ids ajenos');
  await debeFallar(rpc(otro, 'recibir_traspaso', { p_traspaso: tr024.id }), null, 'no puede recibir_traspaso ajeno');
  const mG = await falla(rpc(otro, 'guardar_producto', productoBase('PRB-ROBADO', { p_id: chico.id, p_descripcion: 'Robado' })));
  const chicoDespues = (await inventario(u)).productos.find((p) => p.id === chico.id);
  ok(chicoDespues?.descripcion !== 'Robado' && chicoDespues?.sku === 'PRB-CHICO', `guardar_producto con id ajeno no modifica el producto ajeno${mG ? ` (rechazado: ${mG})` : ''}`);
  const pO = await plan(otro, 'V-01');
  ok(pO.unidad.id === V01o.id && pO.unidad.id !== V01.id, 'plan_carga(V-01) resuelve la unidad del espacio propio');
  ok((await foto(u, 'V-01')) === antesU, 'el espacio del primero quedó intacto');
  ok((await foto(otro, 'V-01')) === antesO, 'los intentos fallidos no dejaron cambios en el espacio del otro');
});

// =====================================================================
await seccion('anon sin acceso a tablas ni RPC nuevas; catálogo de permisos', async () => {
  for (const t of tablasNuevas.map((x) => x.relname)) {
    await debeFallar(conRol(null, `select 1 from public."${t}" limit 1`), /permission denied/, `anon sin acceso directo a ${t}`);
  }
  for (const [fn, args] of [['inventario', {}], ['modelos_vehiculo', {}], ['patio_flota', {}], ['plan_carga', { p_codigo: 'T-08' }]]) {
    await debeFallar(rpc(null, fn, args), /permission denied/, `anon no ejecuta ${fn}()`);
  }
  await debeFallar(agregar(null, V01.id, chico.id, 1), /permission denied/, 'anon no ejecuta agregar_carga()');
  const anonFns = (await db.query(`
    select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'privado') and has_function_privilege('anon', p.oid, 'EXECUTE')`)).rows.map((r) => r.proname);
  const anonNuevas = funcsNuevas.filter((f) => anonFns.includes(f.split('.')[1]));
  ok(anonNuevas.length === 0, 'anon no ejecuta ninguna función nueva', anonNuevas.join(', '));
  // Solo objetos que agrega esta migración (otras migraciones paralelas tienen sus propias pruebas).
  const nuevasT = tablasNuevas.map((x) => x.relname);
  const sinRls = (await db.query(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`))
    .rows.map((r) => r.relname).filter((t) => nuevasT.includes(t) || ['cargas', 'unidades'].includes(t));
  ok(sinRls.length === 0, 'RLS activo en las tablas nuevas (y en cargas/unidades)', `sin RLS: ${sinRls.join(', ')}`);
  const escritura = (await db.query(`
    select c.relname, c.relname || ':' || r.rol || ':' || p.priv as x
      from pg_class c
      cross join (values ('anon'), ('authenticated')) r(rol)
      cross join (values ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) p(priv)
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm') and has_table_privilege(r.rol, c.oid, p.priv)`)).rows
    .filter((r) => nuevasT.includes(r.relname) || ['cargas', 'unidades'].includes(r.relname)).map((r) => r.x);
  ok(escritura.length === 0, 'anon/authenticated sin INSERT/UPDATE/DELETE/TRUNCATE en tablas nuevas, cargas y unidades', escritura.join(', '));
  const anonSel = (await db.query(`
    select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'v', 'm')
       and has_table_privilege('anon', oid, 'SELECT') order by 1`)).rows.map((r) => r.relname).filter((t) => nuevasT.includes(t));
  ok(anonSel.length === 0, 'anon sin SELECT en ninguna tabla/vista nueva', anonSel.join(', '));
  const defSinPath = (await db.query(`
    select n.nspname || '.' || p.proname as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'privado') and p.prosecdef
       and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`)).rows
    .map((r) => r.f).filter((f) => funcsNuevas.includes(f) || Object.keys(CONTRATO_RPC).includes(f.split('.')[1]));
  ok(defSinPath.length === 0, 'funciones security definer nuevas con search_path fijo', defSinPath.join(', '));
  const privAuth = (await db.query(`
    select 'privado.' || proname as f from pg_proc where pronamespace = 'privado'::regnamespace
       and has_function_privilege('authenticated', oid, 'EXECUTE') order by 1`)).rows.map((r) => r.f).filter((f) => funcsNuevas.includes(f));
  ok(privAuth.length === 0, 'authenticated no ejecuta funciones privadas nuevas', privAuth.join(', '));
  const sinServiceRole = !/service_role/i.test(leerMig(MIG_NUEVA).replace(/--[^\n]*/g, ''));
  ok(sinServiceRole, 'la migración nueva no usa service_role');
});

// =====================================================================
await seccion('Recepción de TR-024 en Sucursal Naucalpan (idempotente) y reporte', async () => {
  const lineas = pT08_0.lineas.map((l) => ({ producto_id: l.producto_id, sku: l.sku, cantidad: num(l.cantidad) }));
  const iA = await inventario(u);
  await rpc(u, 'cambiar_rol', { p_rol: 'chofer', p_chofer: carlos.id });
  const c = await rpc(u, 'confirmar_entrega', { p_traspaso: tr024.id, p_nota: 'Recibió Juan (demo)' });
  await rpc(u, 'cambiar_rol', { p_rol: 'operador' });
  ok(c.estado === 'entregado', 'Carlos confirma la entrega de TR-024');
  const iB = await inventario(u);
  const pend = porFolio(iB.recepciones_pendientes, 'TR-024');
  forma(pend, 'RecepcionPendiente', 'recepción pendiente TR-024');
  ok(
    pend && pend.traspaso_id === tr024.id && pend.destino_id === NAU.id && pend.destino === 'Sucursal Naucalpan' && num(pend.cajas) === 24 &&
      !!pend.hora_entrega,
    'TR-024 aparece en recepciones_pendientes: destino Naucalpan, 24 cajas, con hora de entrega',
    JSON.stringify(pend),
  );
  ok(
    lineas.every((l) => existenciaDe(iB, NAU.id, l.producto_id) === existenciaDe(iA, NAU.id, l.producto_id)) && movsNuevos(iA, iB).length === 0,
    'confirmar la entrega no mueve inventario (la recepción es aparte)',
  );
  const iC = await rpc(u, 'recibir_traspaso', { p_traspaso: tr024.id });
  forma(iC, 'Inventario', 'recibir_traspaso devuelve Inventario');
  const sumas = lineas.map((l) => `${l.sku}: ${existenciaDe(iB, NAU.id, l.producto_id)} → ${existenciaDe(iC, NAU.id, l.producto_id)}`);
  ok(
    lineas.every((l) => existenciaDe(iC, NAU.id, l.producto_id) === existenciaDe(iB, NAU.id, l.producto_id) + l.cantidad),
    `recibir_traspaso suma al destino Sucursal Naucalpan (${sumas.join(', ')})`,
  );
  ok(
    lineas.every((l) => existenciaDe(iC, CEDIS.id, l.producto_id) === existenciaDe(iB, CEDIS.id, l.producto_id)),
    'la recepción no toca el CEDIS (la salida ya se registró al cargar)',
  );
  const m = movsNuevos(iB, iC);
  ok(
    m.length === lineas.length && m.every((x) => x.tipo === 'recepcion' && x.folio === 'TR-024' && x.sucursal_id === NAU.id && x.sucursal === 'Sucursal Naucalpan' && num(x.cantidad) > 0) &&
      m.reduce((s, x) => s + num(x.cantidad), 0) === 24,
    `${m.length} movimientos "recepcion" con folio TR-024 que suman 24 cajas`,
    m.map(descMov).join(' | '),
  );
  ok(m.every((x) => num(x.existencia_resultante) === existenciaDe(iC, x.sucursal_id, x.producto_id)), 'existencia_resultante de cada recepción = existencia nueva');
  ok(!porFolio(iC.recepciones_pendientes, 'TR-024'), 'TR-024 sale de recepciones pendientes');
  const m2 = await falla(rpc(u, 'recibir_traspaso', { p_traspaso: tr024.id }));
  const iD = await inventario(u);
  ok(m2 === null, 'recibir_traspaso por segunda vez no falla (idempotente)', `mensaje: ${m2}`);
  ok(
    movsNuevos(iC, iD).length === 0 && lineas.every((l) => existenciaDe(iD, NAU.id, l.producto_id) === existenciaDe(iC, NAU.id, l.producto_id)),
    'la segunda recepción no duplica existencias ni movimientos',
  );
  const tr025 = porFolio(tab.traspasos, 'TR-025');
  await debeFallar(rpc(u, 'recibir_traspaso', { p_traspaso: tr025.id }), /entregad|no se ha entregado|pendiente|estado/i, 'no se recibe un traspaso que no está entregado (TR-025)');
  await debeFallar(rpc(u, 'recibir_traspaso', { p_traspaso: randomUUID() }), /no encontrad|no existe/i, 'recibir_traspaso con id inexistente se rechaza');
  const desc = cuadreRegistro(iD);
  ok(desc.length === 0, 'el registro sigue cuadrando tras la recepción', desc.slice(0, 6).join('; '));
  const rep = await rpc(u, 'reporte', { p_desde: hoy, p_hasta: hoy });
  ok(
    rep.kpis.entregados === 1 && Number(rep.kpis.pct_completado) === 50 && Number(rep.kpis.pct_puntual) === 100,
    `el reporte sigue dando 50 % completado y 100 % puntual (${JSON.stringify(rep.kpis)})`,
  );
});

// =====================================================================
await seccion('reiniciar_demo vuelve a sembrar el inventario', async () => {
  const otroAntes = {};
  for (const t of tablasNuevasR) {
    if ((await columnas(t)).includes('espacio_id')) otroAntes[t] = await contar(`select count(*) from public."${t}" where espacio_id = $1`, [espOtro]);
  }
  await rpc(u, 'reiniciar_demo');
  const invR = await inventario(u);
  const r = resumenInventario(invR);
  ok(mismo(r.skus, resumen0.skus), 'mismos productos que la siembra (sin los SKU de prueba)', `ahora: ${r.skus.join(', ')}`);
  ok(mismo(r.existencias, resumen0.existencias), 'existencias y mínimos iguales a la siembra', JSON.stringify(r.existencias.filter((x) => !resumen0.existencias.includes(x))));
  ok(r.movimientos === resumen0.movimientos, `registro vuelve al de la siembra (${r.movimientos} vs ${resumen0.movimientos} movimientos)`);
  ok(mismo(r.pendientes, resumen0.pendientes), 'recepciones pendientes como al inicio');
  const desc = cuadreRegistro(invR);
  ok(desc.length === 0, 'el registro sembrado cuadra', desc.slice(0, 6).join('; '));
  const pT = await plan(u, 'T-08');
  ok(num(pT.totales.cajas) === 24 && cerca(num(pT.totales.peso_kg), 1480) && pT.traspaso?.estado === 'en_transito', 'T-08 vuelve a 24 cajas / 1480 kg en tránsito');
  const patioR = await rpc(u, 'patio_flota');
  ok(
    mismo(patioR.map((x) => [x.codigo, x.modelo_id, num(x.capacidad_kg), num(x.cajas), num(x.carga_kg)]).sort(), patio0.map((x) => [x.codigo, x.modelo_id, num(x.capacidad_kg), num(x.cajas), num(x.carga_kg)]).sort()),
    'patio de la flota igual al inicial (modelos, capacidades y carga)',
  );
  const otroDespues = {};
  for (const t of Object.keys(otroAntes)) otroDespues[t] = await contar(`select count(*) from public."${t}" where espacio_id = $1`, [espOtro]);
  ok(mismo(otroAntes, otroDespues), 'reiniciar_demo no toca el inventario de otro visitante');
});

// =====================================================================
await seccion('asegurar_inventario siembra un espacio creado antes de la migración (sin productos)', async () => {
  const db2 = new PGlite();
  const c2 = cliente(db2);
  await db2.exec(stub);
  for (const f of migPrevias) await db2.exec(leerMig(f));
  const v = await c2.nuevoUsuario();
  const sv = await c2.rpc(v, 'iniciar_demo');
  const espV = sv.espacio_id;
  for (const f of migNuevas) await db2.exec(leerMig(f));
  ok(true, 'la migración nueva se aplica sobre una base con un espacio ya existente');
  const fn = (await db2.query(`
    select n.nspname as esquema, p.pronargs as nargs from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where p.proname = 'asegurar_inventario' and n.nspname in ('public', 'privado')`)).rows;
  if (!ok(fn.length > 0, `existe asegurar_inventario (${fn.map((x) => `${x.esquema}/${x.nargs} args`).join(', ')})`)) return;
  const tProd = tablaProd ?? 'productos';
  const nProd = () => c2.contar(`select count(*) from public."${tProd}" where espacio_id = $1`, [espV]);
  const n0 = await nProd();
  if (n0 > 0) {
    // La migración ya sembró el espacio existente: lo vaciamos para probar la siembra desde cero.
    const vaciar = await falla(db2.transaction(async (tx) => {
      if (tablaMov) await tx.query(`delete from public."${tablaMov}" where espacio_id = $1`, [espV]);
      if (tablaExist) {
        const cols = (await tx.query(`select column_name from information_schema.columns where table_schema = 'public' and table_name = $1`, [tablaExist])).rows.map((x) => x.column_name);
        if (cols.includes('espacio_id')) await tx.query(`delete from public."${tablaExist}" where espacio_id = $1`, [espV]);
        else await tx.query(`delete from public."${tablaExist}" where producto_id in (select id from public."${tProd}" where espacio_id = $1)`, [espV]);
      }
      const colsCarga = (await tx.query(`select column_name from information_schema.columns where table_schema = 'public' and table_name = 'cargas'`)).rows.map((x) => x.column_name);
      if (colsCarga.includes('producto_id')) await tx.query(`update public.cargas set producto_id = null where espacio_id = $1`, [espV]);
      await tx.query(`delete from public."${tProd}" where espacio_id = $1`, [espV]);
    }));
    ok(vaciar === null, `(preparación) la migración ya había sembrado ${n0} productos; se vacía el espacio para probar desde cero`, vaciar);
  } else ok(true, 'el espacio existente quedó sin productos tras la migración (caso a sembrar)');
  ok((await nProd()) === 0, 'antes de asegurar_inventario: 0 productos en el espacio');
  const llamar = async () => {
    const f = fn.find((x) => x.esquema === 'public') ?? fn[0];
    if (f.esquema === 'public' && Number(f.nargs) === 0) return c2.rpc(v, 'asegurar_inventario');
    if (f.esquema === 'public') return c2.conRol(v, 'select public.asegurar_inventario(public.mi_espacio()) as r');
    return db2.query(Number(f.nargs) === 0 ? 'select privado.asegurar_inventario()' : 'select privado.asegurar_inventario($1)', Number(f.nargs) === 0 ? [] : [espV]);
  };
  await llamar();
  const n1 = await nProd();
  ok(n1 > 0, `asegurar_inventario siembra el espacio (${n1} productos)`);
  const invV = await c2.rpc(v, 'inventario');
  ok(invV.productos.length === n1 && invV.existencias.some((e) => num(e.existencia) > 0), `inventario() del espacio sembrado: ${invV.productos.length} productos con existencias`);
  ok(invV.productos.every((p) => p.espacio_id === espV), 'los productos sembrados son del espacio correcto');
  await llamar();
  ok((await nProd()) === n1, 'asegurar_inventario es idempotente (no duplica productos)');
  const pT = await c2.rpc(v, 'plan_carga', { p_codigo: 'T-08' });
  ok(
    num(pT.totales.cajas) === 24 && cerca(num(pT.totales.peso_kg), 1480) && pT.unidad.modelo_id === 'camion-2t',
    `espacio previo: plan_carga(T-08) = ${pT.totales.cajas} cajas, ${pT.totales.peso_kg} kg, modelo ${pT.unidad.modelo_id}`,
  );
  const desc = cuadreRegistro(invV);
  ok(desc.length === 0, 'el registro del espacio sembrado cuadra', desc.slice(0, 6).join('; '));
  await db2.close();
});

terminar();
