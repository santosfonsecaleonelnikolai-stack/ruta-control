// CONTRATO del motor de acomodo de carga (TypeScript puro, sin dependencias). Lo implementa un agente; los tipos NO cambian.
// Unidades: centímetros y kilogramos.
// Ejes del contenedor (caja de carga): x = largo, desde la pared frontal (junto a la cabina) hacia las puertas;
// y = alto, desde el piso; z = ancho, desde la pared izquierda (lado del conductor) hacia la derecha.
export interface Contenedor { largo_cm: number; ancho_cm: number; alto_cm: number; capacidad_kg: number }

export interface ItemEmpaque {
  sku: string
  descripcion?: string
  largo_cm: number
  ancho_cm: number
  alto_cm: number
  /** peso POR CAJA */
  peso_kg: number
  cantidad: number
  apilable: boolean
  /** máximo de cajas en una columna */
  max_apilado: number
  color?: string | null
}

export interface CajaColocada {
  key: string
  sku: string
  /** esquina mínima (cm) */
  x: number
  y: number
  z: number
  /** dimensiones tal como quedó colocada: l sobre x, a sobre z, h sobre y */
  l: number
  a: number
  h: number
  peso_kg: number
  color: string
  /** girada 90° sobre el piso */
  rotada: boolean
}

export interface ResultadoEmpaque {
  colocadas: CajaColocada[]
  no_colocadas: { sku: string; cantidad: number }[]
  peso_kg: number
  volumen_m3: number
  pct_peso: number
  pct_volumen: number
  excede_peso: boolean
  /** centro de gravedad de la carga colocada (cm) */
  centro_gravedad: { x: number; y: number; z: number } | null
  /** kg por tramo a lo largo del contenedor (10 tramos, del frente a las puertas) */
  distribucion: number[]
}

export interface PruebaCaja {
  cabe: boolean
  motivo: 'peso' | 'espacio' | null
  /** dónde quedaría la caja de prueba (si cabe) */
  caja: CajaColocada | null
  /** cuántas cajas más de ese mismo producto caben (por espacio y por peso) */
  adicionales_max: number
}

/*
 * ═══════════════════════════════ ALGORITMO ═══════════════════════════════
 * Heurística de PUNTOS EXTREMOS con gravedad, construyendo "paredes" del frente (cabina) hacia las puertas.
 *
 *  1. Cada renglón se normaliza a un TIPO de caja. Orden de carga (determinista): más pesada primero → apilables
 *     antes que no apilables → mayor volumen → sku → posición en la lista. Así las pesadas quedan abajo y al frente.
 *  2. Orientaciones: tal cual (largo sobre x) o girada 90° sobre el piso (ancho sobre x). Nunca se voltea de canto.
 *     Se prefiere la que mejor llena la planta en rejilla (cuántas caben a lo ancho × a lo largo); empate → pared
 *     más delgada (menor largo sobre x) → sin girar.
 *  3. Puntos extremos ordenados por (x, y, z): la primera posición factible gana, es decir, se llena la pared del
 *     frente a lo ancho y luego hacia arriba, y después se avanza hacia las puertas. Al colocar una caja nacen hasta
 *     5 puntos: delante (+x), a la derecha (+z), sus proyecciones contra la pared o caja más cercana (−z / −x) y
 *     arriba (si la columna admite más). Todo punto "cae" por gravedad hasta el piso o la caja de abajo.
 *  4. Una posición es factible si: cabe dentro del contenedor; no traslapa ninguna caja; si no está en el piso, su
 *     base queda 100 % apoyada sobre tapas a esa misma altura; ninguna caja de abajo es no apilable ni más ligera
 *     (nada pesado sobre algo ligero); y la columna no rebasa max_apilado. "Columna" = cualquier cadena de cajas
 *     una sobre otra: su número de cajas ≤ el menor max_apilado de las cajas de la cadena.
 *  5. Peso: no se coloca una caja si haría pasar el peso colocado de capacidad_kg (va a no_colocadas).
 *  6. Rendimiento: rejilla espacial en planta (x, z) para las consultas de traslape/apoyo, y cada punto se marca
 *     "muerto" para el tipo que no cupo ahí (el espacio libre sólo se reduce), de modo que cada punto se evalúa
 *     a lo más una vez por tipo. Si una caja de un tipo no cabe, las demás de ese tipo tampoco: se cortan de una vez.
 *
 * Semántica del resultado:
 *  - peso_kg / pct_peso / excede_peso: peso de TODA la carga pedida (colocada o no) contra capacidad_kg, igual que
 *    los totales del plan; excede_peso = la carga pedida rebasa lo que aguanta la unidad.
 *  - volumen_m3 / pct_volumen / centro_gravedad / distribucion: sólo de las cajas colocadas (lo que va arriba).
 *  - key: `${sku}#n` (n = 1, 2, … por sku en el orden de colocación); la caja de prueba es `${sku}#prueba`.
 *  - color: el del item si trae; si no, uno estable por sku de una paleta cartón/gris cálido (ninguno verde).
 */

