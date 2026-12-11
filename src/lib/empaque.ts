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
 *  3. Puntos extremos ordenados por (x, y, z) —modo "paredes"—: la primera posición factible gana, es decir, se
 *     llena la pared del frente a lo ancho y luego hacia arriba, y después se avanza hacia las puertas. Al colocar
 *     una caja nacen hasta 5 puntos: delante (+x), a la derecha (+z), sus proyecciones contra la pared o caja más
 *     cercana (−z / −x) y arriba (si la columna admite más). Todo punto "cae" por gravedad hasta el piso o la caja
 *     de abajo. Si en modo "paredes" alguna caja se queda sin lugar por ESPACIO, se repite todo el acomodo en modo
 *     "capas" (puntos ordenados por (y, x, z): primero todo el piso, luego la siguiente capa) y se queda el que deje
 *     menos cajas fuera (empate → más volumen → "paredes"). Así entran los "puentes" (una caja ancha sobre dos
 *     angostas lado a lado) que el modo "paredes" no ve porque apila antes de cubrir el piso.
 *  4. Una posición es factible si: cabe dentro del contenedor; no traslapa ninguna caja; si no está en el piso, su
 *     base queda 100 % apoyada sobre tapas a esa misma altura; ninguna caja de abajo es no apilable ni más ligera
 *     (nada pesado sobre algo ligero); y la columna no rebasa max_apilado. "Columna" = cualquier cadena de cajas
 *     una sobre otra: su número de cajas ≤ el menor max_apilado de las cajas APILABLES de la cadena. Una caja no
 *     apilable sólo impide que se ponga algo encima de ella: su propio max_apilado no limita la columna sobre la que
 *     se pone (un producto frágil sí puede ir arriba de otro apilable, nunca debajo).
 *     max_apilado: null / no numérico = sin límite (999); 0 o negativo = 1. Es el ÚNICO límite de compresión que
 *     aplica el motor, junto con "nada más pesado encima de algo más ligero": no se suma el peso acumulado sobre
 *     cada caja.
 *  5. Peso: no se coloca una caja si haría pasar el peso colocado de capacidad_kg (va a no_colocadas).
 *     capacidad_kg ausente, negativa o no numérica se toma como 0 (sin capacidad registrada): nada con peso se
 *     coloca y excede_peso = true si la carga pesa algo. Nunca se toma como "ilimitada".
 *  6. Balance lateral: al terminar, cada "rebanada" del largo (grupo de cajas cuyos tramos en x se enciman; nada se
 *     apoya entre rebanadas distintas) se desplaza en z, completa, para llevar su centro de gravedad al eje del
 *     contenedor sin salirse de las paredes. Las filas incompletas ya no quedan cargadas al lado del conductor.
 *     El balance a LO LARGO no se optimiza (las pesadas van al frente a propósito): la UI debe avisar con
 *     centro_gravedad.x / distribucion si el peso se concentra en un extremo.
 *  7. Precisión: los puntos guardan la coordenada EXACTA de la cara que los genera (sin redondear), así que una
 *     caja vecina nunca queda "dentro" de la anterior por redondeo, aunque las medidas traigan muchos decimales.
 *     Sólo la clave para no repetir puntos se redondea a 1e-7 cm.
 *  8. Rendimiento: rejilla espacial en planta (x, z) para las consultas de traslape/apoyo. Cada punto se marca
 *     "muerto" para la FORMA de caja que no cupo ahí (forma = medidas + peso + apilable + max_apilado; varios SKU
 *     con la misma forma comparten la marca). Además, cuando una caja choca o se sale del contenedor en un punto, se
 *     anota esa medida en el punto: cualquier caja igual o más grande en las tres medidas tampoco cabe ahí (el
 *     espacio libre sólo se reduce), y si ninguna de las cajas que faltan por acomodar es más chica, el punto se
 *     descarta para siempre. Si una caja de un tipo no cabe, las demás de ese tipo tampoco: se cortan de una vez.
 *
 * Semántica del resultado:
 *  - peso_kg / pct_peso / excede_peso: peso de TODA la carga pedida (colocada o no) contra capacidad_kg, igual que
 *    los totales del plan; excede_peso = la carga pedida rebasa lo que aguanta la unidad.
 *  - volumen_m3 / pct_volumen / centro_gravedad / distribucion: sólo de las cajas colocadas (lo que va arriba).
 *    OJO: si hay no_colocadas, sum(distribucion) = peso COLOCADO (= suma de colocadas[].peso_kg) ≠ peso_kg. Una
 *    vista 3D que sólo dibuja lo colocado debe rotular peso_kg como "pedido" o mostrar el peso colocado aparte.
 *  - key: `${sku}#n` (n = 1, 2, … por sku en el orden de colocación); la caja de prueba es `${sku}#prueba`.
 *  - color: el del item si trae; si no, uno estable por sku de una paleta cartón/gris cálido (ninguno verde).
 *
 * probarCajaExtra(c, items, extra) usa el MISMO motor, así que siempre coincide con empacar():
 *  - cabe ⇔ empacar(c, items) acomoda TODO y empacar(c, [...items, {...extra, cantidad: 1}]) también acomoda todo.
 *    Si la carga pedida ya deja cajas fuera, la respuesta es "no cabe" (no se le "presta" a la caja de prueba un
 *    hueco que le falta a la carga original).
 *  - motivo 'peso' ⇔ la carga pedida más esta caja (si pesa algo) rebasa capacidad_kg, o la carga pedida sola ya la
 *    rebasa; en otro caso 'espacio'.
 *  - caja: un hueco libre DENTRO del acomodo que devuelve empacar(c, items) (lo que se ve en pantalla), para dibujar
 *    la caja fantasma sin chocar con nada. Si no hay hueco sin reacomodar pero el reacomodo completo sí la mete,
 *    es la posición que tendría en ese reacomodo (empacar con la caja extra).
 *  - adicionales_max: el mayor k (≤ 999) tal que empacar(c, items + k cajas de extra) acomoda todo; con k + 1 ya
 *    queda algo fuera (por espacio o por peso), salvo que k = 999 (tope). Incluye la caja de prueba.
 */

