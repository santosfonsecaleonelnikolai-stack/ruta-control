// Pruebas de la migración con PGlite (Postgres real en WASM): permisos, RLS, RPC, llegada estimada
// (semáforos y zonas escolares) y casos de aceptación.
// Uso: npm run test:db   (o: node scripts/test-db.mjs)
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const raiz = new URL('../', import.meta.url);
const db = new PGlite();
await db.exec(readFileSync(new URL('supabase/local/auth_stub.sql', raiz), 'utf8'));
const dirMig = new URL('supabase/migrations/', raiz);
for (const f of readdirSync(dirMig).filter((f) => f.endsWith('.sql')).sort()) {
  await db.exec(readFileSync(new URL(f, dirMig), 'utf8'));
}

// ---------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------
let total = 0;
let fallos = 0;
const ok = (cond, msg) => {
  total++;
  console.log(`${cond ? 'OK  ' : 'FALLA'} ${msg}`);
  if (!cond) fallos++;
};
const seccion = (t) => console.log(`\n== ${t} ==`);

async function nuevoUsuario() {
  const id = randomUUID();
  await db.query('insert into auth.users (id) values ($1)', [id]);
  return id;
}
/** SQL arbitrario como `authenticated` (uid) o `anon` (null), con el JWT simulado de Supabase. */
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
async function falla(p) {
  try {
    await p;
    return null;
  } catch (e) {
    return e.message;
  }
}
/** La promesa debe fallar y (si se da) el mensaje debe coincidir con `re`. */
async function debeFallar(p, re, msg) {
  const m = await falla(p);
  const bien = m !== null && (!re || re.test(m));
  ok(bien, bien ? msg : `${msg} → ${m === null ? 'no falló' : `mensaje: ${m}`}`);
}
/** Conteo como superusuario (sin RLS) para verificar el estado real de la base. */
const contar = async (sql, params = []) => (await db.query(`select (${sql})::int as n`, params)).rows[0].n;
const fechaMX = (dias = 0) =>
  new Date(Date.now() + dias * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
const mismo = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const hoy = fechaMX(0);
const semana = fechaMX(-7);
const manana = fechaMX(1);
const reporte = (uid, desde, hasta, extra = {}) => rpc(uid, 'reporte', { p_desde: desde, p_hasta: hasta, ...extra });
const porFolio = (lista, folio) => lista.find((t) => t.folio === folio);
const porNombre = (lista, nombre) => lista.find((x) => x.nombre === nombre);

// Salidas fijas para la simulación (2026-12-14 es lunes; 2026-12-13, domingo). CDMX = UTC-6 sin horario de verano.
const LUN_0745 = '2026-12-14T07:45:00-06:00';
const LUN_1030 = '2026-12-14T10:30:00-06:00';
const DOM_0745 = '2026-12-13T07:45:00-06:00';

try {
  // -------------------------------------------------------------------
  seccion('Caso de aceptación: estado inicial');
  const u = await nuevoUsuario();
  const s0 = await rpc(u, 'iniciar_demo');
  const esp = s0.espacio_id;
  ok(s0.iniciada && s0.rol === 'operador' && esp, 'iniciar_demo crea espacio con rol operador');
  const s0b = await rpc(u, 'iniciar_demo');
  ok(
    s0b.espacio_id === esp && (await contar('select count(*) from public.sucursales where espacio_id = $1', [esp])) === 5,
    'iniciar_demo es idempotente (mismo espacio, sin duplicar datos)',
  );
  const tab = await rpc(u, 'tablero_traspasos');
  ok(tab.traspasos.length === 5 && tab.sucursales.length === 5, `tablero: ${tab.traspasos.length} traspasos, ${tab.sucursales.length} sucursales`);
  const [tr021, tr023, tr024, tr025] = ['TR-021', 'TR-023', 'TR-024', 'TR-025'].map((f) => porFolio(tab.traspasos, f));
  ok(
    tr024.estado === 'en_transito' && tr024.origen === 'CEDIS Tlalnepantla' && tr024.destino === 'Sucursal Naucalpan' &&
      tr024.unidad === 'T-08' && tr024.chofer === 'Carlos Méndez' && tr024.cantidad === 24 && Date.parse(tr024.compromiso) > Date.now(),
    'TR-024: CEDIS Tlalnepantla → Naucalpan, T-08, Carlos Méndez, 24 cajas, en tránsito, compromiso futuro',
  );
  ok(
    tr025.estado === 'programado' && tr025.destino === 'Sucursal Azcapotzalco' && tr025.unidad === 'V-02' &&
      tr025.chofer === 'Luis Ortega' && tr025.cantidad === 12,
    'TR-025: → Azcapotzalco, V-02, Luis Ortega, 12 cajas, programado',
  );
  ok(
    tr024.estimacion?.n_semaforos > 0,
    `TR-024 con estimación: ${tr024.estimacion?.n_semaforos} semáforos, ${tr024.estimacion?.n_escuelas} escuelas, ${tr024.estimacion?.min_total} min`,
  );
  const sucCedis = porNombre(tab.sucursales, 'CEDIS Tlalnepantla');
  const sucNau = porNombre(tab.sucursales, 'Sucursal Naucalpan');
  const sucAzc = porNombre(tab.sucursales, 'Sucursal Azcapotzalco');
  const sucSat = porNombre(tab.sucursales, 'Sucursal Satélite');
  const uniT08 = tab.unidades.find((x) => x.codigo === 'T-08');
  const uniV01 = tab.unidades.find((x) => x.codigo === 'V-01');
  const uniV02 = tab.unidades.find((x) => x.codigo === 'V-02');
  const capU = await rpc(u, 'capa_vial');
  const rT08 = capU.rutas.find((r) => r.unidad === 'T-08');
  const semU = capU.semaforos[0];
  const escU = capU.escuelas[0];

  const repAntes = await reporte(u, hoy, hoy);
  ok(
    repAntes.kpis.programados === 2 && repAntes.kpis.entregados === 0 && repAntes.kpis.pendientes === 2,
    `antes: ${JSON.stringify(repAntes.kpis)}`,
  );

  const carlos = porNombre(s0.choferes, 'Carlos Méndez');
  const luis = porNombre(s0.choferes, 'Luis Ortega');
  const ana = porNombre(s0.choferes, 'Ana Ruiz');
  const jorge = porNombre(s0.choferes, 'Jorge Salinas');
  await debeFallar(rpc(u, 'confirmar_entrega', { p_traspaso: tr024.id }), /chofer asignado/, 'operador no puede confirmar entrega');

  // -------------------------------------------------------------------
  seccion('Chofer Luis: permisos por RPC');
  await rpc(u, 'cambiar_rol', { p_rol: 'chofer', p_chofer: luis.id });
  await debeFallar(rpc(u, 'confirmar_entrega', { p_traspaso: tr024.id }), /no está asignado/, 'chofer distinto no puede confirmar TR-024');
  const misLuis = await rpc(u, 'mis_entregas');
  ok(misLuis.entregas.every((e) => e.chofer_id === luis.id), `RLS: Luis solo ve sus ${misLuis.entregas.length} asignaciones`);
  await debeFallar(reporte(u, hoy, hoy), /operador/, 'chofer no accede al reporte');
  await debeFallar(rpc(u, 'crear_sucursal', { p_nombre: 'X', p_lat: 19.5, p_lng: -99.2 }), /operador/, 'chofer no puede crear sucursal');
  await debeFallar(rpc(u, 'confirmar_entrega', { p_traspaso: tr025.id }), /no está en tránsito/, 'Luis no confirma TR-025 mientras sigue programado');
  await debeFallar(rpc(u, 'despachar_traspaso', { p_traspaso: tr025.id }), /operador/, 'chofer no puede despachar');
  await debeFallar(rpc(u, 'mover_nodo', { p_id: sucNau.id, p_x: 1, p_y: 1 }), /operador/, 'chofer no puede mover nodos');
  await debeFallar(
    rpc(u, 'guardar_semaforo', { p_cruce: 'X', p_lat: 19.5, p_lng: -99.2, p_ciclo_seg: 90, p_rojo_seg: 30 }),
    /operador/,
    'chofer no edita semáforos',
  );
  await debeFallar(rpc(u, 'guardar_escuela', { p_nombre: 'X', p_lat: 19.5, p_lng: -99.2 }), /operador/, 'chofer no edita escuelas');
  await debeFallar(
    rpc(u, 'crear_traspaso', { p_origen: sucCedis.id, p_destino: sucNau.id, p_mercancia: 'X', p_cantidad: 1 }),
    /operador/,
    'chofer no crea traspasos',
  );

  // -------------------------------------------------------------------
  seccion('RLS: el chofer solo lee sus asignaciones (SELECT directo)');
  const trLuis = await conRol(u, 'select id, folio, chofer_id from public.traspasos');
  ok(
    trLuis.length === 1 && trLuis[0].folio === 'TR-025' && trLuis[0].chofer_id === luis.id,
    `tabla traspasos: Luis solo ve ${trLuis.map((t) => t.folio).join(', ')}`,
  );
  ok((await conRol(u, 'select 1 from public.traspasos where id = $1', [tr024.id])).length === 0, 'tabla traspasos: TR-024 ajeno invisible aunque se pida por id');
  const vLuis = await conRol(u, 'select folio from public.v_traspasos');
  ok(vLuis.length === 1 && vLuis[0].folio === 'TR-025', 'v_traspasos (security_invoker): Luis solo ve TR-025');
  ok((await conRol(u, 'select 1 from public.v_traspasos where id = $1', [tr024.id])).length === 0, 'v_traspasos: TR-024 ajeno invisible');
  ok((await conRol(u, 'select 1 from public.entregas')).length === 0, 'entregas: Luis no ve confirmaciones de otros choferes');
  const cargasLuis = await conRol(u, 'select traspaso_id from public.cargas');
  ok(cargasLuis.length === 2 && cargasLuis.every((c) => c.traspaso_id === tr025.id), 'cargas: solo las de TR-025');
  ok(
    (await conRol(u, 'select 1 from public.estimaciones where traspaso_id is not null and traspaso_id <> $1', [tr025.id])).length === 0,
    'estimaciones: ninguna de traspasos ajenos',
  );
  ok(
    (await conRol(u, 'select id from public.perfiles')).length === 1 && (await conRol(u, 'select id from public.espacios')).length === 1,
    'perfiles y espacios: solo el propio',
  );
  const tabLuis = await rpc(u, 'tablero_traspasos');
  ok(
    tabLuis.traspasos.length === 1 && tabLuis.traspasos[0].folio === 'TR-025' && tabLuis.sucursales.length === 5,
    'tablero_traspasos como chofer: 1 traspaso y catálogos completos',
  );
  const detT08Luis = await rpc(u, 'detalle_unidad', { p_codigo: 'T-08' });
  ok(detT08Luis.traspasos.length === 0 && detT08Luis.carga.length === 0, 'detalle_unidad T-08 como Luis: sin traspasos ni carga ajenos');
  const flotaLuis = await rpc(u, 'flota');
  ok(flotaLuis.unidades.find((x) => x.codigo === 'T-08').traspaso_activo === null, 'flota como Luis: traspaso activo de T-08 oculto');

  // -------------------------------------------------------------------
  seccion('Chofer Carlos confirma TR-024 (idempotente, hora del servidor)');
  await rpc(u, 'cambiar_rol', { p_rol: 'chofer', p_chofer: carlos.id });
  const m24Antes = porFolio((await rpc(u, 'mis_entregas')).entregas, 'TR-024');
  ok(
    m24Antes?.estimacion?.n_semaforos === tr024.estimacion.n_semaforos &&
      m24Antes.estimacion.min_total === tr024.estimacion.min_total &&
      Array.isArray(m24Antes.estimacion.escuelas),
    'mis_entregas de Carlos trae el desglose de TR-024 (semáforos y escuelas) sin otra consulta',
  );
  const tA = Date.now();
  const c1 = await rpc(u, 'confirmar_entrega', { p_traspaso: tr024.id, p_nota: 'Recibió Juan' });
  const c2 = await rpc(u, 'confirmar_entrega', { p_traspaso: tr024.id });
  const tB = Date.now();
  ok(!c1.ya_existia && c2.ya_existia && c1.entrega.id === c2.entrega.id, 'confirmación idempotente (2.º intento devuelve la misma)');
  ok(c1.estado === 'entregado' && c1.entrega.chofer_id === carlos.id && c1.entrega.nota === 'Recibió Juan', 'la entrega guarda chofer y nota');
  ok(
    (await contar('select count(*) from public.entregas where traspaso_id = $1', [tr024.id])) === 1,
    'un solo registro de entrega',
  );
  const misCarlos = await rpc(u, 'mis_entregas');
  const m24 = porFolio(misCarlos.entregas, 'TR-024');
  ok(
    misCarlos.chofer.id === carlos.id && m24?.estado === 'entregado' && m24.hora_entrega && m24.nota_entrega === 'Recibió Juan',
    'mis_entregas de Carlos refleja TR-024 entregado con hora y nota',
  );

  await rpc(u, 'cambiar_rol', { p_rol: 'operador' });
  let rep = await reporte(u, hoy, hoy);
  ok(
    rep.kpis.entregados === 1 && rep.kpis.pendientes === 1 && Number(rep.kpis.pct_completado) === 50 && Number(rep.kpis.pct_puntual) === 100,
    `después: ${JSON.stringify(rep.kpis)}`,
  );
  const fila = porFolio(rep.filas, 'TR-024');
  const hEnt = Date.parse(fila.hora_entrega);
  ok(
    fila.hora_entrega && fila.puntualidad === 'a_tiempo' && hEnt >= tA - 2000 && hEnt <= tB + 2000,
    `fila TR-024 con hora del servidor ${fila.hora_entrega}`,
  );
  const det08 = await rpc(u, 'detalle_unidad', { p_codigo: 'T-08' });
  ok(
    det08.ruta.estado === 'completada' && det08.ruta.paradas_completadas === det08.ruta.paradas_total && det08.unidad.estado === 'disponible',
    'tras entregar TR-024: ruta de T-08 completada y camión disponible',
  );

  rep = await reporte(u, semana, hoy);
  ok(rep.kpis.vencidas >= 1 && rep.kpis.demoradas >= 1, `7 días: vencidas ${rep.kpis.vencidas}, demoradas ${rep.kpis.demoradas}`);

  // -------------------------------------------------------------------
  seccion('Aislamiento entre espacios');
  const otro = await nuevoUsuario();
  const so = await rpc(otro, 'iniciar_demo');
  const espOtro = so.espacio_id;
  ok(espOtro && espOtro !== esp, 'cada visitante recibe su propio espacio');
  const tabOtro = await rpc(otro, 'tablero_traspasos');
  ok(!tabOtro.traspasos.some((t) => t.id === tr024.id), 'otro visitante no ve el espacio ajeno');
  await debeFallar(rpc(otro, 'despachar_traspaso', { p_traspaso: tr025.id }), /no encontrado/, 'otro visitante no puede despachar traspaso ajeno');
  for (const t of ['traspasos', 'v_traspasos', 'entregas', 'sucursales', 'semaforos', 'escuelas', 'estimaciones']) {
    const n = (await conRol(otro, `select count(*)::int as n from public.${t} where espacio_id = $1`, [esp]))[0].n;
    ok(n === 0, `SELECT directo a ${t} del espacio ajeno: ${n} filas`);
  }
  await debeFallar(rpc(otro, 'cambiar_rol', { p_rol: 'chofer', p_chofer: carlos.id }), /no existe/, 'no puede hacerse pasar por un chofer de otro espacio');
  await debeFallar(
    rpc(otro, 'simular_estimacion', { p_ruta: rT08.id, p_salida: LUN_0745 }),
    /Ruta no encontrada/,
    'simular_estimacion sobre ruta de otro espacio rechazado',
  );
  await debeFallar(rpc(otro, 'mover_nodo', { p_id: sucNau.id, p_x: 0, p_y: 0 }), /no encontrada/, 'no mueve nodos ajenos');
  await debeFallar(
    rpc(otro, 'actualizar_sucursal', { p_id: sucNau.id, p_nombre: 'Robada', p_lat: 19.4, p_lng: -99.2 }),
    /no encontrada/,
    'no edita sucursales ajenas',
  );
  await debeFallar(
    rpc(otro, 'crear_traspaso', { p_origen: sucCedis.id, p_destino: sucNau.id, p_mercancia: 'X', p_cantidad: 1 }),
    /no válidos/,
    'no crea traspasos con sucursales ajenas',
  );
  await debeFallar(
    rpc(otro, 'guardar_semaforo', { p_id: semU.id, p_cruce: 'X', p_lat: 19.5, p_lng: -99.2, p_ciclo_seg: 90, p_rojo_seg: 30 }),
    /no encontrado/,
    'no edita semáforos ajenos',
  );
  await debeFallar(
    rpc(otro, 'guardar_escuela', { p_id: escU.id, p_nombre: 'X', p_lat: 19.5, p_lng: -99.2 }),
    /no encontrada/,
    'no edita escuelas ajenas',
  );
  await rpc(otro, 'eliminar_semaforo', { p_id: semU.id });
  await rpc(otro, 'eliminar_escuela', { p_id: escU.id });
  ok(
    (await contar('select count(*) from public.semaforos where id = $1', [semU.id])) === 1 &&
      (await contar('select count(*) from public.escuelas where id = $1', [escU.id])) === 1,
    'eliminar_semaforo / eliminar_escuela con ids ajenos no borran nada',
  );
  const detOtro = await rpc(otro, 'detalle_unidad', { p_codigo: 'T-08' });
  ok(detOtro.unidad.id !== uniT08.id && detOtro.unidad.espacio_id === espOtro, 'detalle_unidad resuelve el código dentro del espacio propio');
  await rpc(otro, 'cambiar_rol', { p_rol: 'chofer', p_chofer: porNombre(so.choferes, 'Luis Ortega').id });
  await debeFallar(rpc(otro, 'confirmar_entrega', { p_traspaso: tr025.id }), /no encontrado/, 'chofer de otro espacio no confirma folios ajenos');
  await rpc(otro, 'cambiar_rol', { p_rol: 'operador' });

  // -------------------------------------------------------------------
  seccion('Flujo completo TR-025: operador despacha → Luis confirma → reporte');
  const d1 = await rpc(u, 'despachar_traspaso', { p_traspaso: tr025.id });
  ok(
    d1.estado === 'en_transito' && d1.salida_en && d1.eta_estimada && Date.parse(d1.eta_estimada) > Date.parse(d1.salida_en) &&
      d1.estimacion?.min_total > 0,
    `despacho: en tránsito, llegada estimada ${d1.estimacion?.min_total} min (${d1.estimacion?.n_semaforos} semáforos, ${d1.estimacion?.n_escuelas} escuelas)`,
  );
  await debeFallar(rpc(u, 'despachar_traspaso', { p_traspaso: tr025.id }), /ya no está programado/, 'doble despacho rechazado');
  await debeFallar(rpc(u, 'despachar_traspaso', { p_traspaso: tr021.id }), /ya no está programado/, 'no se despacha un folio ya entregado');
  rep = await reporte(u, hoy, hoy, { p_destino: sucAzc.id });
  ok(
    rep.kpis.programados === 1 && rep.kpis.entregados === 0 && Number(rep.kpis.pct_completado) === 0 &&
      rep.kpis.pct_puntual === null && rep.kpis.con_compromiso === 0 && rep.filas[0]?.estado === 'en_transito',
    'pct_puntual null sin confirmaciones con compromiso (TR-025 en tránsito)',
  );
  await rpc(u, 'cambiar_rol', { p_rol: 'chofer', p_chofer: luis.id });
  const tC = Date.now();
  const cL = await rpc(u, 'confirmar_entrega', { p_traspaso: tr025.id, p_nota: '  Recibió Marta  ' });
  const tD = Date.now();
  const hL = Date.parse(cL.entrega.hora_entrega);
  ok(
    !cL.ya_existia && cL.folio === 'TR-025' && cL.estado === 'entregado' && cL.entrega.chofer_id === luis.id &&
      cL.entrega.nota === 'Recibió Marta' && hL >= tC - 2000 && hL <= tD + 2000,
    'Luis confirma TR-025 (nota recortada, hora del servidor)',
  );
  ok((await rpc(u, 'confirmar_entrega', { p_traspaso: tr025.id })).ya_existia, 'repetir la confirmación de TR-025 no duplica');
  const m25 = porFolio((await rpc(u, 'mis_entregas')).entregas, 'TR-025');
  ok(m25?.estado === 'entregado' && m25.puntualidad === 'a_tiempo', 'mis_entregas de Luis: TR-025 entregado a tiempo');
  await rpc(u, 'cambiar_rol', { p_rol: 'operador' });
  rep = await reporte(u, hoy, hoy);
  ok(
    rep.kpis.programados === 2 && rep.kpis.entregados === 2 && rep.kpis.pendientes === 0 &&
      Number(rep.kpis.pct_completado) === 100 && Number(rep.kpis.pct_puntual) === 100 && rep.kpis.demoradas === 0,
    `reporte de hoy tras TR-025: ${JSON.stringify(rep.kpis)}`,
  );
  const flotaU = await rpc(u, 'flota');
  ok(flotaU.unidades.find((x) => x.codigo === 'V-02').estado === 'disponible', 'V-02 vuelve a disponible tras la entrega');
  ok((await contar('select count(*) from public.entregas where espacio_id = $1', [esp])) === 4, 'entregas del espacio: 2 de ejemplo + TR-024 + TR-025');

  // -------------------------------------------------------------------
  seccion('Reporte: filtros destino / unidad / chofer / estado');
  const base = await reporte(u, semana, hoy);
  ok(
    base.kpis.programados === 5 && base.kpis.entregados === 4 && base.kpis.pendientes === 1 && base.kpis.con_compromiso === 4 &&
      Number(base.kpis.pct_puntual) === 75 && Number(base.kpis.pct_completado) === 80 && base.kpis.demoradas === 1 && base.kpis.vencidas === 1,
    `7 días sin filtros: ${JSON.stringify(base.kpis)}`,
  );
  ok(base.filas.every((f) => f.espacio_id === esp) && base.filas.length === 5, 'las filas son solo del espacio propio');
  const rDest = await reporte(u, semana, hoy, { p_destino: sucNau.id });
  ok(
    rDest.kpis.programados === 2 && rDest.kpis.entregados === 1 && rDest.kpis.vencidas === 1 && Number(rDest.kpis.pct_puntual) === 100 &&
      mismo(rDest.filas.map((f) => f.folio), ['TR-024', 'TR-023']),
    `destino Naucalpan: ${rDest.filas.map((f) => f.folio).join(', ')}`,
  );
  const rUni = await reporte(u, semana, hoy, { p_unidad: uniV01.id });
  ok(
    rUni.kpis.programados === 2 && rUni.kpis.entregados === 1 && rUni.kpis.vencidas === 1 &&
      rUni.filas.every((f) => f.unidad === 'V-01'),
    `unidad V-01: ${rUni.filas.map((f) => f.folio).join(', ')}`,
  );
  const rCho = await reporte(u, semana, hoy, { p_chofer: jorge.id });
  ok(
    rCho.kpis.programados === 1 && rCho.kpis.demoradas === 1 && Number(rCho.kpis.pct_puntual) === 0 && rCho.filas[0]?.folio === 'TR-022',
    'chofer Jorge: TR-022 demorada, 0 % puntual',
  );
  const rAna = await reporte(u, semana, hoy, { p_chofer: ana.id, p_unidad: uniV01.id });
  ok(rAna.kpis.programados === 2 && rAna.filas.every((f) => f.chofer_id === ana.id), 'filtros combinados chofer + unidad');
  for (const [estado, n] of [['entregado', 4], ['programado', 1], ['en_transito', 0]]) {
    const r = await reporte(u, semana, hoy, { p_estado: estado });
    ok(
      mismo(r.kpis, base.kpis) && r.filas.length === n && r.filas.every((f) => f.estado === estado),
      `filtro estado=${estado}: KPI iguales, ${r.filas.length} filas`,
    );
  }
  const rDestEst = await reporte(u, semana, hoy, { p_destino: sucNau.id, p_estado: 'entregado' });
  ok(mismo(rDestEst.kpis, rDest.kpis) && mismo(rDestEst.filas.map((f) => f.folio), ['TR-024']), 'destino + estado: KPI del destino, filas filtradas');
  const rVacio = await reporte(u, manana, manana);
  ok(
    rVacio.kpis.programados === 0 && rVacio.kpis.pct_completado === null && rVacio.kpis.pct_puntual === null && rVacio.filas.length === 0,
    'periodo sin traspasos: % completado y % puntual en null',
  );
  const rSat = await reporte(u, hoy, hoy, { p_destino: sucSat.id });
  ok(rSat.kpis.programados === 0 && rSat.kpis.pct_puntual === null, 'destino sin traspasos hoy: pct_puntual null');

  // Entregas sin compromiso no entran al denominador de % puntual (en el espacio del otro visitante).
  await db.query(`update public.traspasos set compromiso = null where espacio_id = $1 and folio = 'TR-021'`, [espOtro]);
  const anaOtro = porNombre(so.choferes, 'Ana Ruiz');
  const rSin = await reporte(otro, semana, hoy, { p_chofer: anaOtro.id });
  const f21 = porFolio(rSin.filas, 'TR-021');
  ok(
    rSin.kpis.entregados === 1 && rSin.kpis.con_compromiso === 0 && rSin.kpis.pct_puntual === null && Number(rSin.kpis.pct_completado) === 50 &&
      f21?.puntualidad === 'sin_compromiso' && f21.desfase_min === null,
    'entrega sin compromiso: puntualidad sin_compromiso y pct_puntual null',
  );

  // -------------------------------------------------------------------
  seccion('Escrituras directas bloqueadas (todo pasa por RPC)');
  const antesW = [
    await contar('select count(*) from public.traspasos where espacio_id = $1', [esp]),
    await contar('select count(*) from public.entregas where espacio_id = $1', [esp]),
    await contar('select count(*) from public.semaforos where espacio_id = $1', [esp]),
  ];
  const intentos = [
    ['INSERT en traspasos', `insert into public.traspasos (espacio_id, folio, origen_id, destino_id, mercancia, cantidad, programado_para)
       values ($1, 'TR-999', $2, $3, 'X', 1, now())`, [esp, sucCedis.id, sucNau.id]],
    ['UPDATE en traspasos', `update public.traspasos set estado = 'programado' where espacio_id = $1`, [esp]],
    ['DELETE en traspasos', `delete from public.traspasos where espacio_id = $1`, [esp]],
    ['INSERT en entregas', `insert into public.entregas (espacio_id, traspaso_id, chofer_id, registrada_por) values ($1, $2, $3, $4)`,
      [esp, tr023.id, ana.id, u]],
    ['UPDATE en entregas', `update public.entregas set hora_entrega = now() - interval '1 day' where espacio_id = $1`, [esp]],
    ['DELETE en entregas', `delete from public.entregas where espacio_id = $1`, [esp]],
    ['TRUNCATE en entregas', 'truncate public.entregas'],
    ['INSERT en semaforos', `insert into public.semaforos (espacio_id, cruce, lat, lng) values ($1, 'X', 19.5, -99.2)`, [esp]],
    ['UPDATE en semaforos', `update public.semaforos set rojo_seg = 0 where espacio_id = $1`, [esp]],
    ['DELETE en semaforos', `delete from public.semaforos where espacio_id = $1`, [esp]],
    ['INSERT en escuelas', `insert into public.escuelas (espacio_id, nombre, lat, lng) values ($1, 'X', 19.5, -99.2)`, [esp]],
    ['UPDATE en parametros_eta', 'update public.parametros_eta set factor_rodeo = 5'],
    ['INSERT en estimaciones', `insert into public.estimaciones (espacio_id, salida, eta, distancia_km, min_base, n_semaforos,
       min_semaforos, n_escuelas, min_escuelas, min_total, detalle) values ($1, now(), now(), 0, 0, 0, 0, 0, 0, 0, '{}')`, [esp]],
    ['UPDATE en perfiles (saltar a otro espacio)', 'update public.perfiles set espacio_id = $1 where id = auth.uid()', [espOtro]],
    ['UPDATE sobre v_traspasos', `update public.v_traspasos set mercancia = 'X'`],
  ];
  for (const [n, sql, params] of intentos) {
    // La vista no es actualizable (joins): Postgres la rechaza aun antes de revisar privilegios.
    await debeFallar(conRol(u, sql, params ?? []), /permission denied|cannot update view/, `authenticated (operador) no puede ${n}`);
  }
  await rpc(u, 'cambiar_rol', { p_rol: 'chofer', p_chofer: luis.id });
  await debeFallar(
    conRol(u, 'update public.traspasos set chofer_id = $1 where id = $2', [luis.id, tr023.id]),
    /permission denied/,
    'chofer no puede reasignarse un traspaso con UPDATE directo',
  );
  await debeFallar(
    conRol(u, `update public.perfiles set rol = 'operador' where id = auth.uid()`),
    /permission denied/,
    'chofer no puede ascenderse a operador con UPDATE directo',
  );
  await rpc(u, 'cambiar_rol', { p_rol: 'operador' });
  await debeFallar(conRol(null, `insert into public.semaforos (espacio_id, cruce, lat, lng) values ($1, 'X', 19.5, -99.2)`, [esp]), /permission denied/, 'anon no puede INSERT en semaforos');
  await debeFallar(conRol(null, 'delete from public.entregas'), /permission denied/, 'anon no puede DELETE en entregas');
  const despuesW = [
    await contar('select count(*) from public.traspasos where espacio_id = $1', [esp]),
    await contar('select count(*) from public.entregas where espacio_id = $1', [esp]),
    await contar('select count(*) from public.semaforos where espacio_id = $1', [esp]),
  ];
  ok(mismo(antesW, despuesW), `datos intactos tras los intentos (traspasos/entregas/semáforos: ${despuesW.join('/')})`);

  // -------------------------------------------------------------------
  seccion('Capa vial: semáforos y escuelas en la llegada estimada');
  const cap = await rpc(u, 'capa_vial');
  ok(
    cap.semaforos.length === 18 && cap.escuelas.length === 6 && Number(cap.parametros?.velocidad_camion_kmh) === 24,
    `capa vial: ${cap.semaforos.length} semáforos, ${cap.escuelas.length} escuelas, camión a ${cap.parametros?.velocidad_camion_kmh} km/h`,
  );
  ok(rT08.estimaciones_guardadas >= 1 && rT08.estimacion?.min_total > 0, 'la estimación de cada ruta queda guardada en estimaciones');
  const sim = (salida, uid = u, ruta = rT08.id) => rpc(uid, 'simular_estimacion', { p_ruta: ruta, p_salida: salida });
  const nEst0 = await contar('select count(*) from public.estimaciones where espacio_id = $1', [esp]);
  const simL = await sim(LUN_0745);
  ok(
    simL.n_escuelas_en_horario >= 1 && simL.min_escuelas > 0,
    `simulación lunes 07:45: ${simL.min_total} min (escuelas +${simL.min_escuelas}, semáforos +${simL.min_semaforos})`,
  );
  const simD = await sim(DOM_0745);
  const simM = await sim(LUN_1030);
  ok((await contar('select count(*) from public.estimaciones where espacio_id = $1', [esp])) === nEst0, 'simular_estimacion no guarda nada');
  ok(
    simL.escuelas.filter((e) => e.en_horario).every(
      (e) => e.extra_seg > 0 && Date.parse(e.hora_paso) >= Date.parse(simL.salida) && Date.parse(e.hora_paso) <= Date.parse(simL.eta),
    ),
    'escuelas en horario suman segundos y su hora de paso cae dentro del viaje',
  );
  ok(
    simD.n_escuelas >= 1 && simD.n_escuelas_en_horario === 0 && simD.min_escuelas === 0 &&
      simD.escuelas.every((e) => !e.en_horario && e.extra_seg === 0),
    `domingo 07:45: ${simD.n_escuelas} escuela(s) en el trayecto, fuera de horario, +0 min`,
  );
  ok(
    simM.n_escuelas >= 1 && simM.n_escuelas_en_horario === 0 && simM.min_escuelas === 0,
    'lunes 10:30: escuelas fuera de horario, +0 min',
  );
  ok(
    simL.min_base === simD.min_base && simL.min_semaforos === simD.min_semaforos && simL.min_total > simD.min_total,
    `lunes 07:45 (${simL.min_total} min) > domingo 07:45 (${simD.min_total} min) con misma base y semáforos`,
  );
  ok(Math.abs(simL.min_total - simL.min_base - simL.min_semaforos - simL.min_escuelas) <= 0.15, 'total = base + semáforos + escuelas');
  ok(Math.abs((Date.parse(simL.eta) - Date.parse(simL.salida)) / 60000 - simL.min_total) <= 0.1, 'eta = salida + min_total');
  ok(simL.semaforos.length === simL.n_semaforos && simL.semaforos.every((s) => s.espera_seg > 0 && s.distancia_m <= 40), 'semáforos del trayecto: espera > 0 y dentro del radio');

  // Semáforos: alta, edición (inactivo) y baja impactan la llegada.
  const nEst1 = await contar('select count(*) from public.estimaciones where espacio_id = $1', [esp]);
  const capS = await rpc(u, 'guardar_semaforo', { p_cruce: 'Prueba vértice T-08', p_lat: 19.518, p_lng: -99.221, p_ciclo_seg: 120, p_rojo_seg: 100 });
  const semNuevo = capS.semaforos.find((s) => s.cruce === 'Prueba vértice T-08');
  ok(
    capS.semaforos.length === 19 && semNuevo?.activo === true &&
      (await contar('select count(*) from public.estimaciones where espacio_id = $1', [esp])) > nEst1,
    'guardar_semaforo persiste y recalcula',
  );
  const simD2 = await sim(DOM_0745);
  ok(
    simD2.n_semaforos === simD.n_semaforos + 1 && simD2.min_semaforos > simD.min_semaforos,
    `semáforo nuevo en el trayecto: +1 semáforo, ${simD.min_semaforos} → ${simD2.min_semaforos} min`,
  );
  const capS2 = await rpc(u, 'guardar_semaforo', {
    p_id: semNuevo.id, p_cruce: 'Prueba vértice T-08', p_lat: 19.518, p_lng: -99.221, p_ciclo_seg: 120, p_rojo_seg: 100, p_activo: false,
  });
  ok(capS2.semaforos.length === 19 && (await sim(DOM_0745)).n_semaforos === simD.n_semaforos, 'semáforo editado como inactivo ya no cuenta');
  ok((await rpc(u, 'eliminar_semaforo', { p_id: semNuevo.id })).semaforos.length === 18, 'eliminar_semaforo');
  const semBase = { p_cruce: 'X', p_lat: 19.5, p_lng: -99.2, p_ciclo_seg: 90, p_rojo_seg: 30 };
  await debeFallar(rpc(u, 'guardar_semaforo', { ...semBase, p_ciclo_seg: 60, p_rojo_seg: 60 }), /roja/, 'semáforo con rojo ≥ ciclo rechazado (en español)');
  await debeFallar(rpc(u, 'guardar_semaforo', { ...semBase, p_ciclo_seg: 10, p_rojo_seg: 5 }), /ciclo/, 'semáforo con ciclo fuera de 20–300 s rechazado');
  await debeFallar(rpc(u, 'guardar_semaforo', { ...semBase, p_lat: 100 }), /Latitud/, 'semáforo con latitud inválida rechazado');
  await debeFallar(rpc(u, 'guardar_semaforo', { ...semBase, p_cruce: '   ' }), /cruce/, 'semáforo sin cruce rechazado');

  // Escuelas: horarios inválidos.
  const escBase = { p_nombre: 'Escuela X', p_lat: 19.52, p_lng: -99.21 };
  const horariosMalos = [
    [['08:30', '07:30']],
    [['07:30', '07:30']],
    [['07:30', null]],
    [[null, '08:30']],
    [['25:00', '26:00']],
    [['abc', '08:00']],
    [[730, 830]],
    ['07:30'],
    [['07:30']],
    [['07:30', '08:00', '09:00']],
    [['07:30', '08:30'], ['13:00']],
    { inicio: '07:30', fin: '08:30' },
    null,
  ];
  for (const h of horariosMalos) {
    await debeFallar(rpc(u, 'guardar_escuela', { ...escBase, p_horarios: h }), /[Hh]orario/, `guardar_escuela rechaza horarios ${JSON.stringify(h)}`);
  }
  await debeFallar(rpc(u, 'guardar_escuela', { ...escBase, p_radio_m: 5 }), /radio/, 'escuela con radio < 20 m rechazada (en español)');
  await debeFallar(rpc(u, 'guardar_escuela', { ...escBase, p_velocidad_kmh: 0 }), /velocidad/, 'escuela con velocidad 0 rechazada');
  await debeFallar(rpc(u, 'guardar_escuela', { ...escBase, p_nombre: '  ' }), /nombre/, 'escuela sin nombre rechazada');
  ok((await contar('select count(*) from public.escuelas where espacio_id = $1', [esp])) === 6, 'ninguna escuela inválida se guardó');

  // Escuelas: alta en el trayecto, efecto en horario / fuera de horario, edición y baja.
  const capE = await rpc(u, 'guardar_escuela', {
    p_nombre: 'Escuela prueba T-08', p_nivel: 'primaria', p_lat: 19.526, p_lng: -99.212, p_radio_m: 150, p_velocidad_kmh: 20,
    p_horarios: [['10:00', '11:30']], p_congestion_min: 2,
  });
  const escNueva = porNombre(capE.escuelas, 'Escuela prueba T-08');
  ok(
    capE.escuelas.length === 7 && mismo(escNueva?.horarios, [['10:00', '11:30']]) && mismo(escNueva?.dias, [1, 2, 3, 4, 5]),
    'guardar_escuela persiste horarios y días hábiles',
  );
  const simM2 = await sim(LUN_1030);
  const eN = simM2.escuelas.find((e) => e.id === escNueva.id);
  ok(
    eN?.en_horario === true && eN.extra_seg >= 120 && simM2.min_escuelas > simM.min_escuelas && simM2.min_total > simM.min_total,
    `escuela nueva en horario (lunes 10:30): +${eN?.extra_seg} s, total ${simM.min_total} → ${simM2.min_total} min`,
  );
  const eDom = (await sim('2026-12-13T10:30:00-06:00')).escuelas.find((e) => e.id === escNueva.id);
  ok(eDom && eDom.en_horario === false && eDom.extra_seg === 0, 'la misma escuela en domingo 10:30: fuera de horario, +0 s');
  const capE2 = await rpc(u, 'guardar_escuela', {
    p_id: escNueva.id, p_nombre: 'Escuela prueba T-08 (editada)', p_lat: 19.526, p_lng: -99.212, p_horarios: [['07:00', '07:20']],
  });
  ok(
    capE2.escuelas.length === 7 && capE2.escuelas.find((e) => e.id === escNueva.id)?.nombre === 'Escuela prueba T-08 (editada)',
    'guardar_escuela con id edita en lugar de duplicar',
  );
  ok((await sim(LUN_1030)).escuelas.find((e) => e.id === escNueva.id)?.en_horario === false, 'al cambiar el horario deja de sumar a las 10:30');
  ok((await rpc(u, 'eliminar_escuela', { p_id: escNueva.id })).escuelas.length === 6, 'eliminar_escuela');

  // Parámetros de ETA.
  const parBase = { p_velocidad_camion_kmh: 24, p_velocidad_camioneta_kmh: 30, p_radio_semaforo_m: 40, p_perdida_arranque_seg: 6, p_factor_rodeo: 1.3 };
  const capP = await rpc(u, 'guardar_parametros_eta', { ...parBase, p_velocidad_camion_kmh: 48 });
  ok(Number(capP.parametros.velocidad_camion_kmh) === 48, 'guardar_parametros_eta persiste');
  const simP = await sim(DOM_0745);
  ok(
    Number(simP.velocidad_base_kmh) === 48 && Math.abs(simP.min_base * 2 - simD.min_base) <= 0.2,
    `a 48 km/h el tiempo base baja de ${simD.min_base} a ${simP.min_base} min`,
  );
  await debeFallar(rpc(u, 'guardar_parametros_eta', { ...parBase, p_factor_rodeo: 0.5 }), /rodeo/, 'factor de rodeo < 1 rechazado (en español)');
  await debeFallar(rpc(u, 'guardar_parametros_eta', { ...parBase, p_velocidad_camion_kmh: 0 }), /velocidades/, 'velocidad 0 rechazada');
  await debeFallar(rpc(u, 'guardar_parametros_eta', { ...parBase, p_velocidad_camioneta_kmh: null }), /velocidades/, 'velocidad nula rechazada');
  await rpc(u, 'guardar_parametros_eta', parBase);
  ok((await sim(DOM_0745)).min_base === simD.min_base, 'parámetros restaurados: misma base que antes');
  const nEst2 = await contar('select count(*) from public.estimaciones where espacio_id = $1', [esp]);
  await rpc(u, 'recalcular_etas');
  const nEst3 = await contar('select count(*) from public.estimaciones where espacio_id = $1', [esp]);
  ok(nEst3 > nEst2, `recalcular_etas guarda ${nEst3 - nEst2} estimaciones nuevas`);
  await rpc(u, 'cambiar_rol', { p_rol: 'chofer', p_chofer: luis.id });
  await debeFallar(rpc(u, 'recalcular_etas'), /operador/, 'chofer no puede recalcular_etas');
  await debeFallar(rpc(u, 'guardar_parametros_eta', parBase), /operador/, 'chofer no cambia parámetros de ETA');
  const simChofer = await sim(DOM_0745);
  ok(simChofer.min_total === simD.min_total, 'el chofer sí puede simular llegadas de su espacio');
  await rpc(u, 'cambiar_rol', { p_rol: 'operador' });

  // -------------------------------------------------------------------
  seccion('crear_traspaso: folio consecutivo, validaciones y ETA guardada');
  const nuevo = await rpc(u, 'crear_traspaso', {
    p_origen: tr025.origen_id, p_destino: tr025.destino_id, p_mercancia: 'Prueba', p_cantidad: 3, p_unidad: tr025.unidad_id,
  });
  ok(nuevo.folio === 'TR-026' && nuevo.compromiso && nuevo.estimacion, `crear_traspaso ${nuevo.folio}, compromiso sugerido ${nuevo.compromiso}`);
  ok(nuevo.estado === 'programado' && nuevo.chofer_id === luis.id && nuevo.unidad_id === uniV02.id, 'sin chofer explícito toma el de la unidad (V-02 → Luis)');
  ok(
    (await contar('select count(*) from public.estimaciones where traspaso_id = $1', [nuevo.id])) >= 1 &&
      Date.parse(nuevo.compromiso) >= Date.parse(nuevo.estimacion.eta) && Date.parse(nuevo.eta_estimada) === Date.parse(nuevo.estimacion.eta),
    'su estimación queda guardada; compromiso sugerido ≥ llegada estimada',
  );
  const compromiso2 = '2026-12-31T12:00:00-06:00';
  const nuevo2 = await rpc(u, 'crear_traspaso', {
    p_origen: sucCedis.id, p_destino: sucSat.id, p_mercancia: 'Prueba 2', p_cantidad: 1, p_peso_kg: 12.5, p_compromiso: compromiso2,
  });
  ok(
    nuevo2.folio === 'TR-027' && Date.parse(nuevo2.compromiso) === Date.parse(compromiso2) && nuevo2.unidad_id === null && nuevo2.chofer_id === null,
    'el folio se incrementa (TR-027) y respeta el compromiso indicado',
  );
  await debeFallar(rpc(u, 'despachar_traspaso', { p_traspaso: nuevo2.id }), /Asigna unidad y chofer/, 'no se despacha sin unidad ni chofer');
  const trBase = { p_origen: sucCedis.id, p_destino: sucNau.id, p_mercancia: 'X', p_cantidad: 1 };
  await debeFallar(rpc(u, 'crear_traspaso', { ...trBase, p_destino: sucCedis.id }), /distintos/, 'origen = destino rechazado');
  await debeFallar(rpc(u, 'crear_traspaso', { ...trBase, p_cantidad: 0 }), /cantidad/, 'cantidad 0 rechazada');
  await debeFallar(rpc(u, 'crear_traspaso', { ...trBase, p_mercancia: '   ' }), /mercancía/, 'mercancía vacía rechazada');
  await debeFallar(rpc(u, 'crear_traspaso', { ...trBase, p_peso_kg: -1 }), /peso/, 'peso negativo rechazado (en español)');
  await debeFallar(rpc(u, 'crear_traspaso', { ...trBase, p_unidad: tabOtro.unidades[0].id }), /Unidad no válida/, 'unidad de otro espacio rechazada');
  await debeFallar(rpc(u, 'crear_traspaso', { ...trBase, p_chofer: so.choferes[0].id }), /Chofer no válido/, 'chofer de otro espacio rechazado');
  ok((await contar('select count(*) from public.traspasos where espacio_id = $1', [esp])) === 7, 'solo se guardaron los 2 traspasos válidos');

  // -------------------------------------------------------------------
  seccion('Sucursales y mover_nodo');
  const mv = await rpc(u, 'mover_nodo', { p_id: sucSat.id, p_x: 123.5, p_y: -45 });
  ok(mv.id === sucSat.id && mv.nodo_x === 123.5 && mv.nodo_y === -45, 'mover_nodo devuelve la nueva posición');
  const satDespues = (await rpc(u, 'tablero_traspasos')).sucursales.find((s) => s.id === sucSat.id);
  ok(
    satDespues.nodo_x === 123.5 && satDespues.nodo_y === -45 && satDespues.lat === sucSat.lat && satDespues.lng === sucSat.lng,
    'mover_nodo cambia solo el lienzo, no la ubicación geográfica',
  );
  await debeFallar(rpc(u, 'mover_nodo', { p_id: randomUUID(), p_x: 0, p_y: 0 }), /no encontrada/, 'mover_nodo con id inexistente');
  const sNueva = await rpc(u, 'crear_sucursal', { p_nombre: '  Sucursal Lindavista  ', p_lat: 19.49, p_lng: -99.13, p_direccion: '' });
  ok(sNueva.nombre === 'Sucursal Lindavista' && sNueva.espacio_id === esp && sNueva.direccion === null && sNueva.tipo === 'sucursal', 'crear_sucursal normaliza nombre y dirección');
  await debeFallar(rpc(u, 'crear_sucursal', { p_nombre: '', p_lat: 19.5, p_lng: -99.2 }), /nombre/, 'sucursal sin nombre rechazada (en español)');
  await debeFallar(rpc(u, 'crear_sucursal', { p_nombre: 'X', p_lat: 91, p_lng: -99.2 }), /Latitud/, 'sucursal con latitud inválida rechazada');
  await debeFallar(rpc(u, 'crear_sucursal', { p_nombre: 'X', p_lat: 19.5, p_lng: -99.2, p_tipo: 'bodega' }), /Tipo/, 'tipo de sucursal inválido rechazado');
  const sAct = await rpc(u, 'actualizar_sucursal', { p_id: sNueva.id, p_nombre: 'Sucursal Lindavista Norte', p_lat: 19.5, p_lng: -99.13, p_direccion: 'Av. Montevideo (demo)' });
  ok(sAct.nombre === 'Sucursal Lindavista Norte' && sAct.lat === 19.5 && sAct.direccion === 'Av. Montevideo (demo)', 'actualizar_sucursal');
  await debeFallar(rpc(u, 'actualizar_sucursal', { p_id: sNueva.id, p_nombre: ' ', p_lat: 19.5, p_lng: -99.13 }), /nombre/, 'actualizar_sucursal sin nombre rechazado');

  // -------------------------------------------------------------------
  seccion('mis_entregas y sesión sin espacio');
  await debeFallar(rpc(u, 'mis_entregas'), /rol de chofer/, 'mis_entregas como operador falla');
  const sinEsp = await nuevoUsuario();
  const est = await rpc(sinEsp, 'estado_sesion');
  ok(est.iniciada === false && est.usuario === sinEsp, 'estado_sesion sin demo: iniciada = false');
  const tabVacio = await rpc(sinEsp, 'tablero_traspasos');
  ok(
    tabVacio.traspasos.length === 0 && tabVacio.sucursales.length === 0 && tabVacio.unidades.length === 0,
    'sin espacio: tablero vacío (no ve datos de nadie)',
  );
  await debeFallar(rpc(sinEsp, 'reiniciar_demo'), /espacio demo/, 'reiniciar_demo sin espacio falla');
  await debeFallar(rpc(sinEsp, 'crear_traspaso', trBase), /espacio demo/, 'crear_traspaso sin espacio falla');
  await debeFallar(reporte(sinEsp, hoy, hoy), /operador/, 'reporte sin espacio falla');
  await debeFallar(rpc(sinEsp, 'mis_entregas'), /chofer/, 'mis_entregas sin espacio falla');

  // -------------------------------------------------------------------
  seccion('reiniciar_demo');
  const otroAntes = [
    await contar('select count(*) from public.traspasos where espacio_id = $1', [espOtro]),
    await contar('select count(*) from public.entregas where espacio_id = $1', [espOtro]),
  ];
  await rpc(u, 'cambiar_rol', { p_rol: 'chofer', p_chofer: carlos.id });
  const r0 = await rpc(u, 'reiniciar_demo');
  ok(r0.rol === 'operador' && r0.chofer === null && r0.espacio_id === esp && r0.choferes.length === 4, 'reiniciar_demo vuelve a operador en el mismo espacio');
  const tabR = await rpc(u, 'tablero_traspasos');
  ok(
    mismo(tabR.traspasos.map((t) => t.folio), ['TR-025', 'TR-024', 'TR-023', 'TR-022', 'TR-021']) && tabR.sucursales.length === 5,
    'reinicio: 5 traspasos de ejemplo y 5 sucursales (TR-026/027 y la sucursal nueva ya no existen)',
  );
  const r24 = porFolio(tabR.traspasos, 'TR-024');
  const r25 = porFolio(tabR.traspasos, 'TR-025');
  ok(
    r24.estado === 'en_transito' && r24.entrega_id === null && r24.hora_entrega === null && r24.unidad === 'T-08' &&
      r24.chofer === 'Carlos Méndez' && r24.cantidad === 24 && r24.estimacion?.min_total > 0,
    'reinicio restaura TR-024 en tránsito, sin entrega y con estimación',
  );
  ok(r25.estado === 'programado' && r25.entrega_id === null, 'reinicio restaura TR-025 programado');
  ok(
    (await contar('select count(*) from public.entregas where espacio_id = $1', [esp])) === 2 &&
      (await contar('select count(*) from public.entregas where traspaso_id = any($1::uuid[])', [[tr024.id, tr025.id]])) === 0,
    'reinicio borra las entregas nuevas (quedan solo las 2 de ejemplo)',
  );
  const capR = await rpc(u, 'capa_vial');
  ok(
    capR.semaforos.length === 18 && capR.escuelas.length === 6 && Number(capR.parametros.velocidad_camion_kmh) === 24,
    'reinicio restaura semáforos, escuelas y parámetros',
  );
  ok(
    (await rpc(u, 'tablero_traspasos')).sucursales.find((s) => s.nombre === 'Sucursal Satélite').nodo_x === 420,
    'reinicio restaura la posición de los nodos',
  );
  const repR = await reporte(u, hoy, hoy);
  ok(mismo(repR.kpis, repAntes.kpis), `reporte de hoy vuelve al estado inicial: ${JSON.stringify(repR.kpis)}`);
  ok((await rpc(u, 'detalle_unidad', { p_codigo: 'T-08' })).ruta.estado === 'en_ruta', 'reinicio restaura la ruta de T-08 en curso');
  const nuevoR = await rpc(u, 'crear_traspaso', { p_origen: r25.origen_id, p_destino: r25.destino_id, p_mercancia: 'Tras reinicio', p_cantidad: 1 });
  ok(nuevoR.folio === 'TR-026', 'tras el reinicio el siguiente folio vuelve a ser TR-026');
  const otroDespues = [
    await contar('select count(*) from public.traspasos where espacio_id = $1', [espOtro]),
    await contar('select count(*) from public.entregas where espacio_id = $1', [espOtro]),
  ];
  ok(mismo(otroAntes, otroDespues), 'reiniciar_demo no toca el espacio de otro visitante');

  // -------------------------------------------------------------------
  seccion('Portada pública (anon)');
  const vit = await rpc(null, 'vitrina');
  ok(
    vit.red?.sucursales?.length === 5 && vit.red.traspasos.length === 2 && vit.red.unidades === 4 && vit.red.semaforos === 18 && vit.red.escuelas === 6,
    'anon lee la vitrina pública',
  );
  ok(mismo(await rpc(u, 'vitrina'), vit), 'la vitrina es la misma con sesión');
  ok((await conRol(null, 'select clave from public.vitrina_demo')).length === 1, 'anon lee vitrina_demo (datos separados de la operación)');
  await debeFallar(rpc(null, 'tablero_traspasos'), /permission denied/, 'anon no lee operación');
  for (const t of ['traspasos', 'v_traspasos', 'entregas', 'sucursales', 'semaforos', 'escuelas', 'perfiles', 'estimaciones']) {
    await debeFallar(conRol(null, `select 1 from public.${t} limit 1`), /permission denied/, `anon sin acceso directo a ${t}`);
  }
  for (const [fn, args] of [['iniciar_demo', {}], ['estado_sesion', {}], ['capa_vial', {}], ['flota', {}], ['reporte', { p_desde: hoy, p_hasta: hoy }]]) {
    await debeFallar(rpc(null, fn, args), /permission denied/, `anon no ejecuta ${fn}()`);
  }

  // -------------------------------------------------------------------
  seccion('Catálogo de permisos');
  const sinRls = (await db.query(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`)).rows;
  ok(sinRls.length === 0, `RLS activo en todas las tablas de public${sinRls.length ? `: faltan ${sinRls.map((r) => r.relname)}` : ''}`);
  const escritura = (await db.query(`
    select c.relname || ':' || r.rol || ':' || p.priv as x
    from pg_class c
    cross join (values ('anon'), ('authenticated')) r(rol)
    cross join (values ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) p(priv)
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm')
      and has_table_privilege(r.rol, c.oid, p.priv)`)).rows.map((r) => r.x);
  ok(escritura.length === 0, `anon/authenticated sin INSERT/UPDATE/DELETE/TRUNCATE en public${escritura.length ? `: ${escritura}` : ''}`);
  const anonSel = (await db.query(`
    select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'v', 'm')
      and has_table_privilege('anon', oid, 'SELECT') order by 1`)).rows.map((r) => r.relname);
  ok(mismo(anonSel, ['vitrina_demo']), `anon solo puede leer vitrina_demo (${anonSel})`);
  const opts = (await db.query(`select reloptions from pg_class where oid = 'public.v_traspasos'::regclass`)).rows[0].reloptions;
  ok(Array.isArray(opts) && opts.includes('security_invoker=true'), 'v_traspasos usa security_invoker (respeta el RLS de quien consulta)');
  const defSinPath = (await db.query(`
    select proname from pg_proc where pronamespace = 'public'::regnamespace and prosecdef
      and not exists (select 1 from unnest(coalesce(proconfig, '{}')) c where c like 'search_path=%')`)).rows;
  ok(defSinPath.length === 0, `funciones security definer con search_path fijo${defSinPath.length ? `: faltan ${defSinPath.map((r) => r.proname)}` : ''}`);
  const anonFns = (await db.query(`
    select proname from pg_proc where pronamespace = 'public'::regnamespace
      and has_function_privilege('anon', oid, 'EXECUTE') order by 1`)).rows.map((r) => r.proname);
  ok(mismo(anonFns, ['vitrina']), `anon solo ejecuta public.vitrina() (${anonFns})`);
  const privAuth = (await db.query(`
    select proname from pg_proc where pronamespace = 'privado'::regnamespace
      and has_function_privilege('authenticated', oid, 'EXECUTE') order by 1`)).rows.map((r) => r.proname);
  ok(mismo(privAuth, ['ruta_json']), `authenticated solo ejecuta privado.ruta_json (${privAuth})`);
  const privAnon = (await db.query(`
    select proname from pg_proc where pronamespace = 'privado'::regnamespace
      and has_function_privilege('anon', oid, 'EXECUTE')`)).rows;
  ok(privAnon.length === 0 && !(await db.query(`select has_schema_privilege('anon', 'privado', 'USAGE') as u`)).rows[0].u, 'anon sin acceso al esquema privado');
  const llamadasPrivadas = [
    `select privado.estimar(public.mi_espacio(), '[[19.5,-99.2],[19.4,-99.1]]'::jsonb, 'camion', now())`,
    'select privado.sembrar_demo(public.mi_espacio(), auth.uid())',
    'select privado.recalcular_espacio(public.mi_espacio())',
    'select privado.estimar_traspaso(id) from public.traspasos limit 1',
    'select privado.perfil_actual()',
    `select privado.exigir(true, 'x')`,
    `select privado.horario_valido('["07:00","08:00"]'::jsonb)`,
  ];
  for (const sql of llamadasPrivadas) {
    const fn = sql.match(/privado\.(\w+)/)[1];
    await debeFallar(conRol(u, sql), /permission denied/, `authenticated no ejecuta privado.${fn}`);
    await debeFallar(conRol(null, sql), /permission denied/, `anon no ejecuta privado.${fn}`);
  }
} catch (e) {
  fallos++;
  console.error('\nERROR inesperado:', e);
}

console.log(fallos ? `\n${fallos} de ${total} prueba(s) fallaron` : `\nTodas las pruebas pasaron (${total})`);
process.exit(fallos ? 1 : 0);