const EPS = 1e-6
const TOPE_ADICIONALES = 999
const TRAMOS = 10

/** Paleta estable de tonos cartón y grises cálidos (en todos R ≥ G ≥ B: ninguno es verde). */
const PALETA: readonly string[] = [
  '#C9A27E', '#B58B62', '#D8BC94', '#A07A55', '#E2CDAA', '#8F7D6B',
  '#B9AE9F', '#C79A6B', '#9E8F80', '#D4B48C', '#7F6A57', '#CDBFAE',
]

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}
/** Fija coordenadas a 1e-4 cm para que sumas de flotantes no generen puntos "casi iguales". */
const fijar = (v: number): number => Math.round(v * 1e4) / 1e4
const redondear = (v: number, dec: number): number => {
  const f = 10 ** dec
  return Math.round(v * f) / f
}

/** Color estable por sku (FNV-1a sobre el texto → paleta cartón/gris cálido). */
export function colorDeSku(sku: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < sku.length; i++) {
    h ^= sku.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return PALETA[(h >>> 0) % PALETA.length]
}

/* ─────────────────────────────── Estructuras internas ─────────────────────────────── */

interface Orientacion { l: number; a: number; rotada: boolean }

interface Tipo {
  id: number
  indice: number
  sku: string
  h: number
  peso: number
  apilable: boolean
  maxAp: number
  color: string
  cantidad: number
  volumen: number
  /** orientaciones que caben en la planta del contenedor, en orden de preferencia */
  orientaciones: Orientacion[]
}

interface Punto { x: number; y: number; z: number; vivo: boolean; muerto: number }

interface Ranura { x: number; y: number; z: number; o: Orientacion; nivel: number; limite: number }

interface Estado {
  L: number; W: number; H: number
  // rejilla espacial en planta
  gx: number; gz: number; cx: number; cz: number; celdas: number[][]
  // cajas colocadas (estructura de arreglos)
  bx: number[]; by: number[]; bz: number[]; bl: number[]; bh: number[]; ba: number[]
  bpeso: number[]; bnivel: number[]; blimite: number[]; bapil: boolean[]
  marca: number[]; sello: number; buf: number[]
  // puntos extremos ordenados por (x, y, z)
  puntos: Punto[]; claves: Set<string>; cursor: number; tipoCursor: number; caidos: number
  pesoColocado: number
}