const EPS = 1e-6
const TOPE_ADICIONALES = 999
const TRAMOS = 10
const SIN_LIMITE = 999

/** Paleta estable de tonos cartón y grises cálidos (en todos R ≥ G ≥ B: ninguno es verde). */
const PALETA: readonly string[] = [
  '#C9A27E', '#B58B62', '#D8BC94', '#A07A55', '#E2CDAA', '#8F7D6B',
  '#B9AE9F', '#C79A6B', '#9E8F80', '#D4B48C', '#7F6A57', '#CDBFAE',
]

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}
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
  /** menor medida sobre x / sobre z entre sus orientaciones (para descartar puntos) */
  minL: number
  minA: number
  /** id de la forma (tipos con la misma forma se comportan igual en la búsqueda) */
  forma: number
  claveForma: string
}

/** Modo de búsqueda: 0 = "paredes" (orden x, y, z); 1 = "capas" (orden y, x, z). */
type Modo = 0 | 1

/**
 * g: umbrales [dx, dz, dy, …] de cajas que estorban en este punto (fallo permanente): una caja (l, a, h) puesta en
 * el punto choca con ese estorbo si l > dx, a > dz y h > dy (dy = −∞: estorbo en el piso de apoyo, p. ej. una caja
 * no apilable debajo).
 */
interface Punto { x: number; y: number; z: number; vivo: boolean; muerto: number; g: number[] | null }

interface Ranura { x: number; y: number; z: number; o: Orientacion; nivel: number; limite: number }

interface Estado {
  L: number; W: number; H: number
  modo: Modo
  // rejilla espacial en planta
  gx: number; gz: number; cx: number; cz: number; celdas: number[][]
  // cajas colocadas (estructura de arreglos)
  bx: number[]; by: number[]; bz: number[]; bl: number[]; bh: number[]; ba: number[]
  bpeso: number[]; bnivel: number[]; blimite: number[]; bapil: boolean[]
  marca: number[]; sello: number; buf: number[]
  // puntos extremos ordenados según el modo
  puntos: Punto[]; claves: Set<string>; cursor: number; formaCursor: number; caidos: number
  pesoColocado: number
  /** medidas mínimas de lo que falta por acomodar (un punto donde ni eso cabe se descarta) */
  restoL: number; restoA: number; restoH: number
  /** motivo del último rechazo de evaluar(): 1 = estorbo permanente (umbrales en rdx/rdz/rdy), 2 = otro */
  fallo: number
  rdx: number; rdz: number; rdy: number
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
  const maxAp = crudo == null || !Number.isFinite(Number(crudo)) ? SIN_LIMITE : Math.max(1, Math.floor(Number(crudo)))
  const colorItem = typeof it?.color === 'string' && it.color.trim() ? it.color.trim() : null
  const peso = Math.max(0, num(it?.peso_kg))
  const apilable = it?.apilable !== false
  let minL = Infinity
  let minA = Infinity
  for (const o of orientaciones) {
    if (o.l < minL) minL = o.l
    if (o.a < minA) minA = o.a
  }
  return {
    id, indice, sku, h, peso, apilable, maxAp,
    color: colorItem ?? colorDeSku(sku),
    cantidad: Math.max(0, Math.floor(num(it?.cantidad))),
    volumen: largo * ancho * h,
    orientaciones, minL, minA,
    forma: -1,
    claveForma: `${orientaciones.map((o) => `${o.l}x${o.a}`).join(',')}|${h}|${peso}|${apilable ? 1 : 0}|${maxAp}`,
  }
}

