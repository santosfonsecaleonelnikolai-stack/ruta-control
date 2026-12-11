// Pruebas de la migración con PGlite (Postgres real en WASM): RLS, RPC y casos de aceptación.
// Uso: node scripts/test-db.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const db = new PGlite();
await db.exec(readFileSync('supabase/local/auth_stub.sql', 'utf8'));
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync(`supabase/migrations/${f}`, 'utf8'));

let fallos = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'OK  ' : 'FALLA'} ${msg}`); if (!cond) fallos++; };

async function nuevoUsuario() {
  const id = randomUUID();
  await db.query('insert into auth.users (id) values ($1)', [id]);
  return id;
}
async function rpc(uid, fn, args = {}) {
  const keys = Object.keys(args);
  const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: uid ?? '', role: uid ? 'authenticated' : 'anon' })]);
    await tx.query(`set local role ${uid ? 'authenticated' : 'anon'}`);
    const res = await tx.query(sql, keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k])));
    return res.rows[0].r;
  });
}
async function falla(p) { try { await p; return null; } catch (e) { return e.message; } }
const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date());

const u = await nuevoUsuario();
const s0 = await rpc(u, 'iniciar_demo');
ok(s0.iniciada && s0.rol === 'operador', 'iniciar_demo crea espacio con rol operador');
const tab = await rpc(u, 'tablero_traspasos');
ok(tab.traspasos.length === 5 && tab.sucursales.length === 5, `tablero: ${tab.traspasos.length} traspasos, ${tab.sucursales.length} sucursales`);
const tr024 = tab.traspasos.find((t) => t.folio === 'TR-024');
const tr025 = tab.traspasos.find((t) => t.folio === 'TR-025');
ok(tr024.estado === 'en_transito' && tr024.estimacion?.n_semaforos > 0, `TR-024 en tránsito, ${tr024.estimacion?.n_semaforos} semáforos, ${tr024.estimacion?.n_escuelas} escuelas, ${tr024.estimacion?.min_total} min`);

let rep = await rpc(u, 'reporte', { p_desde: hoy, p_hasta: hoy });
ok(rep.kpis.programados === 2 && rep.kpis.entregados === 0 && rep.kpis.pendientes === 2, `antes: ${JSON.stringify(rep.kpis)}`);

const carlos = s0.choferes.find((c) => c.nombre === 'Carlos Méndez');
const luis = s0.choferes.find((c) => c.nombre === 'Luis Ortega');
ok(await falla(rpc(u, 'confirmar_entrega', { p_traspaso: tr024.id })), 'operador no puede confirmar entrega');

await rpc(u, 'cambiar_rol', { p_rol: 'chofer', p_chofer: luis.id });
ok((await falla(rpc(u, 'confirmar_entrega', { p_traspaso: tr024.id })))?.includes('no está asignado'), 'chofer distinto no puede confirmar TR-024');
const misLuis = await rpc(u, 'mis_entregas');
ok(misLuis.entregas.every((e) => e.chofer_id === luis.id), `RLS: Luis solo ve sus ${misLuis.entregas.length} asignaciones`);
ok(await falla(rpc(u, 'reporte', { p_desde: hoy, p_hasta: hoy })), 'chofer no accede al reporte');
ok(await falla(rpc(u, 'crear_sucursal', { p_nombre: 'X', p_lat: 19.5, p_lng: -99.2 })), 'chofer no puede crear sucursal');

await rpc(u, 'cambiar_rol', { p_rol: 'chofer', p_chofer: carlos.id });
const c1 = await rpc(u, 'confirmar_entrega', { p_traspaso: tr024.id, p_nota: 'Recibió Juan' });
const c2 = await rpc(u, 'confirmar_entrega', { p_traspaso: tr024.id });
ok(!c1.ya_existia && c2.ya_existia && c1.entrega.id === c2.entrega.id, 'confirmación idempotente (2.º intento devuelve la misma)');
const n = await db.query(`select count(*)::int as n from entregas e join traspasos t on t.id = e.traspaso_id where t.id = $1`, [tr024.id]);
ok(n.rows[0].n === 1, 'un solo registro de entrega');

await rpc(u, 'cambiar_rol', { p_rol: 'operador' });
rep = await rpc(u, 'reporte', { p_desde: hoy, p_hasta: hoy });
ok(rep.kpis.entregados === 1 && rep.kpis.pendientes === 1 && Number(rep.kpis.pct_completado) === 50 && Number(rep.kpis.pct_puntual) === 100, `después: ${JSON.stringify(rep.kpis)}`);
const fila = rep.filas.find((f) => f.folio === 'TR-024');
ok(fila.hora_entrega && fila.puntualidad === 'a_tiempo', `fila TR-024 hora servidor ${fila.hora_entrega}`);

const semana = new Date(Date.now() - 7 * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
rep = await rpc(u, 'reporte', { p_desde: semana, p_hasta: hoy });
ok(rep.kpis.vencidas >= 1 && rep.kpis.demoradas >= 1, `7 días: vencidas ${rep.kpis.vencidas}, demoradas ${rep.kpis.demoradas}`);

// Aislamiento entre espacios
const otro = await nuevoUsuario();
await rpc(otro, 'iniciar_demo');
const tabOtro = await rpc(otro, 'tablero_traspasos');
ok(!tabOtro.traspasos.some((t) => t.id === tr024.id), 'otro visitante no ve el espacio ajeno');
ok(await falla(rpc(otro, 'despachar_traspaso', { p_traspaso: tr025.id })), 'otro visitante no puede despachar traspaso ajeno');

// Capa vial y estimación
const cap = await rpc(u, 'capa_vial');
ok(cap.semaforos.length === 18 && cap.escuelas.length === 6, `capa vial: ${cap.semaforos.length} semáforos, ${cap.escuelas.length} escuelas`);
const rT08 = cap.rutas.find((r) => r.unidad === 'T-08');
const sim = await rpc(u, 'simular_estimacion', { p_ruta: rT08.id, p_salida: '2026-12-14T07:45:00-06:00' });
ok(sim.n_escuelas_en_horario >= 1 && sim.min_escuelas > 0, `simulación lunes 07:45: ${sim.min_total} min (escuelas +${sim.min_escuelas}, semáforos +${sim.min_semaforos})`);
const cap2 = await rpc(u, 'guardar_semaforo', { p_cruce: 'Prueba', p_lat: 19.5300, p_lng: -99.2050, p_ciclo_seg: 120, p_rojo_seg: 80 });
ok(cap2.semaforos.length === 19, 'guardar_semaforo persiste y recalcula');
const nuevo = await rpc(u, 'crear_traspaso', { p_origen: tr025.origen_id, p_destino: tr025.destino_id, p_mercancia: 'Prueba', p_cantidad: 3, p_unidad: tr025.unidad_id });
ok(nuevo.folio === 'TR-026' && nuevo.compromiso && nuevo.estimacion, `crear_traspaso ${nuevo.folio}, compromiso sugerido ${nuevo.compromiso}`);
ok(await falla(rpc(u, 'crear_traspaso', { p_origen: tr025.origen_id, p_destino: tr025.origen_id, p_mercancia: 'X', p_cantidad: 1 })), 'origen = destino rechazado');
ok(await falla(rpc(u, 'crear_traspaso', { p_origen: tr025.origen_id, p_destino: tr025.destino_id, p_mercancia: 'X', p_cantidad: 0 })), 'cantidad 0 rechazada');

// Público
const vit = await rpc(null, 'vitrina');
ok(vit.red?.sucursales?.length === 5, 'anon lee la vitrina pública');
ok(await falla(rpc(null, 'tablero_traspasos')), 'anon no lee operación');
ok(await falla(db.transaction(async (tx) => { await tx.query('set local role anon'); return tx.query('select * from traspasos'); })), 'anon sin acceso directo a traspasos');

console.log(fallos ? `\n${fallos} prueba(s) fallaron` : '\nTodas las pruebas pasaron');
process.exit(fallos ? 1 : 0);