function crearTipo(id: number, indice: number, it: ItemEmpaque, L: number, W: number, H: number): Tipo {
  const largo = num(it?.largo_cm)
  const ancho = num(it?.ancho_cm)
  const h = num(it?.alto_cm)
  const sku = String(it?.sku ?? '')
  const valido = largo > 0 && ancho > 0 && h > 0 && h <= H + EPS
  const orientaciones: Orientacion[] = []
  if (valido) {
    const opciones: Orientacion[] = [{ l: largo, a: ancho, rotada: false }]
    if (Math.abs(largo - ancho) > EPS) opciones.push({ l: ancho, a: largo, rotada: true })
    for (const o of opciones) if (o.l <= L + EPS && o.a <= W + EPS) orientaciones.push(o)
    const llenado = (o: Orientacion) =>
      ((Math.floor((W + EPS) / o.a) * o.a) / W) * ((Math.floor((L + EPS) / o.l) * o.l) / L)
    orientaciones.sort((p, q) => {
      const d = llenado(q) - llenado(p)
      if (Math.abs(d) > 1e-9) return d
      if (Math.abs(p.l - q.l) > EPS) return p.l - q.l
      return Number(p.rotada) - Number(q.rotada)
    })
  }
  const crudo = it?.max_apilado as unknown
  const maxAp = crudo == null || !Number.isFinite(Number(crudo)) ? 999 : Math.max(1, Math.floor(Number(crudo)))
  const colorItem = typeof it?.color === 'string' && it.color.trim() ? it.color.trim() : null
  return {
    id, indice, sku, h,
    peso: Math.max(0, num(it?.peso_kg)),
    apilable: it?.apilable !== false,
    maxAp,
    color: colorItem ?? colorDeSku(sku),
    cantidad: Math.max(0, Math.floor(num(it?.cantidad))),
    volumen: largo * ancho * h,
    orientaciones,
  }
}

function compararTipos(p: Tipo, q: Tipo): number {
  if (Math.abs(q.peso - p.peso) > EPS) return q.peso - p.peso
  if (p.apilable !== q.apilable) return p.apilable ? -1 : 1
  if (Math.abs(q.volumen - p.volumen) > EPS) return q.volumen - p.volumen
  if (p.sku !== q.sku) return p.sku < q.sku ? -1 : 1
  return p.indice - q.indice
}

function nuevoEstado(L: number, W: number, H: number, tipos: Tipo[]): Estado {
  // celda de la rejilla ≈ huella típica de las cajas (sólo acelera; no cambia el resultado)
  let suma = 0
  let n = 0
  for (const t of tipos) {
    if (!t.orientaciones.length || t.cantidad <= 0) continue
    const o = t.orientaciones[0]
    suma += ((o.l + o.a) / 2) * t.cantidad
    n += t.cantidad
  }
  const celda = Math.max(10, n ? suma / n : 50)
  const gx = L > 0 ? Math.max(1, Math.min(64, Math.ceil(L / celda))) : 1
  const gz = W > 0 ? Math.max(1, Math.min(16, Math.ceil(W / celda))) : 1
  const e: Estado = {
    L, W, H,
    gx, gz, cx: L > 0 ? L / gx : 1, cz: W > 0 ? W / gz : 1,
    celdas: Array.from({ length: gx * gz }, () => [] as number[]),
    bx: [], by: [], bz: [], bl: [], bh: [], ba: [], bpeso: [], bnivel: [], blimite: [], bapil: [],
    marca: [], sello: 0, buf: [],
    puntos: [], claves: new Set(), cursor: 0, tipoCursor: -1, caidos: 0,
    pesoColocado: 0,
  }
  agregarPunto(e, 0, 0, 0)
  return e
}

const celdaX = (e: Estado, v: number): number => Math.min(e.gx - 1, Math.max(0, Math.floor(v / e.cx)))
const celdaZ = (e: Estado, v: number): number => Math.min(e.gz - 1, Math.max(0, Math.floor(v / e.cz)))