function compararTipos(p: Tipo, q: Tipo): number {
  if (Math.abs(q.peso - p.peso) > EPS) return q.peso - p.peso
  if (p.apilable !== q.apilable) return p.apilable ? -1 : 1
  if (Math.abs(q.volumen - p.volumen) > EPS) return q.volumen - p.volumen
  if (p.sku !== q.sku) return p.sku < q.sku ? -1 : 1
  return p.indice - q.indice
}

function nuevoEstado(L: number, W: number, H: number, tipos: Tipo[], modo: Modo): Estado {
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
    L, W, H, modo,
    gx, gz, cx: L > 0 ? L / gx : 1, cz: W > 0 ? W / gz : 1,
    celdas: Array.from({ length: gx * gz }, () => [] as number[]),
    bx: [], by: [], bz: [], bl: [], bh: [], ba: [], bpeso: [], bnivel: [], blimite: [], bapil: [],
    marca: [], sello: 0, buf: [],
    puntos: [], claves: new Set(), cursor: 0, formaCursor: -1, caidos: 0,
    pesoColocado: 0,
    restoL: 0, restoA: 0, restoH: 0,
    fallo: 0, rdx: 0, rdz: 0, rdy: 0,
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

/**
 * ¿Puede ir una caja del tipo t, orientación o, con esquina mínima en (x, y, z)? Si no, deja el motivo en e.fallo y,
 * si el estorbo es permanente (pared, caja que traslapa o caja no apilable debajo), sus umbrales en e.rdx/rdz/rdy.
 */
function evaluar(e: Estado, t: Tipo, o: Orientacion, x: number, y: number, z: number): Ranura | null {
  const x1 = x + o.l
  const z1 = z + o.a
  const y1 = y + t.h
  if (x1 > e.L + EPS || z1 > e.W + EPS || y1 > e.H + EPS) {
    e.fallo = 1
    if (x1 > e.L + EPS) { e.rdx = e.L - x; e.rdz = -Infinity; e.rdy = -Infinity }
    else if (z1 > e.W + EPS) { e.rdx = -Infinity; e.rdz = e.W - z; e.rdy = -Infinity }
    else { e.rdx = -Infinity; e.rdz = -Infinity; e.rdy = e.H - y }
    return null
  }
  const n = candidatos(e, x, x1 - EPS, z, z1 - EPS)
  const enPiso = y <= EPS
  let area = 0
  let nivel = 1
  // una caja no apilable va hasta arriba de su columna: su propio max_apilado no limita a las de abajo
  let limite = t.apilable ? t.maxAp : Infinity
  let regla = false // apoyo más ligero (depende del peso: no es permanente)
  let noApil = -1 // caja no apilable debajo (permanente)
  for (let k = 0; k < n; k++) {
    const id = e.buf[k]
    const bx = e.bx[id]
    const bz = e.bz[id]
    const bx1 = bx + e.bl[id]
    const bz1 = bz + e.ba[id]
    if (bx >= x1 - EPS || bx1 <= x + EPS || bz >= z1 - EPS || bz1 <= z + EPS) continue // sin traslape en planta
    const by = e.by[id]
    const by1 = by + e.bh[id]
    if (by < y1 - EPS && by1 > y + EPS) {
      // traslape: choca toda caja con l > bx − x, a > bz − z y h > by − y
      e.fallo = 1
      e.rdx = bx - x; e.rdz = bz - z; e.rdy = by - y
      return null
    }
    if (!enPiso && Math.abs(by1 - y) <= EPS) {
      // caja de apoyo (se sigue revisando: si además algo traslapa, ese fallo es el que se anota)
      if (!e.bapil[id]) {
        if (noApil < 0) noApil = id
        continue
      }
      if (t.peso > e.bpeso[id] + EPS) {
        regla = true
        continue
      }
      area += (Math.min(x1, bx1) - Math.max(x, bx)) * (Math.min(z1, bz1) - Math.max(z, bz))
      if (e.bnivel[id] + 1 > nivel) nivel = e.bnivel[id] + 1
      if (e.blimite[id] < limite) limite = e.blimite[id]
    }
  }
  if (noApil >= 0) {
    // encima de una no apilable: choca toda caja cuya planta la pise, sin importar la altura
    e.fallo = 1
    e.rdx = e.bx[noApil] - x; e.rdz = e.bz[noApil] - z; e.rdy = -Infinity
    return null
  }
  e.fallo = 2
  if (regla) return null
  if (!enPiso) {
    const base = o.l * o.a
    if (area < base * (1 - 1e-6) - EPS) return null // apoyo incompleto (puede completarse después: no es permanente)
    if (nivel > limite) return null // la columna rebasaría max_apilado
  }
  e.fallo = 0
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

/** Clave para no repetir puntos: redondeo a 1e-7 cm (el punto guarda la coordenada exacta). */
const claveCoord = (v: number): number => Math.round(v * 1e7)

function agregarPunto(e: Estado, x: number, y: number, z: number): void {
  if (x >= e.L - EPS || y >= e.H - EPS || z >= e.W - EPS) return
  const clave = `${claveCoord(x)}|${claveCoord(y)}|${claveCoord(z)}`
  if (e.claves.has(clave)) return
  e.claves.add(clave)
  const ps = e.puntos
  const capas = e.modo === 1
  let lo = 0
  let hi = ps.length
  while (lo < hi) {
    const m = (lo + hi) >>> 1
    const p = ps[m]
    const antes = capas
      ? p.y < y || (p.y === y && (p.x < x || (p.x === x && p.z < z)))
      : p.x < x || (p.x === x && (p.y < y || (p.y === y && p.z < z)))
    if (antes) lo = m + 1
    else hi = m
  }
  ps.splice(lo, 0, { x, y, z, vivo: true, muerto: -1, g: null })
  if (lo < e.cursor) e.cursor = lo
}

/** Agrega el punto después de dejarlo caer por gravedad (descarta los que quedan dentro de una caja). */
function puntoConGravedad(e: Estado, px: number, py: number, pz: number): void {
  if (px >= e.L - EPS || pz >= e.W - EPS || py >= e.H - EPS) return
  const g = alturaApoyo(e, px, py, pz)
  if (g < 0) return
  agregarPunto(e, px, g, pz)
}

/** ¿Algún estorbo anotado en el punto choca con una caja (l, a, h)? Entonces no cabe ahí (es permanente). */
function dominado(g: number[], l: number, a: number, h: number): boolean {
  for (let k = 0; k < g.length; k += 3) if (l > g[k] + EPS && a > g[k + 1] + EPS && h > g[k + 2] + EPS) return true
  return false
}

/** Anota un estorbo permanente (umbrales dx, dz, dy) en el punto; si choca con todo lo que falta, descarta el punto. */
function anotarFallo(e: Estado, p: Punto, dx: number, dz: number, dy: number): void {
  if (e.restoL > dx + EPS && e.restoA > dz + EPS && e.restoH > dy + EPS) {
    p.vivo = false
    e.caidos++
    return
  }
  const viejo = p.g
  if (!viejo) {
    p.g = [dx, dz, dy]
    return
  }
  // el nuevo estorbo vuelve redundante a cualquiera con umbrales iguales o mayores
  const g: number[] = []
  for (let k = 0; k < viejo.length; k += 3) {
    if (!(dx <= viejo[k] && dz <= viejo[k + 1] && dy <= viejo[k + 2])) g.push(viejo[k], viejo[k + 1], viejo[k + 2])
  }
  if (g.length >= 18) g.length = 15 // a lo más 6 estorbos por punto
  g.push(dx, dz, dy)
  p.g = g
}

/** Primera posición factible (en el orden del modo) para una caja del tipo t, o null si ya no cabe. */
function buscar(e: Estado, t: Tipo): Ranura | null {
  if (!t.orientaciones.length) return null
  if (e.formaCursor !== t.forma) {
    e.formaCursor = t.forma
    e.cursor = 0
  }
  const ps = e.puntos
  for (let i = e.cursor; i < ps.length; i++) {
    const p = ps[i]
    if (p.vivo && p.muerto !== t.forma) {
      for (const o of t.orientaciones) {
        if (p.g && dominado(p.g, o.l, o.a, t.h)) continue
        const r = evaluar(e, t, o, p.x, p.y, p.z)
        if (r) {
          e.cursor = i
          return r
        }
        if (e.fallo === 1) {
          anotarFallo(e, p, e.rdx, e.rdz, e.rdy)
          if (!p.vivo) break
        }
      }
      p.muerto = t.forma // el espacio libre sólo se reduce: este punto ya no sirve para esta forma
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
  // matar los puntos que quedaron dentro de la caja (búsqueda binaria sobre el primer eje del orden)
  const ps = e.puntos
  const capas = e.modo === 1
  const ini = capas ? y : x
  const fin = capas ? y1 : x1
  let lo = 0
  let hi = ps.length
  while (lo < hi) {
    const m = (lo + hi) >>> 1
    if ((capas ? ps[m].y : ps[m].x) < ini - EPS) lo = m + 1
    else hi = m
  }
  for (let i = lo; i < ps.length; i++) {
    const p = ps[i]
    if ((capas ? p.y : p.x) >= fin - EPS) break
    if (
      p.vivo && p.x >= x - EPS && p.x < x1 - EPS && p.y >= y - EPS && p.y < y1 - EPS && p.z >= z - EPS && p.z < z1 - EPS
    ) {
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

interface Colocacion { t: Tipo; r: Ranura }

interface Corrida {
  modo: Modo
  cajas: CajaColocada[]
  /** mismo índice que cajas: tipo y ranura con que se colocó (para reconstruir el estado) */
  colocaciones: Colocacion[]
  noCol: Map<string, number>
  fuera: number
  /** volumen (cm³) de las cajas que no se colocaron */
  volFuera: number
  volumen: number
  faltaEspacio: boolean
}

/** Una corrida en curso: se puede avanzar por tramos de tipos y clonar (para reutilizar un prefijo ya acomodado). */
interface Avance extends Corrida {
  e: Estado
  orden: Tipo[]
  cap: number
  tolKg: number
  sL: number[]; sA: number[]; sH: number[]
  contador: Map<string, number>
  /** siguiente tipo (índice en orden) por acomodar */
  i: number
}

function iniciar(L: number, W: number, H: number, cap: number, tolKg: number, orden: Tipo[], modo: Modo): Avance {
  const e = nuevoEstado(L, W, H, orden, modo)
  // medidas mínimas de lo que falta por acomodar, desde cada tipo hasta el final
  const n = orden.length
  const sL: number[] = Array(n + 1).fill(Infinity)
  const sA: number[] = Array(n + 1).fill(Infinity)
  const sH: number[] = Array(n + 1).fill(Infinity)
  for (let i = n - 1; i >= 0; i--) {
    const t = orden[i]
    const usa = t.cantidad > 0 && t.orientaciones.length > 0
    sL[i] = usa ? Math.min(sL[i + 1], t.minL) : sL[i + 1]
    sA[i] = usa ? Math.min(sA[i + 1], t.minA) : sA[i + 1]
    sH[i] = usa ? Math.min(sH[i + 1], t.h) : sH[i + 1]
  }
  return {
    e, orden, cap, tolKg, sL, sA, sH, contador: new Map(), i: 0,
    modo, cajas: [], colocaciones: [], noCol: new Map(), fuera: 0, volFuera: 0, volumen: 0, faltaEspacio: false,
  }
}

/**
 * Acomoda los tipos [a.i, hasta). abortar: 0 = nunca; 1 = en el primer faltante por espacio; 2 = en el primer
 * faltante. Devuelve false si abortó.
 */
function avanzar(a: Avance, hasta: number, abortar: 0 | 1 | 2): boolean {
  const { e, orden, cap, tolKg } = a
  for (; a.i < hasta; a.i++) {
    const t = orden[a.i]
    e.restoL = a.sL[a.i]
    e.restoA = a.sA[a.i]
    e.restoH = a.sH[a.i]
    for (let k = 0; k < t.cantidad; k++) {
      // por peso o por espacio: si una no entra, las demás iguales tampoco
      const pesoOk = e.pesoColocado + t.peso <= cap + tolKg
      const r = pesoOk ? buscar(e, t) : null
      if (!r) {
        a.noCol.set(t.sku, (a.noCol.get(t.sku) ?? 0) + (t.cantidad - k))
        a.fuera += t.cantidad - k
        a.volFuera += (t.cantidad - k) * t.volumen
        const espacio = pesoOk && t.orientaciones.length > 0
        if (espacio) a.faltaEspacio = true
        if (abortar === 2 || (abortar === 1 && espacio)) {
          a.i++
          return false
        }
        break
      }
      colocar(e, t, r)
      const c = (a.contador.get(t.sku) ?? 0) + 1
      a.contador.set(t.sku, c)
      a.cajas.push(cajaDe(t, r, `${t.sku}#${c}`))
      a.colocaciones.push({ t, r })
      a.volumen += r.o.l * r.o.a * t.h
    }
  }
  return true
}

function clonar(a: Avance): Avance {
  const e = a.e
  const e2: Estado = {
    ...e,
    celdas: e.celdas.map((c) => c.slice()),
    bx: e.bx.slice(), by: e.by.slice(), bz: e.bz.slice(), bl: e.bl.slice(), bh: e.bh.slice(), ba: e.ba.slice(),
    bpeso: e.bpeso.slice(), bnivel: e.bnivel.slice(), blimite: e.blimite.slice(), bapil: e.bapil.slice(),
    marca: e.marca.slice(), buf: [],
    puntos: e.puntos.map((p) => ({ ...p, g: p.g ? p.g.slice() : null })),
    claves: new Set(e.claves),
  }
  return {
    ...a, e: e2, contador: new Map(a.contador), cajas: a.cajas.slice(), colocaciones: a.colocaciones.slice(),
    noCol: new Map(a.noCol),
  }
}

function correr(L: number, W: number, H: number, cap: number, tolKg: number, orden: Tipo[], modo: Modo): Corrida {
  const a = iniciar(L, W, H, cap, tolKg, orden, modo)
  avanzar(a, orden.length, 0)
  return a
}

/**
 * Balance lateral: cada rebanada del largo (cajas cuyos tramos en x se enciman; entre rebanadas no hay apoyos) se
 * desplaza completa en z para llevar su centro de gravedad al eje del contenedor, sin salirse de las paredes.
 */
function centrar(cor: Corrida, W: number): void {
  const { cajas, colocaciones } = cor
  const n = cajas.length
  if (!n || !(W > 0)) return
  const idx = Array.from({ length: n }, (_, i) => i).sort((i, j) => cajas[i].x - cajas[j].x || i - j)
  let ini = 0
  while (ini < n) {
    let fin = ini + 1
    let fx = cajas[idx[ini]].x + cajas[idx[ini]].l
    while (fin < n && cajas[idx[fin]].x < fx - EPS) {
      const b = cajas[idx[fin]]
      if (b.x + b.l > fx) fx = b.x + b.l
      fin++
    }
    let zmin = Infinity
    let zmax = -Infinity
    let mom = 0
    let kg = 0
    for (let k = ini; k < fin; k++) {
      const b = cajas[idx[k]]
      if (b.z < zmin) zmin = b.z
      if (b.z + b.a > zmax) zmax = b.z + b.a
      mom += (b.z + b.a / 2) * b.peso_kg
      kg += b.peso_kg
    }
    const centro = kg > EPS ? mom / kg : (zmin + zmax) / 2
    const dz = Math.min(W - zmax, Math.max(-zmin, redondear(W / 2 - centro, 2)))
    if (Math.abs(dz) > EPS) {
      for (let k = ini; k < fin; k++) {
        const i = idx[k]
        cajas[i].z += dz
        colocaciones[i] = { t: colocaciones[i].t, r: { ...colocaciones[i].r, z: colocaciones[i].r.z + dz } }
      }
    }
    ini = fin
  }
}

interface Normalizado {
  L: number; W: number; H: number
  cap: number
  tolKg: number
  pesoTotal: number
  /** tipos en el orden de la lista */
  tipos: Tipo[]
  /** tipos en orden de carga */
  orden: Tipo[]
  skus: string[]
}

interface Preparado extends Normalizado {
  cor: Corrida
}

function normalizar(c: Contenedor, items: ItemEmpaque[]): Normalizado {
  const L = num(c?.largo_cm)
  const W = num(c?.ancho_cm)
  const H = num(c?.alto_cm)
  const capN = Number(c?.capacidad_kg)
  // capacidad ausente, negativa o no numérica = 0 (sin capacidad registrada), nunca "ilimitada"
  const cap = Number.isFinite(capN) && capN > 0 ? capN : 0
  const tolKg = Math.max(1e-6, cap * 1e-9)
  const lista = Array.isArray(items) ? items : []
  const tipos = lista.map((it, i) => crearTipo(i, i, it, L, W, H))
  const formas = new Map<string, number>()
  const skus: string[] = []
  const vistos = new Set<string>()
  let pesoTotal = 0
  for (const t of tipos) {
    let f = formas.get(t.claveForma)
    if (f === undefined) {
      f = formas.size
      formas.set(t.claveForma, f)
    }
    t.forma = f
    if (!vistos.has(t.sku)) {
      vistos.add(t.sku)
      skus.push(t.sku)
    }
    pesoTotal += t.peso * t.cantidad
  }
  const orden = tipos.slice().sort(compararTipos)
  return { L, W, H, cap, tolKg, pesoTotal, tipos, orden, skus }
}

function preparar(c: Contenedor, items: ItemEmpaque[]): Preparado {
  const nz = normalizar(c, items)
  const { L, W, H, cap, tolKg, orden } = nz
  let cor = correr(L, W, H, cap, tolKg, orden, 0)
  if (cor.faltaEspacio) {
    const capas = correr(L, W, H, cap, tolKg, orden, 1)
    if (capas.fuera < cor.fuera || (capas.fuera === cor.fuera && capas.volumen > cor.volumen + EPS)) cor = capas
  }
  centrar(cor, W)
  return { ...nz, cor }
}

/**
 * ¿preparar(c, [...lista, {...extra, cantidad: k}]) acomoda todo? Misma lógica que preparar() (modo "paredes" y, si
 * falta espacio, "capas"), pero reutiliza el acomodo de los tipos que van ANTES del extra en el orden de carga (no
 * dependen de k) y se detiene en cuanto la respuesta es "no". volFuera: volumen que quedó fuera hasta ese momento.
 */
function sesionExtra(c: Contenedor, lista: ItemEmpaque[], extra: ItemEmpaque): (k: number) => { ok: boolean; volFuera: number } {
  const nz = normalizar(c, [...lista, { ...extra, cantidad: 1 }])
  const { L, W, H, cap, tolKg, orden } = nz
  const tx = nz.tipos[lista.length]
  const j = orden.indexOf(tx)
  const n = orden.length
  const prefijos: [Avance | null, Avance | null] = [null, null]
  const prefijo = (m: Modo): Avance => {
    let s = prefijos[m]
    if (!s) {
      s = iniciar(L, W, H, cap, tolKg, orden, m)
      avanzar(s, j, 0)
      prefijos[m] = s
    }
    return s
  }
  return (k) => {
    tx.cantidad = k
    const a0 = clonar(prefijo(0))
    if (avanzar(a0, n, 1) && a0.fuera === 0) return { ok: true, volFuera: 0 }
    if (!a0.faltaEspacio) return { ok: false, volFuera: a0.volFuera }
    const a1 = clonar(prefijo(1))
    return { ok: avanzar(a1, n, 2) && a1.fuera === 0, volFuera: a0.volFuera }
  }
}

/** Estado con el acomodo final (ya centrado) de p, listo para buscar huecos para el tipo extra. */
function reconstruir(p: Preparado, extra: Tipo): Estado {
  const e = nuevoEstado(p.L, p.W, p.H, [...p.orden, extra], p.cor.modo)
  for (const { t, r } of p.cor.colocaciones) colocar(e, t, r)
  e.restoL = extra.minL
  e.restoA = extra.minA
  e.restoH = extra.h
  return e
}

/* ─────────────────────────────── API pública ─────────────────────────────── */

/** Acomoda todas las cajas (determinista). */
export function empacar(c: Contenedor, items: ItemEmpaque[]): ResultadoEmpaque {
  const p = preparar(c, items)
  const { cor, cap } = p
  const cajas = cor.cajas
  let vol = 0
  let pesoCol = 0
  let sx = 0
  let sy = 0
  let sz = 0
  let ux = 0
  let uy = 0
  let uz = 0
  const dist: number[] = Array(TRAMOS).fill(0)
  const tramo = p.L / TRAMOS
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
  const volCont = p.L * p.W * p.H
  return {
    colocadas: cajas,
    no_colocadas: p.skus.filter((s) => (cor.noCol.get(s) ?? 0) > 0).map((s) => ({ sku: s, cantidad: cor.noCol.get(s) ?? 0 })),
    peso_kg: redondear(p.pesoTotal, 3),
    volumen_m3: redondear(vol / 1e6, 4),
    pct_peso: cap > 0 ? redondear((p.pesoTotal / cap) * 100, 2) : 0,
    pct_volumen: volCont > 0 ? redondear((vol / volCont) * 100, 2) : 0,
    excede_peso: p.pesoTotal > cap + p.tolKg,
    centro_gravedad: centro,
    distribucion: dist.map((v) => redondear(v, 3)),
  }
}

/**
 * ¿Cabe una caja más de `extra` además de `items`? (extra.cantidad se ignora: se prueba 1). Usa el mismo motor que
 * empacar(): ver "probarCajaExtra" en el bloque ALGORITMO.
 */
export function probarCajaExtra(c: Contenedor, items: ItemEmpaque[], extra: ItemEmpaque): PruebaCaja {
  const lista = Array.isArray(items) ? items : []
  const base = preparar(c, lista)
  const t = crearTipo(lista.length, lista.length, { ...extra, cantidad: 1 }, base.L, base.W, base.H)
  t.forma = 0
  const noCabe = (motivo: 'peso' | 'espacio'): PruebaCaja => ({ cabe: false, motivo, caja: null, adicionales_max: 0 })
  const limiteKg = base.cap + base.tolKg
  if (t.peso > 0 && base.pesoTotal + t.peso > limiteKg) return noCabe('peso')
  if (base.cor.fuera > 0) return noCabe(base.pesoTotal > limiteKg ? 'peso' : 'espacio')
  if (!t.orientaciones.length) return noCabe('espacio')

  // ¿empacar(items + k cajas de extra) acomoda todo?
  const r1 = preparar(c, [...lista, { ...extra, cantidad: 1 }])
  if (r1.cor.fuera > 0) return noCabe('espacio')
  const probar = sesionExtra(c, lista, extra)

  // la caja fantasma: un hueco dentro del acomodo que se muestra (empacar(items)); si no hay, la del reacomodo
  const e = reconstruir(base, t)
  let caja: CajaColocada | null = null
  const porPeso = t.peso > 0 ? Math.floor((limiteKg - base.pesoTotal) / t.peso) : Infinity
  const libre = base.L * base.W * base.H - base.cor.volumen
  const porVolumen = t.volumen > 0 ? Math.floor(libre / t.volumen + 1e-6) : Infinity
  const tope = Math.max(1, Math.min(TOPE_ADICIONALES, porPeso, porVolumen))
  let estimado = 1
  const r = buscar(e, t)
  if (r) {
    caja = cajaDe(t, r, `${t.sku}#prueba`)
    colocar(e, t, r)
    // estimación inicial: más cajas iguales sobre el mismo acomodo (luego se confirma con el motor completo)
    while (estimado < tope && e.pesoColocado + t.peso <= limiteKg) {
      const r2 = buscar(e, t)
      if (!r2) break
      colocar(e, t, r2)
      estimado++
    }
  } else {
    const i = r1.cor.colocaciones.findIndex((x) => x.t.indice === lista.length)
    caja = i >= 0 ? { ...r1.cor.cajas[i], key: `${t.sku}#prueba` } : null
  }
  if (!caja) return noCabe('espacio')

  // El mayor k con acomoda(k) y NO acomoda(k + 1), o k = tope (tope + 1 no cabe por peso o por volumen, o es 999).
  // Se parte del estimado. Sin ningún "no" todavía: se avanza a saltos (+1, +2, +4…). Sin ningún "sí" todavía: se
  // retrocede lo que equivale al volumen que quedó fuera (a lo más 4 veces). Ya acotado entre un "sí" y un "no":
  // bisección.
  let lo = 1 // acomoda(1) ya se comprobó
  let hi = tope + 1
  let k = Math.min(tope, Math.max(1, estimado))
  let salto = 1
  let haySi = false
  let retrocesos = 0
  while (hi - lo > 1) {
    if (k <= lo || k >= hi) k = (lo + hi) >>> 1
    const p = probar(k)
    if (p.ok) {
      lo = k
      haySi = true
      if (hi > tope) {
        k = lo + salto
        salto *= 2
      } else k = (lo + hi) >>> 1
    } else {
      hi = k
      if (!haySi && retrocesos++ < 4) k -= Math.max(1, Math.ceil(p.volFuera / Math.max(t.volumen, EPS) - 1e-9))
      else k = (lo + hi) >>> 1
    }
  }
  return { cabe: true, motivo: null, caja, adicionales_max: lo }
}
