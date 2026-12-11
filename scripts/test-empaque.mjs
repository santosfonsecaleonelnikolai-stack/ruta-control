// Pruebas del motor de acomodo de carga (src/lib/empaque.ts): sin traslapes, dentro del contenedor, apoyo completo,
// apilado (apilable / max_apilado), pesadas abajo y al frente, peso, determinismo, probarCajaExtra y rendimiento.
// Uso: node scripts/test-empaque.mjs
//   Node ≥ 23.6 (aquí v24) importa .ts directamente (type stripping).
//   En Node 22.6–23.5: node --experimental-strip-types scripts/test-empaque.mjs
import { empacar, probarCajaExtra, colorDeSku } from '../src/lib/empaque.ts'

const EPS = 1e-6
let fallas = 0
let pruebas = 0
function ok(cond, msg) {
  pruebas++
  if (!cond) {
    fallas++
    console.error('  ✗ ' + msg)
  }
}
function seccion(t) { console.log('• ' + t) }

/** PRNG determinista (mulberry32). */
function prng(semilla) {
  let s = semilla >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const entre = (r, a, b) => a + Math.floor(r() * (b - a + 1))

function itemsAleatorios(semilla, nTipos, cajasTotales) {
  const r = prng(semilla)
  const items = []
  let resto = cajasTotales
  for (let i = 0; i < nTipos; i++) {
    const cantidad = i === nTipos - 1 ? resto : Math.max(1, Math.floor(cajasTotales / nTipos) + entre(r, -5, 5))
    resto -= cantidad
    items.push({
      sku: 'SKU-' + String(i).padStart(3, '0'),
      largo_cm: entre(r, 20, 70), ancho_cm: entre(r, 20, 60), alto_cm: entre(r, 15, 55),
      peso_kg: Math.round((1 + r() * 30) * 10) / 10,
      cantidad: Math.max(0, cantidad),
      apilable: r() > 0.12,
      max_apilado: entre(r, 1, 7),
      color: r() > 0.85 ? '#8B5A2B' : null,
    })
  }
  return items
}

/** Verifica la geometría y las reglas de un resultado. Devuelve true si todo cuadra. */
function verificar(nombre, c, items, res) {
  const antes = fallas
  const cajas = res.colocadas
  const porSku = new Map(items.map((i) => [i.sku, i]))
  const keys = new Set()
  for (const b of cajas) {
    ok(!keys.has(b.key), `${nombre}: key repetida ${b.key}`)
    keys.add(b.key)
    ok(b.x >= -EPS && b.y >= -EPS && b.z >= -EPS, `${nombre}: ${b.key} con coordenada negativa`)
    ok(b.x + b.l <= c.largo_cm + EPS && b.z + b.a <= c.ancho_cm + EPS && b.y + b.h <= c.alto_cm + EPS,
      `${nombre}: ${b.key} sale del contenedor`)
    const it = porSku.get(b.sku)
    if (it) {
      const dimsOk = b.h === it.alto_cm && (b.rotada ? b.l === it.ancho_cm && b.a === it.largo_cm : b.l === it.largo_cm && b.a === it.ancho_cm)
      ok(dimsOk, `${nombre}: ${b.key} con medidas/rotación incongruentes`)
      ok(b.peso_kg === it.peso_kg, `${nombre}: ${b.key} con peso distinto al del item`)
      ok(b.color === (it.color ?? colorDeSku(it.sku)), `${nombre}: ${b.key} con color inesperado`)
    }
  }
  // traslapes (O(n²) a propósito: verificación independiente del motor)
  let traslapes = 0
  for (let i = 0; i < cajas.length; i++) {
    const p = cajas[i]
    for (let j = i + 1; j < cajas.length; j++) {
      const q = cajas[j]
      if (p.x < q.x + q.l - EPS && q.x < p.x + p.l - EPS && p.y < q.y + q.h - EPS && q.y < p.y + p.h - EPS &&
        p.z < q.z + q.a - EPS && q.z < p.z + p.a - EPS) traslapes++
    }
  }
  ok(traslapes === 0, `${nombre}: ${traslapes} traslapes`)
  // apoyo, apilado, pesadas abajo y columnas (en orden de colocación: los apoyos siempre se colocan antes)
  const nivel = new Map()
  const limite = new Map()
  for (const b of cajas) {
    const it = porSku.get(b.sku)
    // una caja no apilable sólo impide que se ponga algo encima: su max_apilado no limita la columna de abajo
    const maxAp = it.apilable !== false ? Math.max(1, Math.floor(it.max_apilado)) : Infinity
    if (b.y <= EPS) {
      nivel.set(b.key, 1)
      limite.set(b.key, maxAp)
      continue
    }
    let area = 0
    let niv = 1
    let lim = maxAp
    for (const s of cajas) {
      if (s === b || Math.abs(s.y + s.h - b.y) > EPS) continue
      const ox = Math.min(b.x + b.l, s.x + s.l) - Math.max(b.x, s.x)
      const oz = Math.min(b.z + b.a, s.z + s.a) - Math.max(b.z, s.z)
      if (ox <= EPS || oz <= EPS) continue
      area += ox * oz
      const si = porSku.get(s.sku)
      ok(si.apilable !== false, `${nombre}: ${b.key} encima de ${s.key}, que no es apilable`)
      ok(b.peso_kg <= s.peso_kg + EPS, `${nombre}: ${b.key} (${b.peso_kg} kg) encima de ${s.key} más ligera (${s.peso_kg} kg)`)
      ok(nivel.has(s.key), `${nombre}: ${b.key} se colocó antes que su apoyo ${s.key}`)
      niv = Math.max(niv, (nivel.get(s.key) ?? 1) + 1)
      lim = Math.min(lim, limite.get(s.key) ?? 1)
    }
    ok(area >= b.l * b.a * (1 - 1e-6) - EPS, `${nombre}: ${b.key} sin apoyo completo (${((area / (b.l * b.a)) * 100).toFixed(1)} %)`)
    ok(niv <= lim, `${nombre}: ${b.key} en columna de ${niv} cajas (máximo ${lim})`)
    nivel.set(b.key, niv)
    limite.set(b.key, lim)
  }
  // conteos y peso
  const pedidas = new Map()
  for (const i of items) pedidas.set(i.sku, (pedidas.get(i.sku) ?? 0) + Math.max(0, Math.floor(i.cantidad)))
  const puestas = new Map()
  for (const b of cajas) puestas.set(b.sku, (puestas.get(b.sku) ?? 0) + 1)
  const faltan = new Map(res.no_colocadas.map((n) => [n.sku, n.cantidad]))
  for (const [sku, n] of pedidas) {
    ok((puestas.get(sku) ?? 0) + (faltan.get(sku) ?? 0) === n, `${nombre}: ${sku} colocadas + no colocadas ≠ pedidas`)
  }
  const pesoPedido = items.reduce((s, i) => s + i.peso_kg * i.cantidad, 0)
  const pesoPuesto = cajas.reduce((s, b) => s + b.peso_kg, 0)
  ok(Math.abs(res.peso_kg - pesoPedido) < 0.01, `${nombre}: peso_kg ${res.peso_kg} ≠ pedido ${pesoPedido}`)
  ok(pesoPuesto <= c.capacidad_kg + 1e-6, `${nombre}: colocado ${pesoPuesto} kg > capacidad ${c.capacidad_kg}`)
  ok(res.excede_peso === pesoPedido > c.capacidad_kg + 1e-6, `${nombre}: excede_peso incorrecto`)
  ok(res.distribucion.length === 10, `${nombre}: distribucion no tiene 10 tramos`)
  const sumaDist = res.distribucion.reduce((s, v) => s + v, 0)
  ok(Math.abs(sumaDist - pesoPuesto) < 0.05, `${nombre}: distribucion suma ${sumaDist} ≠ ${pesoPuesto}`)
  if (cajas.length) {
    const g = res.centro_gravedad
    ok(g && g.x >= 0 && g.x <= c.largo_cm && g.y >= 0 && g.y <= c.alto_cm && g.z >= 0 && g.z <= c.ancho_cm,
      `${nombre}: centro de gravedad fuera del contenedor`)
  } else ok(res.centro_gravedad === null, `${nombre}: centro_gravedad debería ser null`)
  const vol = cajas.reduce((s, b) => s + b.l * b.a * b.h, 0)
  ok(Math.abs(res.volumen_m3 - vol / 1e6) < 1e-3, `${nombre}: volumen_m3 incorrecto`)
  return fallas === antes
}

const fueraDe = (r) => r.no_colocadas.reduce((s, n) => s + n.cantidad, 0)
const traslapan = (q, o) => q.x < o.x + o.l - EPS && o.x < q.x + q.l - EPS && q.y < o.y + o.h - EPS &&
  o.y < q.y + q.h - EPS && q.z < o.z + o.a - EPS && o.z < q.z + q.a - EPS

/**
 * probarCajaExtra debe coincidir con empacar():
 *  cabe ⇔ empacar(items) y empacar(items + 1 extra) acomodan todo;
 *  adicionales_max = k ⇒ empacar(items + k) acomoda todo y empacar(items + k + 1) no (salvo k = 999).
 */
function coincideConEmpacar(nombre, c, items, extra, base, p) {
  const r1 = empacar(c, [...items, { ...extra, cantidad: 1 }])
  const esperado = fueraDe(base) === 0 && fueraDe(r1) === 0
  ok(p.cabe === esperado, `${nombre}: probarCajaExtra dice cabe=${p.cabe}, empacar con la caja extra dice ${esperado}`)
  if (p.cabe) {
    const q = p.caja
    ok(q && q.key === `${extra.sku}#prueba`, `${nombre}: key de la caja de prueba`)
    const libreEnBase = !base.colocadas.some((o) => traslapan(q, o))
    const comoReacomodo = r1.colocadas.some((o) => o.sku === q.sku && Math.abs(o.x - q.x) < EPS && Math.abs(o.y - q.y) < EPS &&
      Math.abs(o.z - q.z) < EPS && o.l === q.l && o.a === q.a)
    ok(libreEnBase || comoReacomodo, `${nombre}: la caja de prueba traslapa el acomodo mostrado y no es la del reacomodo`)
    ok(q.x >= -EPS && q.y >= -EPS && q.z >= -EPS && q.x + q.l <= c.largo_cm + EPS && q.y + q.h <= c.alto_cm + EPS &&
      q.z + q.a <= c.ancho_cm + EPS, `${nombre}: la caja de prueba sale`)
    const n = p.adicionales_max
    ok(n >= 1 && n <= 999, `${nombre}: adicionales_max fuera de rango (${n})`)
    const porPeso = extra.peso_kg > 0 ? Math.floor((c.capacidad_kg - base.peso_kg + 1e-6) / extra.peso_kg) : Infinity
    ok(n <= porPeso, `${nombre}: adicionales_max rebasa lo que permite el peso`)
    const conN = empacar(c, [...items, { ...extra, cantidad: n }])
    ok(fueraDe(conN) === 0, `${nombre}: con adicionales_max=${n} empacar deja ${fueraDe(conN)} cajas fuera`)
    if (n < 999) {
      const conN1 = empacar(c, [...items, { ...extra, cantidad: n + 1 }])
      ok(fueraDe(conN1) > 0, `${nombre}: adicionales_max=${n} se queda corto (con ${n + 1} todavía cabe todo)`)
    }
  } else {
    ok(p.adicionales_max === 0 && p.caja === null && (p.motivo === 'peso' || p.motivo === 'espacio'), `${nombre}: no cabe mal formado`)
    const pesoCon = base.peso_kg + extra.peso_kg
    if (p.motivo === 'peso') ok(pesoCon > c.capacidad_kg + 1e-6, `${nombre}: motivo peso sin rebasar la capacidad`)
    else ok(pesoCon <= c.capacidad_kg + 1e-6 || extra.peso_kg === 0, `${nombre}: rebasa la capacidad y el motivo no es peso`)
  }
}

const CAMION = { largo_cm: 620, ancho_cm: 245, alto_cm: 240, capacidad_kg: 8000 }
const CAMIONETA = { largo_cm: 320, ancho_cm: 170, alto_cm: 160, capacidad_kg: 1500 }

/* ───────────── 1. Rejilla perfecta: piso y altura ───────────── */
seccion('Rejilla perfecta (300×200×180, cajas 60×40×30)')
{
  const c = { largo_cm: 300, ancho_cm: 200, alto_cm: 180, capacidad_kg: 5000 }
  const items = [{ sku: 'A', largo_cm: 60, ancho_cm: 40, alto_cm: 30, peso_kg: 10, cantidad: 150, apilable: true, max_apilado: 6 }]
  const res = empacar(c, items)
  verificar('rejilla', c, items, res)
  ok(res.colocadas.length === 150, `rejilla: colocó ${res.colocadas.length} de 150`)
  ok(res.pct_volumen === 100, `rejilla: pct_volumen ${res.pct_volumen}`)
  ok(res.no_colocadas.length === 0, 'rejilla: no debería sobrar nada')
  const lleno = probarCajaExtra(c, items, { ...items[0], cantidad: 40 })
  ok(!lleno.cabe && lleno.motivo === 'espacio' && lleno.caja === null && lleno.adicionales_max === 0,
    `rejilla llena: se esperaba no cabe por espacio, llegó ${JSON.stringify(lleno)}`)
  const vacio = probarCajaExtra(c, [], { ...items[0], cantidad: 7 })
  ok(vacio.cabe && vacio.motivo === null, 'vacío: debería caber')
  ok(vacio.caja && vacio.caja.x === 0 && vacio.caja.y === 0 && vacio.caja.z === 0, 'vacío: la caja de prueba va en la esquina del frente')
  ok(vacio.adicionales_max === 150, `vacío: adicionales_max ${vacio.adicionales_max} (esperado 150)`)
  ok(vacio.caja?.key === 'A#prueba', 'vacío: key de la caja de prueba')
  const casi = probarCajaExtra(c, [{ ...items[0], cantidad: 140 }], items[0])
  ok(casi.cabe && casi.adicionales_max === 10, `casi lleno: adicionales_max ${casi.adicionales_max} (esperado 10)`)
}

/* ───────────── 2. Giro 90° y llenado del ancho ───────────── */
seccion('Giro 90° sobre el piso')
{
  // 50×40: a lo ancho (240) caben 6 de 40 (100 %) y sólo 4 de 50 (83 %) → debe girar para llenar el ancho
  const c = { largo_cm: 400, ancho_cm: 240, alto_cm: 100, capacidad_kg: 9999 }
  const items = [{ sku: 'G', largo_cm: 40, ancho_cm: 50, alto_cm: 50, peso_kg: 5, cantidad: 96, apilable: true, max_apilado: 2 }]
  const res = empacar(c, items)
  verificar('giro', c, items, res)
  ok(res.colocadas.length === 96, `giro: colocó ${res.colocadas.length} de 96`)
  ok(res.colocadas.every((b) => b.rotada && b.a === 40), 'giro: todas deberían ir giradas (40 a lo ancho)')
  // pasillo angosto: sólo cabe girada
  const c2 = { largo_cm: 200, ancho_cm: 45, alto_cm: 50, capacidad_kg: 999 }
  const it2 = [{ sku: 'R', largo_cm: 40, ancho_cm: 60, alto_cm: 30, peso_kg: 3, cantidad: 3, apilable: true, max_apilado: 3 }]
  const r2 = empacar(c2, it2)
  verificar('pasillo', c2, it2, r2)
  ok(r2.colocadas.length === 3 && r2.colocadas.every((b) => b.rotada && b.l === 60 && b.a === 40), 'pasillo: debería girarlas')
}

/* ───────────── 3. apilable=false y max_apilado ───────────── */
seccion('Apilado')
{
  const c = { largo_cm: 100, ancho_cm: 100, alto_cm: 200, capacidad_kg: 9999 }
  const items = [
    { sku: 'NOAP', largo_cm: 50, ancho_cm: 50, alto_cm: 40, peso_kg: 20, cantidad: 4, apilable: false, max_apilado: 5 },
    { sku: 'LIG', largo_cm: 50, ancho_cm: 50, alto_cm: 40, peso_kg: 2, cantidad: 4, apilable: true, max_apilado: 5 },
  ]
  const res = empacar(c, items)
  verificar('no apilable', c, items, res)
  ok(res.colocadas.filter((b) => b.sku === 'NOAP').every((b) => b.y === 0), 'no apilable: las pesadas no apilables van al piso')
  ok(res.colocadas.filter((b) => b.sku === 'LIG').length === 0, 'no apilable: nada encima de las no apilables (piso lleno)')
  ok(res.no_colocadas.some((n) => n.sku === 'LIG' && n.cantidad === 4), 'no apilable: LIG queda sin colocar')

  const c2 = { largo_cm: 60, ancho_cm: 40, alto_cm: 300, capacidad_kg: 9999 }
  const it2 = [{ sku: 'COL', largo_cm: 60, ancho_cm: 40, alto_cm: 30, peso_kg: 8, cantidad: 10, apilable: true, max_apilado: 4 }]
  const r2 = empacar(c2, it2)
  verificar('max_apilado', c2, it2, r2)
  ok(r2.colocadas.length === 4, `max_apilado: colocó ${r2.colocadas.length} (máximo 4 en la única columna)`)
  const p2 = probarCajaExtra(c2, it2.map((i) => ({ ...i, cantidad: 4 })), it2[0])
  ok(!p2.cabe && p2.motivo === 'espacio', 'max_apilado: columna completa → no cabe por espacio')

  // columna mixta: el menor max_apilado de la cadena manda
  const it3 = [
    { sku: 'BASE', largo_cm: 60, ancho_cm: 40, alto_cm: 30, peso_kg: 10, cantidad: 1, apilable: true, max_apilado: 2 },
    { sku: 'ARRIBA', largo_cm: 60, ancho_cm: 40, alto_cm: 30, peso_kg: 5, cantidad: 3, apilable: true, max_apilado: 9 },
  ]
  const r3 = empacar(c2, it3)
  verificar('columna mixta', c2, it3, r3)
  ok(r3.colocadas.length === 2, `columna mixta: colocó ${r3.colocadas.length} (BASE permite 2 en su columna)`)
}

/* ───────────── 4. Peso ───────────── */
seccion('Peso')
{
  const c = { largo_cm: 300, ancho_cm: 200, alto_cm: 200, capacidad_kg: 500 }
  const items = [
    { sku: 'PES', largo_cm: 40, ancho_cm: 40, alto_cm: 40, peso_kg: 45, cantidad: 12, apilable: true, max_apilado: 4 },
    { sku: 'LIV', largo_cm: 30, ancho_cm: 30, alto_cm: 30, peso_kg: 4, cantidad: 10, apilable: true, max_apilado: 5 },
  ]
  const res = empacar(c, items)
  verificar('peso', c, items, res)
  const puesto = res.colocadas.reduce((s, b) => s + b.peso_kg, 0)
  ok(res.excede_peso, 'peso: debería marcar excede_peso')
  ok(puesto <= 500, `peso: colocó ${puesto} kg en una unidad de 500`)
  ok(res.colocadas.filter((b) => b.sku === 'PES').length === 11, 'peso: 11 pesadas (495 kg) y ninguna más')
  ok(res.colocadas.filter((b) => b.sku === 'LIV').length === 1, 'peso: con 5 kg libres cabe 1 ligera de 4 kg')
  ok(res.pct_peso === Math.round(((45 * 12 + 40) / 500) * 10000) / 100, `peso: pct_peso ${res.pct_peso}`)
  const pr = probarCajaExtra(c, items, items[1])
  ok(!pr.cabe && pr.motivo === 'peso' && pr.adicionales_max === 0, 'peso: plan excedido → motivo peso')
  const c2 = { ...c, capacidad_kg: 100 }
  const p2 = probarCajaExtra(c2, [{ ...items[0], cantidad: 1 }], items[1]) // 55 kg libres → 13 de 4 kg
  ok(p2.cabe && p2.adicionales_max === 13, `peso: adicionales_max ${p2.adicionales_max} (esperado 13 por peso)`)
  const lleno = probarCajaExtra(c2, [{ ...items[1], cantidad: 25 }], items[1]) // 100 kg exactos
  ok(!lleno.cabe && lleno.motivo === 'peso', 'peso: unidad al tope de kg → motivo peso')
  const tope = probarCajaExtra({ largo_cm: 1000, ancho_cm: 250, alto_cm: 250, capacidad_kg: 1e6 }, [],
    { sku: 'MINI', largo_cm: 10, ancho_cm: 10, alto_cm: 10, peso_kg: 0.1, cantidad: 1, apilable: true, max_apilado: 99 })
  ok(tope.cabe && tope.adicionales_max === 999, `tope: adicionales_max ${tope.adicionales_max} (esperado 999)`)
}

/* ───────────── 5. Pesadas abajo y al frente ───────────── */
seccion('Pesadas abajo y al frente')
{
  const items = [
    { sku: 'LIGERA', largo_cm: 40, ancho_cm: 30, alto_cm: 30, peso_kg: 3, cantidad: 120, apilable: true, max_apilado: 6 },
    { sku: 'PESADA', largo_cm: 40, ancho_cm: 30, alto_cm: 30, peso_kg: 25, cantidad: 60, apilable: true, max_apilado: 6 },
  ]
  const res = empacar(CAMION, items)
  verificar('frente', CAMION, items, res)
  const prom = (sku, k) => { const b = res.colocadas.filter((x) => x.sku === sku); return b.reduce((s, x) => s + x[k], 0) / b.length }
  ok(prom('PESADA', 'x') < prom('LIGERA', 'x'), 'frente: las pesadas deben ir más cerca de la cabina')
  ok(res.colocadas[0].sku === 'PESADA' && res.colocadas[0].x === 0 && res.colocadas[0].y === 0, 'frente: la primera caja es pesada en la esquina del frente')
  ok(res.distribucion[0] > res.distribucion[9], 'frente: más kg en el primer tramo que en el último')
}

/* ───────────── 6. Aleatorias: reglas, determinismo y colores ───────────── */
seccion('Aleatorias (30 escenarios)')
{
  let malos = 0
  for (let s = 1; s <= 30; s++) {
    const c = s % 2 ? CAMION : CAMIONETA
    const items = itemsAleatorios(s, 2 + (s % 9), s % 2 ? 300 : 120)
    const a = empacar(c, items)
    if (!verificar('aleatorio#' + s, c, items, a)) malos++
    const b = empacar(c, JSON.parse(JSON.stringify(items)))
    ok(JSON.stringify(a) === JSON.stringify(b), `aleatorio#${s}: no es determinista`)
    const extra = { ...items[s % items.length], cantidad: 1 }
    const p1 = probarCajaExtra(c, items, extra)
    const p2 = probarCajaExtra(c, items, extra)
    ok(JSON.stringify(p1) === JSON.stringify(p2), `aleatorio#${s}: probarCajaExtra no es determinista`)
    coincideConEmpacar('aleatorio#' + s, c, items, extra, a, p1)
  }
  ok(malos === 0, `${malos} escenarios aleatorios con reglas rotas`)
  // cargas más chicas (la mayoría sí cabe): ahí es donde 'cabe' y adicionales_max importan
  let conCabe = 0
  for (let s = 101; s <= 140; s++) {
    const c = s % 2 ? CAMION : CAMIONETA
    const items = itemsAleatorios(s, 2 + (s % 6), s % 2 ? 90 : 35)
    const a = empacar(c, items)
    if (!verificar('chica#' + s, c, items, a)) malos++
    const extra = { ...items[s % items.length], cantidad: 1 }
    const p = probarCajaExtra(c, items, extra)
    if (p.cabe) conCabe++
    coincideConEmpacar('chica#' + s, c, items, extra, a, p)
  }
  ok(malos === 0, `${malos} escenarios (chicos) con reglas rotas`)
  ok(conCabe >= 20, `cargas chicas: sólo ${conCabe} de 40 con 'cabe' (se esperaban más para probar adicionales_max)`)
  // paleta: ningún color verde (G nunca es el canal dominante) y estable
  for (let i = 0; i < 200; i++) {
    const col = colorDeSku('P-' + i)
    const [r, g, b] = [1, 3, 5].map((k) => parseInt(col.slice(k, k + 2), 16))
    ok(r > g && g >= b, `paleta: ${col} no es cálido o tira a verde (se exige R > G ≥ B)`)
  }
  ok(colorDeSku('ABC') === colorDeSku('ABC'), 'paleta: el color por sku no es estable')
}

/* ───────────── 7. Entradas raras ───────────── */
seccion('Entradas raras')
{
  const r1 = empacar(CAMIONETA, [])
  ok(r1.colocadas.length === 0 && r1.centro_gravedad === null && r1.peso_kg === 0 && r1.distribucion.every((v) => v === 0), 'vacío')
  const raro = [
    { sku: 'GIGANTE', largo_cm: 900, ancho_cm: 50, alto_cm: 50, peso_kg: 10, cantidad: 2, apilable: true, max_apilado: 3 },
    { sku: 'SINMEDIDA', largo_cm: 0, ancho_cm: 30, alto_cm: 30, peso_kg: 1, cantidad: 3, apilable: true, max_apilado: 3 },
    { sku: 'CERO', largo_cm: 30, ancho_cm: 30, alto_cm: 30, peso_kg: 1, cantidad: 0, apilable: true, max_apilado: 3 },
    { sku: 'OK', largo_cm: 30, ancho_cm: 30, alto_cm: 30, peso_kg: 1, cantidad: 2, apilable: true, max_apilado: 0 },
  ]
  const r2 = empacar(CAMIONETA, raro)
  verificar('raros', CAMIONETA, raro.map((i) => ({ ...i, max_apilado: Math.max(1, i.max_apilado) })), r2)
  ok(r2.no_colocadas.some((n) => n.sku === 'GIGANTE' && n.cantidad === 2), 'raros: la caja gigante no cabe')
  ok(r2.no_colocadas.some((n) => n.sku === 'SINMEDIDA' && n.cantidad === 3), 'raros: sin medidas no se coloca')
  ok(!r2.no_colocadas.some((n) => n.sku === 'CERO'), 'raros: cantidad 0 no aparece')
  ok(r2.colocadas.filter((b) => b.sku === 'OK').length === 2, 'raros: OK colocadas')
  const p = probarCajaExtra(CAMIONETA, [], raro[0])
  ok(!p.cabe && p.motivo === 'espacio', 'raros: probar una caja más grande que el contenedor → espacio')
  // mismo sku en dos renglones → keys únicas y no_colocadas agregadas
  const dup = [
    { sku: 'D', largo_cm: 100, ancho_cm: 85, alto_cm: 80, peso_kg: 5, cantidad: 10, apilable: true, max_apilado: 2 },
    { sku: 'D', largo_cm: 100, ancho_cm: 85, alto_cm: 80, peso_kg: 5, cantidad: 10, apilable: true, max_apilado: 2 },
  ]
  const r3 = empacar(CAMIONETA, dup)
  verificar('duplicado', CAMIONETA, dup, r3)
  ok(r3.no_colocadas.length === 1 && r3.no_colocadas[0].cantidad === 20 - r3.colocadas.length, 'duplicado: no_colocadas agregadas por sku')
}

/* ───────────── 8. Rendimiento ───────────── */
seccion('Rendimiento (400 cajas)')
{
  const items = itemsAleatorios(777, 12, 400)
  const grande = { largo_cm: 1360, ancho_cm: 248, alto_cm: 270, capacidad_kg: 30000 } // caja de tráiler: caben las 400
  let t0 = performance.now()
  const frio = empacar(grande, items)
  const tFrio = performance.now() - t0
  verificar('rendimiento', grande, items, frio)
  const N = 20
  t0 = performance.now()
  for (let i = 0; i < N; i++) empacar(grande, items)
  const tProm = (performance.now() - t0) / N
  t0 = performance.now()
  const pe = probarCajaExtra(grande, items, { ...items[0], cantidad: 1 })
  const tProbar = performance.now() - t0
  t0 = performance.now()
  const llenoCamion = empacar(CAMION, items)
  const tCamion = performance.now() - t0
  const muchos = itemsAleatorios(99, 6, 1500)
  t0 = performance.now()
  const rMuchos = empacar({ ...grande, capacidad_kg: 1e9 }, muchos)
  const tMuchos = performance.now() - t0
  console.log(`  400 cajas (tráiler): primera ${tFrio.toFixed(1)} ms · promedio ${tProm.toFixed(1)} ms · colocadas ${frio.colocadas.length} · vol ${frio.pct_volumen} %`)
  console.log(`  probarCajaExtra (400 + ${pe.adicionales_max} adicionales): ${tProbar.toFixed(1)} ms`)
  console.log(`  400 cajas en camión de 620 cm: ${tCamion.toFixed(1)} ms · colocadas ${llenoCamion.colocadas.length} · vol ${llenoCamion.pct_volumen} %`)
  console.log(`  1500 cajas: ${tMuchos.toFixed(1)} ms · colocadas ${rMuchos.colocadas.length} · vol ${rMuchos.pct_volumen} %`)
  ok(tFrio < 60, `rendimiento: primera llamada ${tFrio.toFixed(1)} ms (≥ 60)`)
  ok(tProm < 60, `rendimiento: promedio ${tProm.toFixed(1)} ms (≥ 60)`)
  ok(tProbar < 120, `rendimiento: probarCajaExtra ${tProbar.toFixed(1)} ms`)
}

/* ───────────── 9. Aprovechamiento (informativo + mínimo) ───────────── */
seccion('Aprovechamiento')
{
  const casos = [
    ['camión, 1 tipo 50×40×30', CAMION, [{ sku: 'U', largo_cm: 50, ancho_cm: 40, alto_cm: 30, peso_kg: 5, cantidad: 2000, apilable: true, max_apilado: 8 }]],
    ['camioneta, 3 tipos', CAMIONETA, [
      { sku: 'A', largo_cm: 40, ancho_cm: 30, alto_cm: 25, peso_kg: 12, cantidad: 300, apilable: true, max_apilado: 6 },
      { sku: 'B', largo_cm: 30, ancho_cm: 20, alto_cm: 20, peso_kg: 6, cantidad: 300, apilable: true, max_apilado: 8 },
      { sku: 'C', largo_cm: 20, ancho_cm: 20, alto_cm: 15, peso_kg: 2, cantidad: 300, apilable: true, max_apilado: 10 },
    ]],
  ]
  for (const [nombre, c, items] of casos) {
    const t0 = performance.now()
    const r = empacar({ ...c, capacidad_kg: 1e9 }, items)
    const dt = performance.now() - t0
    verificar(nombre, { ...c, capacidad_kg: 1e9 }, items, r)
    console.log(`  ${nombre}: ${r.colocadas.length} cajas · ${r.pct_volumen} % del volumen · ${dt.toFixed(1)} ms`)
    ok(r.pct_volumen >= 75, `${nombre}: aprovechamiento bajo (${r.pct_volumen} %)`)
  }
}

console.log(fallas ? `\n✗ ${fallas} de ${pruebas} verificaciones fallaron` : `\n✓ ${pruebas} verificaciones OK`)
process.exit(fallas ? 1 : 0)