/** Cajas registradas en las celdas que tocan el rectángulo [x0, x1] × [z0, z1] (sin repetir). Deja los ids en e.buf. */
function candidatos(e: Estado, x0: number, x1: number, z0: number, z1: number): number {
  const ix0 = celdaX(e, x0)
  const ix1 = Math.max(ix0, celdaX(e, x1))
  const iz0 = celdaZ(e, z0)
  const iz1 = Math.max(iz0, celdaZ(e, z1))
  const sello = ++e.sello
  const buf = e.buf
  const marca = e.marca
  let n = 0
  for (let ix = ix0; ix <= ix1; ix++) {
    const base = ix * e.gz
    for (let iz = iz0; iz <= iz1; iz++) {
      const celda = e.celdas[base + iz]
      for (let k = 0; k < celda.length; k++) {
        const id = celda[k]
        if (marca[id] !== sello) {
          marca[id] = sello
          buf[n++] = id
        }
      }
    }
  }
  return n
}

/** ¿Puede ir una caja del tipo t, orientación o, con esquina mínima en (x, y, z)? */
function evaluar(e: Estado, t: Tipo, o: Orientacion, x: number, y: number, z: number): Ranura | null {
  const x1 = x + o.l
  const z1 = z + o.a
  const y1 = y + t.h
  if (x1 > e.L + EPS || z1 > e.W + EPS || y1 > e.H + EPS) return null
  const n = candidatos(e, x, x1 - EPS, z, z1 - EPS)
  const enPiso = y <= EPS
  let area = 0
  let nivel = 1
  let limite = t.maxAp
  for (let k = 0; k < n; k++) {
    const id = e.buf[k]
    const bx = e.bx[id]
    const bz = e.bz[id]
    const bx1 = bx + e.bl[id]
    const bz1 = bz + e.ba[id]
    if (bx >= x1 - EPS || bx1 <= x + EPS || bz >= z1 - EPS || bz1 <= z + EPS) continue // sin traslape en planta
    const by = e.by[id]
    const by1 = by + e.bh[id]
    if (by < y1 - EPS && by1 > y + EPS) return null // traslape
    if (!enPiso && Math.abs(by1 - y) <= EPS) {
      // caja de apoyo
      if (!e.bapil[id] || t.peso > e.bpeso[id] + EPS) return null
      area += (Math.min(x1, bx1) - Math.max(x, bx)) * (Math.min(z1, bz1) - Math.max(z, bz))
      if (e.bnivel[id] + 1 > nivel) nivel = e.bnivel[id] + 1
      if (e.blimite[id] < limite) limite = e.blimite[id]
    }
  }
  if (!enPiso) {
    const base = o.l * o.a
    if (area < base * (1 - 1e-6) - EPS) return null // apoyo incompleto
    if (nivel > limite) return null // la columna rebasaría max_apilado
  }
  return { x, y, z, o, nivel, limite }
}

/** Altura a la que cae un punto (tapa más alta debajo de él, o el piso); −1 si el punto quedó dentro de una caja. */
function alturaApoyo(e: Estado, px: number, py: number, pz: number): number {
  const n = candidatos(e, px, px, pz, pz)
  let g = 0
  for (let k = 0; k < n; k++) {
    const id = e.buf[k]
    const bx = e.bx[id]
    const bz = e.bz[id]
    if (!(bx <= px + EPS && px < bx + e.bl[id] - EPS && bz <= pz + EPS && pz < bz + e.ba[id] - EPS)) continue
    const by = e.by[id]
    const by1 = by + e.bh[id]
    if (by <= py + EPS && py < by1 - EPS) return -1
    if (by1 <= py + EPS && by1 > g) g = by1
  }
  return g
}

/** Proyección de un punto hacia la pared izquierda (−z): se detiene en la primera caja o en z = 0. */
function proyZ(e: Estado, px: number, py: number, pz: number): number {
  if (pz <= EPS) return 0
  const n = candidatos(e, px, px, 0, pz)
  let r = 0
  for (let k = 0; k < n; k++) {
    const id = e.buf[k]
    const bx = e.bx[id]
    const by = e.by[id]
    if (!(bx <= px + EPS && px < bx + e.bl[id] - EPS && by <= py + EPS && py < by + e.bh[id] - EPS)) continue
    const bz1 = e.bz[id] + e.ba[id]
    if (bz1 <= pz + EPS && bz1 > r) r = bz1
  }
  return r
}

/** Proyección de un punto hacia la cabina (−x): se detiene en la primera caja o en x = 0. */
function proyX(e: Estado, px: number, py: number, pz: number): number {
  if (px <= EPS) return 0
  const n = candidatos(e, 0, px, pz, pz)
  let r = 0
  for (let k = 0; k < n; k++) {
    const id = e.buf[k]
    const bz = e.bz[id]
    const by = e.by[id]
    if (!(bz <= pz + EPS && pz < bz + e.ba[id] - EPS && by <= py + EPS && py < by + e.bh[id] - EPS)) continue
    const bx1 = e.bx[id] + e.bl[id]
    if (bx1 <= px + EPS && bx1 > r) r = bx1
  }
  return r
}

function agregarPunto(e: Estado, x0: number, y0: number, z0: number): void {
  const x = fijar(x0)
  const y = fijar(y0)
  const z = fijar(z0)
  if (x >= e.L - EPS || y >= e.H - EPS || z >= e.W - EPS) return
  const clave = `${x}|${y}|${z}`
  if (e.claves.has(clave)) return
  e.claves.add(clave)
  const ps = e.puntos
  let lo = 0
  let hi = ps.length
  while (lo < hi) {
    const m = (lo + hi) >>> 1
    const p = ps[m]
    const antes = p.x < x || (p.x === x && (p.y < y || (p.y === y && p.z < z)))
    if (antes) lo = m + 1
    else hi = m
  }
  ps.splice(lo, 0, { x, y, z, vivo: true, muerto: -1 })
  if (lo < e.cursor) e.cursor = lo
}

/** Agrega el punto después de dejarlo caer por gravedad (descarta los que quedan dentro de una caja). */
function puntoConGravedad(e: Estado, px: number, py: number, pz: number): void {
  if (px >= e.L - EPS || pz >= e.W - EPS || py >= e.H - EPS) return
  const g = alturaApoyo(e, px, py, pz)
  if (g < 0) return
  agregarPunto(e, px, g, pz)
}

/** Primera posición factible (orden x, y, z) para una caja del tipo t, o null si ya no cabe. */
function buscar(e: Estado, t: Tipo): Ranura | null {
  if (!t.orientaciones.length) return null
  if (e.tipoCursor !== t.id) {
    e.tipoCursor = t.id
    e.cursor = 0
  }
  const ps = e.puntos
  for (let i = e.cursor; i < ps.length; i++) {
    const p = ps[i]
    if (p.vivo && p.muerto !== t.id) {
      for (const o of t.orientaciones) {
        const r = evaluar(e, t, o, p.x, p.y, p.z)
        if (r) {
          e.cursor = i
          return r
        }
      }
      p.muerto = t.id // el espacio libre sólo se reduce: este punto ya no sirve para este tipo
    }
    e.cursor = i + 1
  }
  return null
}

function colocar(e: Estado, t: Tipo, r: Ranura): void {
  const id = e.bx.length
  const { x, y, z } = r
  const l = r.o.l
  const a = r.o.a
  const h = t.h
  e.bx.push(x); e.by.push(y); e.bz.push(z); e.bl.push(l); e.bh.push(h); e.ba.push(a)
  e.bpeso.push(t.peso); e.bnivel.push(r.nivel); e.blimite.push(r.limite); e.bapil.push(t.apilable)
  e.marca.push(0)
  e.pesoColocado += t.peso
  const x1 = x + l
  const y1 = y + h
  const z1 = z + a
  // registrar en la rejilla
  const ix0 = celdaX(e, x)
  const ix1 = Math.max(ix0, celdaX(e, x1 - EPS))
  const iz0 = celdaZ(e, z)
  const iz1 = Math.max(iz0, celdaZ(e, z1 - EPS))
  for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) e.celdas[ix * e.gz + iz].push(id)
  // matar los puntos que quedaron dentro de la caja
  const ps = e.puntos
  let lo = 0
  let hi = ps.length
  while (lo < hi) {
    const m = (lo + hi) >>> 1
    if (ps[m].x < x - EPS) lo = m + 1
    else hi = m
  }
  for (let i = lo; i < ps.length; i++) {
    const p = ps[i]
    if (p.x >= x1 - EPS) break
    if (p.vivo && p.y >= y - EPS && p.y < y1 - EPS && p.z >= z - EPS && p.z < z1 - EPS) {
      p.vivo = false
      e.caidos++
    }
  }
  if (e.caidos > 256 && e.caidos * 2 > ps.length) {
    e.puntos = ps.filter((p) => p.vivo)
    e.caidos = 0
    e.cursor = 0
  }
  // nuevos puntos extremos
  puntoConGravedad(e, x1, y, z) // delante (hacia las puertas)
  const yd = alturaApoyo(e, x1, y, z)
  if (yd >= 0) puntoConGravedad(e, x1, yd, proyZ(e, x1, yd, z))
  puntoConGravedad(e, x, y, z1) // a la derecha
  const yr = alturaApoyo(e, x, y, z1)
  if (yr >= 0) puntoConGravedad(e, proyX(e, x, yr, z1), yr, z1)
  if (t.apilable && r.nivel < r.limite) puntoConGravedad(e, x, y1, z) // arriba
}

function cajaDe(t: Tipo, r: Ranura, key: string): CajaColocada {
  return {
    key, sku: t.sku, x: r.x, y: r.y, z: r.z, l: r.o.l, a: r.o.a, h: t.h,
    peso_kg: t.peso, color: t.color, rotada: r.o.rotada,
  }
}

interface Preparado {
  e: Estado
  cap: number
  tolKg: number
  pesoTotal: number
  tipos: Tipo[]
  cajas: CajaColocada[]
  noCol: Map<string, number>
  skus: string[]
}

function preparar(c: Contenedor, items: ItemEmpaque[]): Preparado {
  const L = num(c?.largo_cm)
  const W = num(c?.ancho_cm)
  const H = num(c?.alto_cm)
  const capN = Number(c?.capacidad_kg)
  const cap = Number.isFinite(capN) && capN >= 0 ? capN : Infinity
  const tolKg = Number.isFinite(cap) ? Math.max(1e-6, cap * 1e-9) : 0
  const lista = Array.isArray(items) ? items : []
  const tipos = lista.map((it, i) => crearTipo(i, i, it, L, W, H))
  const skus: string[] = []
  const vistos = new Set<string>()
  let pesoTotal = 0
  for (const t of tipos) {
    if (!vistos.has(t.sku)) {
      vistos.add(t.sku)
      skus.push(t.sku)
    }
    pesoTotal += t.peso * t.cantidad
  }
  const e = nuevoEstado(L, W, H, tipos)
  const cajas: CajaColocada[] = []
  const noCol = new Map<string, number>()
  const contador = new Map<string, number>()
  for (const t of tipos.slice().sort(compararTipos)) {
    for (let k = 0; k < t.cantidad; k++) {
      // por peso o por espacio: si una no entra, las demás iguales tampoco
      const r = e.pesoColocado + t.peso <= cap + tolKg ? buscar(e, t) : null
      if (!r) {
        noCol.set(t.sku, (noCol.get(t.sku) ?? 0) + (t.cantidad - k))
        break
      }
      colocar(e, t, r)
      const n = (contador.get(t.sku) ?? 0) + 1
      contador.set(t.sku, n)
      cajas.push(cajaDe(t, r, `${t.sku}#${n}`))
    }
  }
  return { e, cap, tolKg, pesoTotal, tipos, cajas, noCol, skus }
}

/* ─────────────────────────────── API pública ─────────────────────────────── */

/** Acomoda todas las cajas (determinista). */
export function empacar(c: Contenedor, items: ItemEmpaque[]): ResultadoEmpaque {
  const p = preparar(c, items)
  const { e, cajas, cap } = p
  let vol = 0
  let pesoCol = 0
  let sx = 0
  let sy = 0
  let sz = 0
  let ux = 0
  let uy = 0
  let uz = 0
  const dist: number[] = Array(TRAMOS).fill(0)
  const tramo = e.L / TRAMOS
  for (const b of cajas) {
    vol += b.l * b.a * b.h
    pesoCol += b.peso_kg
    const mx = b.x + b.l / 2
    const my = b.y + b.h / 2
    const mz = b.z + b.a / 2
    sx += mx * b.peso_kg; sy += my * b.peso_kg; sz += mz * b.peso_kg
    ux += mx; uy += my; uz += mz
    if (tramo > 0 && b.peso_kg > 0) {
      const k0 = Math.min(TRAMOS - 1, Math.max(0, Math.floor(b.x / tramo)))
      const k1 = Math.min(TRAMOS - 1, Math.max(k0, Math.floor((b.x + b.l - EPS) / tramo)))
      for (let k = k0; k <= k1; k++) {
        const ov = Math.min(b.x + b.l, (k + 1) * tramo) - Math.max(b.x, k * tramo)
        if (ov > 0) dist[k] += (b.peso_kg * ov) / b.l
      }
    }
  }
  let centro: ResultadoEmpaque['centro_gravedad'] = null
  if (cajas.length) {
    centro = pesoCol > EPS
      ? { x: redondear(sx / pesoCol, 1), y: redondear(sy / pesoCol, 1), z: redondear(sz / pesoCol, 1) }
      : { x: redondear(ux / cajas.length, 1), y: redondear(uy / cajas.length, 1), z: redondear(uz / cajas.length, 1) }
  }
  const volCont = e.L * e.W * e.H
  return {
    colocadas: cajas,
    no_colocadas: p.skus.filter((s) => (p.noCol.get(s) ?? 0) > 0).map((s) => ({ sku: s, cantidad: p.noCol.get(s) ?? 0 })),
    peso_kg: redondear(p.pesoTotal, 3),
    volumen_m3: redondear(vol / 1e6, 4),
    pct_peso: Number.isFinite(cap) && cap > 0 ? redondear((p.pesoTotal / cap) * 100, 2) : 0,
    pct_volumen: volCont > 0 ? redondear((vol / volCont) * 100, 2) : 0,
    excede_peso: p.pesoTotal > cap + p.tolKg,
    centro_gravedad: centro,
    distribucion: dist.map((v) => redondear(v, 3)),
  }
}

/** ¿Cabe una caja más de `extra` además de `items`? (extra.cantidad se ignora: se prueba 1). */
export function probarCajaExtra(c: Contenedor, items: ItemEmpaque[], extra: ItemEmpaque): PruebaCaja {
  const p = preparar(c, items)
  const { e } = p
  const t = crearTipo(p.tipos.length, p.tipos.length, { ...extra, cantidad: 1 }, e.L, e.W, e.H)
  const libreKg = p.cap - p.pesoTotal // la carga pedida completa cuenta, aunque no haya cabido toda
  if (t.peso > libreKg + p.tolKg) return { cabe: false, motivo: 'peso', caja: null, adicionales_max: 0 }
  const r = buscar(e, t)
  if (!r) return { cabe: false, motivo: 'espacio', caja: null, adicionales_max: 0 }
  const caja = cajaDe(t, r, `${t.sku}#prueba`)
  colocar(e, t, r)
  // más cajas iguales sobre el mismo acomodo (incremental: cada punto se evalúa a lo más una vez para este tipo)
  const porPeso = t.peso > 0 ? Math.floor((libreKg + p.tolKg) / t.peso) : Infinity
  const tope = Math.min(TOPE_ADICIONALES, porPeso)
  let n = 1
  while (n < tope) {
    const r2 = buscar(e, t)
    if (!r2) break
    colocar(e, t, r2)
    n++
  }
  return { cabe: true, motivo: null, caja, adicionales_max: n }
}
