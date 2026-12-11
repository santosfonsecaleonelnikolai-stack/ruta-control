// Mapa esquemático en SVG puro: proyección equirectangular con corrección cos(lat), sin tiles ni librerías de mapas.
// Vialidades, zonas y posiciones son de EJEMPLO: el mapa se rotula siempre como demo.
// CONTRATO: los nombres y tipos exportados no cambian (otros módulos lo importan en paralelo).
//
// Gestos (modo «cooperativo», para no atrapar el desplazamiento de la página):
//  - Ratón: arrastrar mueve el mapa; Ctrl/⌘ + rueda (o pellizco del trackpad) acerca y aleja.
//  - Táctil: un dedo desplaza la página; dos dedos mueven y acercan el mapa.
//  - Teclado: flechas, + / −, 0 (encuadrar); Enter elige el centro si hay onClickMapa;
//    los elementos seleccionables forman UNA parada de Tab (tabindex móvil) y se recorren con flechas.
// Decisión de diseño: la unidad se dibuja como insignia redonda (posición en movimiento) y no como pin
// (ubicación fija), para distinguirla de un vistazo de CEDIS y sucursales.
import {
  useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent as EventoTecladoReact, type MouseEvent as EventoRatonReact, type PointerEvent as EventoPunteroReact,
  type ReactNode,
} from 'react'
import { Building2, Check, Clock, LocateFixed, Map as IconoMapa, MapPin, Minus, Plus, School, Truck, Warehouse } from 'lucide-react'
import type { Punto } from '../lib/api'
import { EtiquetaDemo } from './ui'
import './MapaEsquematico.css'

export interface MarcadorMapa {
  id: string
  lat: number
  lng: number
  etiqueta: string
  /** cedis/sucursal = edificio; unidad = vehículo; parada = punto de ruta */
  tipo?: 'cedis' | 'sucursal' | 'unidad' | 'parada'
  /** resaltado en rojo */
  destacado?: boolean
  /** parada ya visitada (se dibuja atenuada) */
  completado?: boolean
}

export interface LineaMapa {
  id: string
  puntos: Punto[]
  /** activa = línea continua; programada = línea punteada */
  estilo?: 'activa' | 'programada'
  /** la ruta seleccionada se dibuja en rojo y encima */
  seleccionada?: boolean
  /** recomendable: nombre visible y accesible de la ruta (si falta se deduce de los marcadores de origen y destino) */
  etiqueta?: string
  /** dibuja flecha de dirección al final */
  flecha?: boolean
}

export interface CapaSemaforo { id: string; lat: number; lng: number; cruce: string; activo?: boolean; destacado?: boolean }
export interface CapaEscuela {
  id: string; lat: number; lng: number; nombre: string; radio_m: number; activo?: boolean; destacado?: boolean
  /** opcional: la zona escolar está en horario ahora (reloj en la insignia y «en horario» en el rótulo) */
  enHorario?: boolean
}

export interface MapaEsquematicoProps {
  marcadores?: MarcadorMapa[]
  lineas?: LineaMapa[]
  semaforos?: CapaSemaforo[]
  escuelas?: CapaEscuela[]
  /** id de marcador o línea seleccionada */
  seleccion?: string | null
  onSeleccionar?: (id: string, tipo: 'marcador' | 'linea' | 'semaforo' | 'escuela') => void
  /** clic en el fondo del mapa → coordenadas (para dar de alta semáforos/escuelas) */
  onClickMapa?: (lat: number, lng: number) => void
  /** alto CSS; por defecto 420 */
  alto?: number | string
  /** contenido extra superpuesto (p. ej. leyenda) en la esquina inferior */
  leyenda?: ReactNode
  /** encuadra a todo el contenido (por defecto) */
  className?: string
  ariaLabel?: string
  /** dibuja las vialidades principales de ejemplo (por defecto true) */
  mostrarVialidades?: boolean
}

// ---------------------------------------------------------------------------
// Proyección y geometría
// ---------------------------------------------------------------------------
type TipoSeleccion = 'marcador' | 'linea' | 'semaforo' | 'escuela'
interface Vista { cx: number; cy: number; k: number } // centro en metros + píxeles por metro
type Caja = [number, number, number, number] // minX, minY, maxX, maxY (metros)
interface Rect { x: number; y: number; w: number; h: number }
interface Margenes { t: number; r: number; b: number; l: number }
interface CajasUi { insignia?: Rect; controles?: Rect; leyenda?: Rect }
type Pt = [number, number]

const LAT0 = 19.5
const LNG0 = -99.2
const M_LAT = 110_574
const M_LNG = 111_320 * Math.cos((LAT0 * Math.PI) / 180)
const K_MIN = 0.004
const K_MAX = 3
const REGION_DEMO = { latMin: 19.46, latMax: 19.57, lngMin: -99.27, lngMax: -99.14 }
const ANGULO_TRAMA = (-16 * Math.PI) / 180

const aMundo = (lat: number, lng: number): Pt => [(lng - LNG0) * M_LNG, (LAT0 - lat) * M_LAT]
const deMundo = (x: number, y: number): Pt => [LAT0 - y / M_LAT, x / M_LNG + LNG0]
const finito = (lat: number, lng: number) => Number.isFinite(lat) && Number.isFinite(lng)
const limitar = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const r1 = (n: number) => Math.round(n * 10) / 10
const r6 = (n: number) => Math.round(n * 1e6) / 1e6
const choca = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
const holgura = (r: Rect, m = 4): Rect => ({ x: r.x - m, y: r.y - m, w: r.w + 2 * m, h: r.h + 2 * m })
const mismoRect = (a?: Rect, b?: Rect) => a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h)
const anchoTexto = (t: string, fs: number) => t.length * fs * 0.53
const truncar = (t: string, n = 30) => (t.length > n ? `${t.slice(0, n - 1)}…` : t)
const trazo = (pts: Pt[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${r1(p[0])} ${r1(p[1])}`).join('')

function cajaContenido(m: MarcadorMapa[], l: LineaMapa[], s: CapaSemaforo[], e: CapaEscuela[]): Caja | null {
  const c: Caja = [Infinity, Infinity, -Infinity, -Infinity]
  const sumar = (lat: number, lng: number, r = 0) => {
    if (!finito(lat, lng)) return
    const [x, y] = aMundo(lat, lng)
    c[0] = Math.min(c[0], x - r); c[1] = Math.min(c[1], y - r)
    c[2] = Math.max(c[2], x + r); c[3] = Math.max(c[3], y + r)
  }
  m.forEach((p) => sumar(p.lat, p.lng))
  l.forEach((p) => p.puntos.forEach(([la, ln]) => sumar(la, ln)))
  s.forEach((p) => sumar(p.lat, p.lng))
  e.forEach((p) => sumar(p.lat, p.lng, Number.isFinite(p.radio_m) ? Math.max(0, p.radio_m) : 0))
  return Number.isFinite(c[0]) ? c : null
}

function cajaRegionDemo(): Caja {
  const [x0, y0] = aMundo(REGION_DEMO.latMax, REGION_DEMO.lngMin)
  const [x1, y1] = aMundo(REGION_DEMO.latMin, REGION_DEMO.lngMax)
  return [x0, y0, x1, y1]
}

/** Vista que encuadra la caja (o el Valle de México norte si no hay contenido) dejando libres los márgenes de la UI. */
function encuadrar(caja: Caja | null, w: number, h: number, pad: Margenes): Vista {
  const c = caja ?? cajaRegionDemo()
  const aw = Math.max(w - pad.l - pad.r, 80)
  const ah = Math.max(h - pad.t - pad.b, 80)
  const bw = Math.max(c[2] - c[0], 700)
  const bh = Math.max(c[3] - c[1], 700)
  const k = limitar(Math.min(aw / bw, ah / bh), K_MIN, K_MAX)
  const mx = (c[0] + c[2]) / 2
  const my = (c[1] + c[3]) / 2
  return { k, cx: mx - (pad.l - pad.r) / 2 / k, cy: my - (pad.t - pad.b) / 2 / k }
}

/**
 * Encuadre que además deja libre la leyenda superpuesta: reserva su alto abajo o, si es lateral, su ancho a la
 * derecha, y se queda con la opción que permite más acercamiento.
 */
function encuadrarConLeyenda(caja: Caja | null, w: number, h: number, pad: Margenes, ley?: Rect): Vista {
  if (!ley) return encuadrar(caja, w, h, pad)
  const abajo = encuadrar(caja, w, h, { ...pad, b: Math.max(pad.b, h - ley.y + 12) })
  if (ley.x < 40) return abajo
  const lado = encuadrar(caja, w, h, { ...pad, r: Math.max(pad.r, w - ley.x + 12) })
  return lado.k > abajo.k ? lado : abajo
}

function longitud(pts: Pt[]) {
  let L = 0
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  return L
}

/** Punto y ángulo (grados) a una distancia dada sobre la polilínea en pantalla. */
function puntoEn(pts: Pt[], d: number) {
  let resto = d
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1]
    const [x1, y1] = pts[i]
    const seg = Math.hypot(x1 - x0, y1 - y0)
    if (seg === 0) continue
    if (resto <= seg || i === pts.length - 1) {
      const t = limitar(resto / seg, 0, 1)
      return { x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t, ang: (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI }
    }
    resto -= seg
  }
  const [x, y] = pts[pts.length - 1]
  return { x, y, ang: 0 }
}

/** Recorte de segmento contra rectángulo (Liang–Barsky): intervalo [t0, t1] dentro, o null. */
function recortar(x0: number, y0: number, x1: number, y1: number, xa: number, ya: number, xb: number, yb: number): [number, number] | null {
  const dx = x1 - x0
  const dy = y1 - y0
  const p = [-dx, dx, -dy, dy]
  const q = [x0 - xa, xb - x0, y0 - ya, yb - y0]
  let t0 = 0
  let t1 = 1
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return null
      continue
    }
    const r = q[i] / p[i]
    if (p[i] < 0) {
      if (r > t1) return null
      if (r > t0) t0 = r
    } else {
      if (r < t0) return null
      if (r < t1) t1 = r
    }
  }
  return [t0, t1]
}

/** Tramo continuo visible más largo [a, b] (distancias sobre la polilínea) dentro del rectángulo dado. */
function tramoVisible(pts: Pt[], xa: number, ya: number, xb: number, yb: number): [number, number] | null {
  let acum = 0
  let tramo: [number, number] | null = null
  let mejor: [number, number] | null = null
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1]
    const [bx, by] = pts[i]
    const s = Math.hypot(bx - ax, by - ay)
    if (s === 0) continue
    const c = recortar(ax, ay, bx, by, xa, ya, xb, yb)
    if (c) {
      const a = acum + c[0] * s
      const b = acum + c[1] * s
      tramo = tramo && a - tramo[1] < 0.5 ? [tramo[0], b] : [a, b]
      if (!mejor || tramo[1] - tramo[0] > mejor[1] - mejor[0]) mejor = tramo
    } else {
      tramo = null
    }
    acum += s
  }
  return mejor
}

/** Índice espacial mínimo (rejilla) para probar choques de rótulos contra muchos obstáculos pequeños. */
function crearRejilla(celda = 64) {
  const mapa = new Map<number, Rect[]>()
  const recorrer = (r: Rect, f: (clave: number) => boolean | void) => {
    const x0 = Math.floor(r.x / celda)
    const x1 = Math.floor((r.x + r.w) / celda)
    const y0 = Math.floor(r.y / celda)
    const y1 = Math.floor((r.y + r.h) / celda)
    for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) if (f(i * 4099 + j)) return true
    return false
  }
  return {
    agregar(r: Rect) {
      recorrer(r, (c) => {
        const l = mapa.get(c)
        if (l) l.push(r)
        else mapa.set(c, [r])
      })
    },
    choca(r: Rect) {
      return recorrer(r, (c) => !!mapa.get(c)?.some((o) => choca(o, r)))
    },
  }
}

function escalaRedonda(m: number) {
  const p = 10 ** Math.floor(Math.log10(m))
  const n = m / p
  return (n >= 5 ? 5 : n >= 2 ? 2 : 1) * p
}

// ---------------------------------------------------------------------------
// Fondo de ejemplo: vialidades principales y zonas (coordenadas aproximadas, demo)
// ---------------------------------------------------------------------------
const VIALIDADES: { nombre: string; puntos: Punto[] }[] = [
  {
    nombre: 'Periférico Norte',
    puntos: [[19.44, -99.212], [19.452, -99.2165], [19.462, -99.226], [19.47, -99.234], [19.479, -99.237], [19.49, -99.235],
      [19.5, -99.233], [19.51, -99.23], [19.518, -99.221], [19.526, -99.212], [19.533, -99.206], [19.544, -99.205],
      [19.558, -99.208], [19.576, -99.213], [19.592, -99.218]],
  },
  {
    nombre: 'Av. Gustavo Baz',
    puntos: [[19.455, -99.222], [19.468, -99.2205], [19.485, -99.217], [19.5, -99.214], [19.515, -99.209], [19.528, -99.203],
      [19.5348, -99.1998], [19.5395, -99.192], [19.547, -99.186], [19.558, -99.1795]],
  },
  {
    nombre: 'Calz. Vallejo',
    puntos: [[19.44, -99.144], [19.453, -99.1465], [19.475, -99.151], [19.496, -99.156], [19.515, -99.16], [19.533, -99.166],
      [19.552, -99.172], [19.572, -99.1765], [19.59, -99.18]],
  },
  {
    nombre: 'Av. Cuitláhuac',
    puntos: [[19.4795, -99.207], [19.483, -99.195], [19.485, -99.185], [19.488, -99.175], [19.492, -99.165], [19.496, -99.156],
      [19.5005, -99.1435], [19.504, -99.132]],
  },
  {
    nombre: 'Av. Primero de Mayo',
    puntos: [[19.462, -99.276], [19.4675, -99.2655], [19.473, -99.256], [19.479, -99.2485], [19.482, -99.242], [19.4845, -99.236],
      [19.4858, -99.226], [19.484, -99.212]],
  },
  {
    nombre: 'Av. Lomas Verdes',
    puntos: [[19.505, -99.2315], [19.5035, -99.242], [19.499, -99.253], [19.4975, -99.265], [19.494, -99.278]],
  },
  {
    nombre: 'Av. Ceylán',
    puntos: [[19.468, -99.1715], [19.49, -99.178], [19.511, -99.1905], [19.524, -99.1945]],
  },
]

const ZONAS: { nombre: string; lat: number; lng: number }[] = [
  { nombre: 'Tlalnepantla', lat: 19.5275, lng: -99.181 },
  { nombre: 'Naucalpan', lat: 19.4655, lng: -99.2435 },
  { nombre: 'Azcapotzalco', lat: 19.4745, lng: -99.1715 },
  { nombre: 'Ciudad Satélite', lat: 19.5045, lng: -99.2535 },
  { nombre: 'Atizapán', lat: 19.5705, lng: -99.2615 },
]

const PIN = 'M0 0C-3 -6 -14 -11.5 -14 -23A14 14 0 1 1 14 -23C14 -11.5 3 -6 0 0Z'
const NOMBRE_TIPO: Record<string, string> = { cedis: 'CEDIS', sucursal: 'Sucursal', unidad: 'Unidad', parada: 'Parada' }
const ORDEN_TIPO: Record<string, number> = { parada: 0, sucursal: 1, cedis: 2, unidad: 3 }

// ---------------------------------------------------------------------------
// Componente
// ---------------------------------------------------------------------------
export default function MapaEsquematico({
  marcadores = [], lineas = [], semaforos = [], escuelas = [], seleccion = null, onSeleccionar, onClickMapa,
  alto = 420, leyenda, className = '', ariaLabel = 'Mapa esquemático (demo)', mostrarVialidades = true,
}: MapaEsquematicoProps) {
  const uid = `mpa${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const contRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const insigniaRef = useRef<HTMLDivElement>(null)
  const controlesRef = useRef<HTMLDivElement>(null)
  const leyendaRef = useRef<HTMLDivElement>(null)
  const [tam, setTam] = useState(() => ({ w: 800, h: typeof alto === 'number' ? alto : 420 }))
  const tamRef = useRef(tam)
  const [ui, setUi] = useState<CajasUi>({})
  const [vista, setVista] = useState<Vista | null>(null)
  const vistaRef = useRef<Vista | null>(null)
  const vistaPendiente = useRef<Vista | null>(null)
  const rafRef = useRef(0)
  const interactuado = useRef(false)
  const firmaPrev = useRef<string | null>(null)
  const cajaVaciaPrev = useRef(true)
  const [arrastrando, setArrastrando] = useState(false)
  const arrastre = useRef<{ id: number; x: number; y: number; vista: Vista; movido: boolean } | null>(null)
  const gesto = useRef<{ d: number; k: number; wx: number; wy: number } | null>(null)
  const toque = useRef<{ x: number; y: number } | null>(null)
  const movido = useRef(false)
  const [aviso, setAviso] = useState<string | null>(null)
  const avisoVisible = useRef<string | null>(null)
  const avisoTimer = useRef(0)
  const [foco, setFoco] = useState<string | null>(null)
  const [realce, setRealce] = useState<string | null>(null)
  const hayLeyenda = !!leyenda

  // Tamaño real del área del mapa (ancho 100 %, alto = prop alto) y cajas de la UI superpuesta
  // (insignia, controles, leyenda) para encuadrar y colocar rótulos sin que queden debajo.
  useLayoutEffect(() => {
    const el = contRef.current
    if (!el) return
    const rectDe = (n: HTMLElement | null): Rect | undefined =>
      n ? { x: n.offsetLeft, y: n.offsetTop, w: n.offsetWidth, h: n.offsetHeight } : undefined
    const medir = () => {
      const n = { w: Math.max(1, el.clientWidth), h: Math.max(1, el.clientHeight) }
      tamRef.current = n
      setTam((t) => (t.w === n.w && t.h === n.h ? t : n))
      const u: CajasUi = { insignia: rectDe(insigniaRef.current), controles: rectDe(controlesRef.current), leyenda: rectDe(leyendaRef.current) }
      setUi((p) => (mismoRect(p.insignia, u.insignia) && mismoRect(p.controles, u.controles) && mismoRect(p.leyenda, u.leyenda) ? p : u))
    }
    medir()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(medir)
    ro.observe(el)
    for (const n of [insigniaRef.current, controlesRef.current, leyendaRef.current]) if (n) ro.observe(n)
    return () => ro.disconnect()
  }, [hayLeyenda])

  const W = tam.w
  const H = tam.h
  const angosto = W <= 520
  const ley = ui.leyenda
  const margen: Margenes = {
    l: 40,
    t: Math.max(60, ui.insignia ? ui.insignia.y + ui.insignia.h + 14 : 0),
    r: Math.max(angosto ? 60 : 110, ui.controles ? W - ui.controles.x + 12 : 0),
    b: 46,
  }
  const claveMargen = `${margen.t},${margen.r},${ley ? `${ley.x},${ley.y}` : '-'}`
  const encuadreAuto = (c: Caja | null, w: number, hh: number) => encuadrarConLeyenda(c, w, hh, margen, ley)

  const caja = useMemo(() => cajaContenido(marcadores, lineas, semaforos, escuelas), [marcadores, lineas, semaforos, escuelas])
  // Solo marcadores y líneas reinician el encuadre: dar de alta o borrar semáforos/escuelas no debe perder el acercamiento.
  const firmaBase = [...marcadores.map((m) => `m${m.id}`), ...lineas.map((l) => `l${l.id}`)].join('|')
  const firmaCaja = caja ? caja.map((n) => Math.round(n / 150)).join(',') : '-'

  // Encuadre automático: al cambiar el contenido (o el tamaño) mientras el usuario no haya movido el mapa.
  useLayoutEffect(() => {
    const estabaVacio = cajaVaciaPrev.current
    cajaVaciaPrev.current = !caja
    if (firmaPrev.current !== firmaBase || (estabaVacio && caja)) {
      firmaPrev.current = firmaBase
      interactuado.current = false
    }
    if (!interactuado.current) setVista(encuadreAuto(caja, tam.w, tam.h))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firmaBase, firmaCaja, tam.w, tam.h, claveMargen])

  const v = vista ?? encuadreAuto(caja, W, H)
  useLayoutEffect(() => {
    vistaRef.current = v
  })

  /** Aplica una vista nueva como máximo una vez por fotograma (arrastre y pinza). */
  const programarVista = useCallback((nv: Vista) => {
    interactuado.current = true
    vistaPendiente.current = nv
    if (rafRef.current) return
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0
      const p = vistaPendiente.current
      vistaPendiente.current = null
      if (p) setVista(p)
    })
  }, [])

  const zoomEn = useCallback((sx: number, sy: number, factor: number) => {
    interactuado.current = true
    setVista((p) => {
      const base = p ?? vistaRef.current
      if (!base) return p
      const { w, h } = tamRef.current
      const k = limitar(base.k * factor, K_MIN, K_MAX)
      const wx = (sx - w / 2) / base.k + base.cx
      const wy = (sy - h / 2) / base.k + base.cy
      return { k, cx: wx - (sx - w / 2) / k, cy: wy - (sy - h / 2) / k }
    })
  }, [])

  const mover = useCallback((dx: number, dy: number) => {
    interactuado.current = true
    setVista((p) => {
      const base = p ?? vistaRef.current
      return base && { ...base, cx: base.cx + dx / base.k, cy: base.cy + dy / base.k }
    })
  }, [])

  const encuadrarTodo = () => {
    interactuado.current = false
    vistaPendiente.current = null
    setVista(encuadreAuto(caja, tamRef.current.w, tamRef.current.h))
  }

  /** Aviso breve superpuesto (p. ej. «Usa dos dedos para mover el mapa»). */
  const avisar = useCallback((texto: string) => {
    window.clearTimeout(avisoTimer.current)
    if (avisoVisible.current !== texto) {
      avisoVisible.current = texto
      setAviso(texto)
    }
    avisoTimer.current = window.setTimeout(() => {
      avisoVisible.current = null
      setAviso(null)
    }, 1700)
  }, [])

  useEffect(() => () => {
    cancelAnimationFrame(rafRef.current)
    window.clearTimeout(avisoTimer.current)
  }, [])

  // Rueda: solo acerca con Ctrl/⌘ (el pellizco del trackpad llega así) o con el mapa enfocado por teclado;
  // en otro caso deja pasar el desplazamiento de la página y muestra cómo hacer zoom.
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const mac = /Mac|iPhone|iPad/.test(navigator.userAgent)
    const rueda = (e: WheelEvent) => {
      let enfocado = false
      try { enfocado = svg.matches(':focus-visible') } catch { /* navegador sin :focus-visible */ }
      if (!e.ctrlKey && !e.metaKey && !enfocado) {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) avisar(mac ? 'Usa ⌘ + rueda para acercar o alejar' : 'Usa Ctrl + rueda para acercar o alejar')
        return
      }
      e.preventDefault()
      const r = svg.getBoundingClientRect()
      const d = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1)
      const sens = e.ctrlKey && Math.abs(d) < 40 ? 0.012 : 0.0019 // pellizco de trackpad: deltas pequeños
      zoomEn(e.clientX - r.left, e.clientY - r.top, Math.exp(-limitar(d, -250, 250) * sens))
    }
    // Safari (trackpad) emite gesturestart/gesturechange en lugar de ctrl + rueda.
    let kInicial = 0
    const gestoIni = (e: Event) => {
      e.preventDefault()
      kInicial = vistaRef.current?.k ?? 0
    }
    const gestoCambio = (e: Event) => {
      e.preventDefault()
      const g = e as Event & { scale?: number; clientX?: number; clientY?: number }
      const base = vistaRef.current
      if (gesto.current || !kInicial || !base || !g.scale) return // en táctil lo resuelve touchmove
      const r = svg.getBoundingClientRect()
      const sx = (g.clientX ?? r.left + r.width / 2) - r.left
      const sy = (g.clientY ?? r.top + r.height / 2) - r.top
      zoomEn(sx, sy, (kInicial * g.scale) / base.k)
    }
    svg.addEventListener('wheel', rueda, { passive: false })
    svg.addEventListener('gesturestart', gestoIni)
    svg.addEventListener('gesturechange', gestoCambio)
    return () => {
      svg.removeEventListener('wheel', rueda)
      svg.removeEventListener('gesturestart', gestoIni)
      svg.removeEventListener('gesturechange', gestoCambio)
    }
  }, [zoomEn, avisar])

  // Táctil: un dedo deja desplazar la página (touch-action: pan-x pan-y); dos dedos mueven y acercan el mapa.
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const dosPuntos = (e: TouchEvent) => {
      const r = svg.getBoundingClientRect()
      const a = e.touches[0]
      const b = e.touches[1]
      return [{ x: a.clientX - r.left, y: a.clientY - r.top }, { x: b.clientX - r.left, y: b.clientY - r.top }]
    }
    const anclar = (e: TouchEvent) => {
      const base = vistaPendiente.current ?? vistaRef.current
      if (!base) return
      const [a, b] = dosPuntos(e)
      const { w, h } = tamRef.current
      const mx = (a.x + b.x) / 2
      const my = (a.y + b.y) / 2
      gesto.current = {
        d: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), k: base.k,
        wx: (mx - w / 2) / base.k + base.cx, wy: (my - h / 2) / base.k + base.cy,
      }
      movido.current = true
    }
    const inicio = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        gesto.current = null
        movido.current = false
        toque.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }
      } else if (e.touches.length >= 2) {
        if (e.cancelable) e.preventDefault()
        toque.current = null
        anclar(e)
      }
    }
    const movimiento = (e: TouchEvent) => {
      const g = gesto.current
      if (g && e.touches.length >= 2) {
        if (e.cancelable) e.preventDefault()
        const [a, b] = dosPuntos(e)
        const { w, h } = tamRef.current
        const mx = (a.x + b.x) / 2
        const my = (a.y + b.y) / 2
        const k = limitar((g.k * Math.hypot(a.x - b.x, a.y - b.y)) / g.d, K_MIN, K_MAX)
        programarVista({ k, cx: g.wx - (mx - w / 2) / k, cy: g.wy - (my - h / 2) / k })
        return
      }
      const t = toque.current
      if (t && e.touches.length === 1 && Math.hypot(e.touches[0].clientX - t.x, e.touches[0].clientY - t.y) > 14) {
        toque.current = null
        avisar('Usa dos dedos para mover el mapa')
      }
    }
    const fin = (e: TouchEvent) => {
      if (e.touches.length >= 2) anclar(e)
      else gesto.current = null
      if (e.touches.length === 0) toque.current = null
    }
    svg.addEventListener('touchstart', inicio, { passive: false })
    svg.addEventListener('touchmove', movimiento, { passive: false })
    svg.addEventListener('touchend', fin)
    svg.addEventListener('touchcancel', fin)
    return () => {
      svg.removeEventListener('touchstart', inicio)
      svg.removeEventListener('touchmove', movimiento)
      svg.removeEventListener('touchend', fin)
      svg.removeEventListener('touchcancel', fin)
    }
  }, [avisar, programarVista])

  // --- Arrastre con ratón o lápiz (el táctil va por touch events) ---------
  const local = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current?.getBoundingClientRect()
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) }
  }

  const terminarArrastre = () => {
    arrastre.current = null
    setArrastrando(false)
  }

  const alPresionar = (e: EventoPunteroReact<SVGSVGElement>) => {
    if (e.pointerType === 'touch') return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const p = local(e)
    movido.current = false
    arrastre.current = { id: e.pointerId, x: p.x, y: p.y, vista: vistaPendiente.current ?? vistaRef.current ?? v, movido: false }
  }

  const alMover = (e: EventoPunteroReact<SVGSVGElement>) => {
    const a = arrastre.current
    if (!a || a.id !== e.pointerId) return
    if (e.buttons === 0) { // se soltó fuera sin captura: no dejar un arrastre «pegado»
      terminarArrastre()
      return
    }
    const p = local(e)
    const dx = p.x - a.x
    const dy = p.y - a.y
    if (!a.movido) {
      if (Math.hypot(dx, dy) < 4) return
      a.movido = true
      movido.current = true
      setArrastrando(true)
      setRealce(null)
      try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* sin captura */ }
    }
    programarVista({ k: a.vista.k, cx: a.vista.cx - dx / a.vista.k, cy: a.vista.cy - dy / a.vista.k })
  }

  const alSoltar = (e: EventoPunteroReact<SVGSVGElement>) => {
    if (arrastre.current?.id === e.pointerId) terminarArrastre()
  }

  const alClicFondo = (e: EventoRatonReact<SVGSVGElement>) => {
    if (movido.current) {
      movido.current = false
      return
    }
    if (!onClickMapa) return
    const p = local(e)
    const [lat, lng] = deMundo((p.x - W / 2) / v.k + v.cx, (p.y - H / 2) / v.k + v.cy)
    onClickMapa(r6(lat), r6(lng))
  }

  const alTeclaMapa = (e: EventoTecladoReact<SVGSVGElement>) => {
    if (e.target !== e.currentTarget) return
    const paso = 80
    switch (e.key) {
      case 'ArrowLeft': mover(-paso, 0); break
      case 'ArrowRight': mover(paso, 0); break
      case 'ArrowUp': mover(0, -paso); break
      case 'ArrowDown': mover(0, paso); break
      case '+': case '=': zoomEn(W / 2, H / 2, 1.4); break
      case '-': case '_': zoomEn(W / 2, H / 2, 1 / 1.4); break
      case '0': encuadrarTodo(); break
      case 'Enter': case ' ': {
        if (!onClickMapa) return
        const [lat, lng] = deMundo(v.cx, v.cy) // centro de la vista (marcado con la mira)
        onClickMapa(r6(lat), r6(lng))
        break
      }
      default: return
    }
    e.preventDefault()
  }

  // --- Proyección a pantalla ----------------------------------------------
  const mundoAPantalla = (x: number, y: number): Pt => [(x - v.cx) * v.k + W / 2, (y - v.cy) * v.k + H / 2]
  const aPantalla = (lat: number, lng: number): Pt => {
    const [x, y] = aMundo(lat, lng)
    return mundoAPantalla(x, y)
  }
  const visible = (x: number, y: number, m = 0) => x >= -m && y >= -m && x <= W + m && y <= H + m

  // Trama sutil de calles (rejilla girada anclada al terreno, densidad adaptada al zoom).
  const trama = (() => {
    const pasos = [50, 100, 200, 400, 800, 1600, 3200, 6400, 12800, 25600]
    const s = pasos.find((p) => p * v.k >= 26) ?? pasos[pasos.length - 1]
    const R = Math.hypot(W, H) / 2 / v.k
    const c = Math.cos(ANGULO_TRAMA)
    const sn = Math.sin(ANGULO_TRAMA)
    const uC = v.cx * c + v.cy * sn
    const vC = -v.cx * sn + v.cy * c
    let menor = ''
    let mayor = ''
    const linea = (a: Pt, b: Pt) => {
      const p = mundoAPantalla(a[0], a[1])
      const q = mundoAPantalla(b[0], b[1])
      return `M${r1(p[0])} ${r1(p[1])}L${r1(q[0])} ${r1(q[1])}`
    }
    for (let u = Math.ceil((uC - R) / s) * s; u <= uC + R; u += s) {
      const d = linea([u * c - (vC - R) * sn, u * sn + (vC - R) * c], [u * c - (vC + R) * sn, u * sn + (vC + R) * c])
      if (Math.round(u / s) % 4 === 0) mayor += d
      else menor += d
    }
    for (let w = Math.ceil((vC - R) / s) * s; w <= vC + R; w += s) {
      const d = linea([(uC - R) * c - w * sn, (uC - R) * sn + w * c], [(uC + R) * c - w * sn, (uC + R) * sn + w * c])
      if (Math.round(w / s) % 4 === 0) mayor += d
      else menor += d
    }
    return { menor, mayor }
  })()

  // Barra de escala (sube encima de la leyenda cuando esta ocupa la esquina inferior izquierda).
  const metrosEscala = escalaRedonda(100 / v.k)
  const pxEscala = metrosEscala * v.k
  const textoEscala = metrosEscala >= 1000 ? `${metrosEscala / 1000} km` : `${metrosEscala} m`
  const escalaY = ley && ley.x < pxEscala + 34 ? ley.y - 8 : H - 12

  // Vialidades de ejemplo; el nombre sigue la vía (textPath) a la mitad de su tramo visible más largo.
  const anchoVia = limitar(v.k * 30, 3.5, 13)
  const yMaxVia = ley ? Math.min(H - 40, ley.y - 6) : H - 40
  const vias = mostrarVialidades
    ? VIALIDADES.map((via, i) => {
      let pts = via.puntos.map(([la, ln]) => aPantalla(la, ln))
      if (pts[0][0] > pts[pts.length - 1][0]) pts = [...pts].reverse() // texto siempre legible (izq → der)
      const tw = anchoTexto(via.nombre, 10.5) + 12
      const t = tramoVisible(pts, 24, 52, W - 24, yMaxVia)
      const rotulo = t && t[1] - t[0] > tw + 24 ? (t[0] + t[1]) / 2 : null
      return { id: `${uid}-via${i}`, nombre: via.nombre, d: trazo(pts), rotulo }
    })
    : []

  const fsZona = limitar(10 + v.k * 45, 11, 15)

  // Datos válidos (coordenadas finitas) proyectados a pantalla.
  const marcadoresValidos = marcadores.filter((m) => finito(m.lat, m.lng))
  const cercano = (p: Punto) => {
    const [x, y] = aMundo(p[0], p[1])
    let mejor: MarcadorMapa | null = null
    let dMin = 80
    for (const m of marcadoresValidos) {
      const [mx, my] = aMundo(m.lat, m.lng)
      const d = Math.hypot(mx - x, my - y)
      if (d < dMin) { dMin = d; mejor = m }
    }
    return mejor
  }

  const lineasPx = lineas
    .map((l, i) => ({ l, i, validos: l.puntos.filter(([la, ln]) => finito(la, ln)) }))
    .filter(({ validos }) => validos.length >= 2)
    .map(({ l, i, validos }) => {
      const pts = validos.map(([la, ln]) => aPantalla(la, ln))
      const L = longitud(pts)
      const sel = !!l.seleccionada || seleccion === l.id
      const flecha = l.flecha ? puntoEn(pts, L > 70 ? L - 26 : L / 2) : null
      let nombre = l.etiqueta?.trim() || ''
      if (!nombre) {
        const a = cercano(validos[0])
        const b = cercano(validos[validos.length - 1])
        nombre = a && b && a !== b ? `Ruta ${a.etiqueta} → ${b.etiqueta}` : `Ruta ${i + 1}`
      }
      return {
        l, pts, L, d: trazo(pts), sel, flecha, programada: l.estilo === 'programada', nombre,
        tramo: tramoVisible(pts, 8, 8, W - 8, H - 8),
      }
    })
  const lineasOrdenadas = [...lineasPx.filter((x) => !x.sel), ...lineasPx.filter((x) => x.sel)]

  const numParada = new Map<string, number>()
  marcadoresValidos.filter((m) => m.tipo === 'parada').forEach((m, i) => numParada.set(m.id, i + 1))

  const marcadoresPx = marcadoresValidos
    .map((m, i) => {
      const [x, y] = aPantalla(m.lat, m.lng)
      const tipo = m.tipo ?? 'pin'
      const sel = seleccion === m.id
      const cuerpo: Rect = tipo === 'unidad' ? { x: x - 16, y: y - 16, w: 32, h: 32 }
        : tipo === 'parada' ? { x: x - 9, y: y - 9, w: 18, h: 18 }
          : { x: x - 15, y: y - 38, w: 30, h: 40 }
      return { m, i, x, y, tipo, sel, cuerpo, rango: (sel ? 10 : 0) + (m.destacado ? 5 : 0) + (ORDEN_TIPO[tipo] ?? 1) }
    })
    .sort((a, b) => a.rango - b.rango)
  const marcVis = marcadoresPx.filter((p) => visible(p.x, p.y, 50))

  const semPx = semaforos.filter((s) => finito(s.lat, s.lng)).map((s) => {
    const [x, y] = aPantalla(s.lat, s.lng)
    return { s, x, y, sel: seleccion === s.id, off: s.activo === false }
  })
  const semVis = semPx.filter((p) => visible(p.x, p.y, 20))
  const escPx = escuelas.filter((e) => finito(e.lat, e.lng)).map((e) => {
    const [x, y] = aPantalla(e.lat, e.lng)
    const radio = Number.isFinite(e.radio_m) ? Math.max(0, e.radio_m) : 0
    return { e, x, y, radio, sel: seleccion === e.id, off: e.activo === false, rpx: radio * v.k }
  })
  const escVis = escPx.filter((p) => visible(p.x, p.y, 20))
  const escalaSem = v.k < 0.025 ? 0.72 : v.k < 0.06 ? 0.86 : 1
  const estadoSem = (s: CapaSemaforo) => (s.activo === false ? ' · inactivo' : '')
  const estadoEsc = (e: CapaEscuela) => (e.activo === false ? ' · inactiva' : e.enHorario ? ' · en horario' : '')

  // --- Teclado: una sola parada de Tab para todos los elementos (tabindex móvil) ---
  const clicable = !!onSeleccionar
  const ordenFoco = clicable
    ? [
      ...[...marcVis].sort((a, b) => a.i - b.i).map((p) => `marcador:${p.m.id}`),
      ...lineasPx.map((p) => `linea:${p.l.id}`),
      ...semVis.map((p) => `semaforo:${p.s.id}`),
      ...escVis.map((p) => `escuela:${p.e.id}`),
    ]
    : []
  const claveSel = seleccion == null ? undefined : ordenFoco.find((k) => k.slice(k.indexOf(':') + 1) === seleccion)
  const claveTab = foco && ordenFoco.includes(foco) ? foco : (claveSel ?? ordenFoco[0])

  const enfocar = (clave: string) => {
    const el = [...(svgRef.current?.querySelectorAll<SVGElement>('[data-foco]') ?? [])].find((n) => n.dataset.foco === clave)
    el?.focus()
  }

  /** Props de accesibilidad/interacción para cualquier elemento seleccionable. */
  const interaccion = (id: string, tipo: TipoSeleccion, etiqueta: string, sel: boolean) => {
    const clave = `${tipo}:${id}`
    const realzar = {
      onPointerEnter: (ev: EventoPunteroReact) => {
        if (ev.pointerType === 'mouse' && !arrastre.current?.movido) setRealce(clave)
      },
      onPointerLeave: () => setRealce((r) => (r === clave ? null : r)),
    }
    if (!onSeleccionar) return { ...realzar, onClick: (ev: EventoRatonReact) => ev.stopPropagation() }
    return {
      ...realzar,
      role: 'button' as const,
      tabIndex: clave === claveTab ? 0 : -1,
      'data-foco': clave,
      'aria-label': etiqueta,
      'aria-pressed': sel,
      onFocus: () => {
        setFoco(clave)
        setRealce(clave)
      },
      onBlur: () => setRealce((r) => (r === clave ? null : r)),
      onClick: (ev: EventoRatonReact) => {
        ev.stopPropagation()
        if (!movido.current) onSeleccionar(id, tipo)
      },
      onKeyDown: (ev: EventoTecladoReact) => {
        const n = ordenFoco.length
        const i = ordenFoco.indexOf(clave)
        let destino: string | undefined
        switch (ev.key) {
          case 'Enter': case ' ':
            ev.preventDefault()
            ev.stopPropagation()
            onSeleccionar(id, tipo)
            return
          case 'ArrowRight': case 'ArrowDown': destino = ordenFoco[(i + 1) % n]; break
          case 'ArrowLeft': case 'ArrowUp': destino = ordenFoco[(i - 1 + n) % n]; break
          case 'Home': destino = ordenFoco[0]; break
          case 'End': destino = ordenFoco[n - 1]; break
          case 'Escape':
            ev.preventDefault()
            ev.stopPropagation()
            svgRef.current?.focus()
            return
          default: return
        }
        ev.preventDefault()
        ev.stopPropagation()
        if (destino) enfocar(destino)
      },
    }
  }

  // --- Rótulos: colocación voraz por prioridad -----------------------------
  // Obstáculos duros (UI superpuesta medida, cuerpos de marcadores y rótulos ya puestos) y blandos
  // (trazo de rutas, semáforos, escuelas): primero se busca un hueco que no tape nada; si no existe,
  // uno que solo evite lo duro; los rótulos secundarios se ocultan (y aparecen al pasar el ratón o enfocar).
  const uiDuros: Rect[] = [
    holgura(ui.insignia ?? { x: 10, y: 10, w: 226, h: 28 }),
    holgura(ui.controles ?? { x: W - 48, y: 10, w: 38, h: 112 }),
    { x: 0, y: escalaY - 32, w: pxEscala + 30, h: 38 },
  ]
  if (ley) uiDuros.push(holgura(ley))
  const duros: Rect[] = [...uiDuros]
  marcVis.forEach((p) => visible(p.x, p.y, 20) && duros.push(p.cuerpo))
  const blandos = crearRejilla()
  lineasPx.forEach(({ pts }) => {
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1]
      const [x1, y1] = pts[i]
      const c = recortar(x0, y0, x1, y1, -10, -10, W + 10, H + 10)
      if (!c) continue
      const n = Math.max(1, Math.ceil((Math.hypot(x1 - x0, y1 - y0) * (c[1] - c[0])) / 12))
      for (let j = 0; j <= n; j++) {
        const t = c[0] + ((c[1] - c[0]) * j) / n
        blandos.agregar({ x: x0 + (x1 - x0) * t - 5, y: y0 + (y1 - y0) * t - 5, w: 10, h: 10 })
      }
    }
  })
  semVis.forEach((p) => blandos.agregar({ x: p.x - 7, y: p.y - 13, w: 14, h: 26 }))
  escVis.forEach((p) => blandos.agregar({ x: p.x - 12, y: p.y - 12, w: 24, h: 24 }))

  const h = 22
  const dentro = (r: Rect) => r.x >= 4 && r.y >= 4 && r.x + r.w <= W - 4 && r.y + r.h <= H - 4
  const libre = (r: Rect, lista: Rect[]) => !lista.some((o) => choca(o, r))
  const elegir = (cands: Rect[], opcional: boolean) =>
    cands.find((r) => dentro(r) && libre(r, duros) && !blandos.choca(r))
    ?? cands.find((r) => dentro(r) && libre(r, duros))
    ?? (opcional ? null : (cands.find(dentro) ?? cands[0]))
  /** Candidatos alrededor de un cuerpo centrado en (x, cy): derecha, izquierda, arriba, abajo y diagonales. */
  const alrededor = (x: number, cy: number, rx: number, arriba: number, abajo: number, w: number): Rect[] => [
    { x: x + rx + 4, y: cy - h / 2, w, h },
    { x: x - rx - 4 - w, y: cy - h / 2, w, h },
    { x: x - w / 2, y: cy - arriba - 4 - h, w, h },
    { x: x - w / 2, y: cy + abajo + 4, w, h },
    { x: x + rx, y: cy - arriba - h, w, h },
    { x: x + rx, y: cy + abajo, w, h },
    { x: x - rx - w, y: cy - arriba - h, w, h },
    { x: x - rx - w, y: cy + abajo, w, h },
  ]
  /** Candidatos a un lado u otro de la ruta (sin taparla), a distintas alturas de su tramo visible. */
  const junto = (pts: Pt[], tramo: [number, number] | null, L: number, w: number): Rect[] => {
    const [a, b] = tramo ?? [0, L]
    const out: Rect[] = []
    for (const f of [0.5, 0.4, 0.6, 0.3, 0.7, 0.22, 0.78]) {
      const p = puntoEn(pts, a + (b - a) * f)
      const ang = (p.ang * Math.PI) / 180
      const nx = -Math.sin(ang)
      const ny = Math.cos(ang)
      const off = Math.abs(nx) * (w / 2) + Math.abs(ny) * (h / 2) + 7
      out.push({ x: p.x + nx * off - w / 2, y: p.y + ny * off - h / 2, w, h })
      out.push({ x: p.x - nx * off - w / 2, y: p.y - ny * off - h / 2, w, h })
    }
    const m = puntoEn(pts, (a + b) / 2)
    out.push({ x: m.x - w / 2, y: m.y - h / 2, w, h })
    return out
  }

  interface Solicitud {
    prio: number; id: string; tipo: TipoSeleccion; texto: string; completo: string; fs: number; clase: string
    /** puede quedarse sin rótulo si no cabe */
    opcional: boolean
    /** solo se muestra al pasar el ratón o enfocar */
    soloRealce: boolean
    cands: (w: number) => Rect[]
  }
  const solicitudes: Solicitud[] = []
  lineasPx.forEach(({ l, pts, L, sel, nombre, tramo }) => {
    solicitudes.push({
      prio: sel ? 95 : 40, id: l.id, tipo: 'linea', texto: truncar(nombre, 34), completo: nombre, fs: 11.5,
      clase: sel ? ' mpa-ruta-etq--sel' : '', opcional: !sel, soloRealce: !l.etiqueta, cands: (w) => junto(pts, tramo, L, w),
    })
  })
  marcVis.forEach(({ m, x, y, tipo, sel }) => {
    if (!m.etiqueta || !visible(x, y, 10)) return
    const prio = sel ? 100 : m.destacado ? 80 : tipo === 'unidad' ? 60 : tipo === 'cedis' ? 55 : tipo === 'parada' ? 30 : 50
    const [cy, rx, arriba, abajo] = tipo === 'unidad' ? [y, 16, 16, 16] : tipo === 'parada' ? [y, 9, 9, 9] : [y - 23, 15, 15, 25]
    solicitudes.push({
      prio, id: m.id, tipo: 'marcador', texto: truncar(m.etiqueta), completo: m.etiqueta, fs: 12,
      clase: `${sel ? ' mpa-etq--sel' : ''}${m.destacado ? ' mpa-etq--dest' : ''}${m.completado ? ' mpa-etq--hecho' : ''}`,
      opcional: tipo === 'parada' && !sel && !m.destacado, soloRealce: false,
      cands: (w) => alrededor(x, cy, rx, arriba, abajo, w),
    })
  })
  // Semáforos y escuelas: rótulo fijo si están seleccionados/destacados; los demás solo al pasar el ratón o enfocar.
  semVis.filter((p) => visible(p.x, p.y)).forEach(({ s, x, y, sel }) => {
    const estado = estadoSem(s)
    solicitudes.push({
      prio: sel ? 90 : 20, id: s.id, tipo: 'semaforo', texto: `${truncar(s.cruce, 28)}${estado}`, completo: `${s.cruce}${estado}`, fs: 12,
      clase: sel ? ' mpa-etq--sel' : ' mpa-etq--dest', opcional: !sel, soloRealce: !sel && !s.destacado,
      cands: (w) => alrededor(x, y, 9, 14, 14, w),
    })
  })
  escVis.filter((p) => visible(p.x, p.y)).forEach(({ e, x, y, sel }) => {
    const estado = estadoEsc(e)
    solicitudes.push({
      prio: sel ? 90 : 20, id: e.id, tipo: 'escuela', texto: `${truncar(e.nombre, 28)}${estado}`, completo: `${e.nombre}${estado}`, fs: 12,
      clase: sel ? ' mpa-etq--sel' : ' mpa-etq--escuela', opcional: !sel, soloRealce: !sel && !e.destacado,
      cands: (w) => alrededor(x, y, 12, 12, 12, w),
    })
  })

  interface Rotulo { id: string; tipo: TipoSeleccion; texto: string; r: Rect; clase: string }
  const rotulos: Rotulo[] = []
  solicitudes
    .filter((s) => !s.soloRealce)
    .sort((a, b) => b.prio - a.prio)
    .forEach((s) => {
      const r = elegir(s.cands(anchoTexto(s.texto, s.fs) + 18), s.opcional)
      if (!r) return
      duros.push(r)
      rotulos.push({ id: s.id, tipo: s.tipo, texto: s.texto, r, clase: s.clase })
    })
  const colocados = new Set(rotulos.map((r) => `${r.tipo}:${r.id}`))

  // Rótulo emergente (ratón encima o foco de teclado) para nombres ocultos o recortados.
  let emergente: Rotulo | null = null
  if (realce) {
    const s = solicitudes.find((x) => `${x.tipo}:${x.id}` === realce)
    const puesto = rotulos.find((r) => `${r.tipo}:${r.id}` === realce)
    if (s && (!puesto || s.completo !== s.texto)) {
      const texto = truncar(s.completo, 64)
      const w = anchoTexto(texto, s.fs) + 18
      const cands = puesto
        ? [{ x: puesto.r.x + puesto.r.w / 2 - w / 2, y: puesto.r.y, w, h }, ...s.cands(w)]
        : s.cands(w)
      const r = cands.find((c) => dentro(c) && libre(c, uiDuros)) ?? cands.find(dentro) ?? cands[0]
      emergente = { id: s.id, tipo: s.tipo, texto, r, clase: `${s.clase} mpa-etq--emergente` }
    }
  }
  const ocultoPor = emergente ? `${emergente.tipo}:${emergente.id}` : null
  const rotulosLinea = rotulos.filter((r) => r.tipo === 'linea' && `${r.tipo}:${r.id}` !== ocultoPor)
  const rotulosPuntos = rotulos.filter((r) => r.tipo !== 'linea' && `${r.tipo}:${r.id}` !== ocultoPor)

  const sombra = `url(#${uid}-sombra)`
  const sombraSuave = `url(#${uid}-suave)`

  const claseSvg = `mpa-svg${onClickMapa ? ' mpa-svg--clic' : ''}${arrastrando ? ' mpa-svg--arrastrando' : ''}`

  const pildora = ({ id, tipo, texto, r, clase }: Rotulo, base: string) => (
    <g
      key={`${tipo}-${id}${clase.includes('emergente') ? '-e' : ''}`}
      className={`${base}${clase}`}
      aria-hidden
      onClick={(ev) => { ev.stopPropagation(); if (!movido.current) onSeleccionar?.(id, tipo) }}
      style={{ cursor: clicable ? 'pointer' : undefined }}
    >
      <rect x={r1(r.x)} y={r1(r.y)} width={r1(r.w)} height={r.h} rx={r.h / 2} filter={sombraSuave} />
      <text x={r1(r.x + r.w / 2)} y={r1(r.y + r.h / 2)} dy="0.35em" textAnchor="middle">{texto}</text>
    </g>
  )

  return (
    <div
      ref={contRef}
      className={`mpa${leyenda ? ' mpa--con-leyenda' : ''}${angosto ? ' mpa--angosto' : ''} ${className}`}
      style={{ height: alto }}
    >
      <svg
        ref={svgRef}
        className={claseSvg}
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        role="group"
        aria-roledescription="mapa"
        aria-label={ariaLabel}
        aria-describedby={`${uid}-ayuda`}
        tabIndex={0}
        onPointerDown={alPresionar}
        onPointerMove={alMover}
        onPointerUp={alSoltar}
        onPointerCancel={alSoltar}
        onLostPointerCapture={alSoltar}
        onClick={alClicFondo}
        onKeyDown={alTeclaMapa}
      >
        <defs>
          <filter id={`${uid}-sombra`} x="-60%" y="-60%" width="220%" height="220%">
            <feDropShadow dx="0" dy="1.5" stdDeviation="1.6" floodColor="#171717" floodOpacity="0.28" />
          </filter>
          <filter id={`${uid}-suave`} x="-20%" y="-40%" width="140%" height="190%">
            <feDropShadow dx="0" dy="1" stdDeviation="1.3" floodColor="#171717" floodOpacity="0.14" />
          </filter>
        </defs>

        {/* Fondo y trama */}
        <rect className="mpa-fondo" x={0} y={0} width={W} height={H} />
        <path className="mpa-trama" d={trama.menor} />
        <path className="mpa-trama mpa-trama--mayor" d={trama.mayor} />

        {/* Vialidades principales de ejemplo */}
        <g className="mpa-vias" aria-hidden>
          {vias.map((via) => <path key={`b${via.nombre}`} className="mpa-via-borde" d={via.d} strokeWidth={anchoVia + 2.5} />)}
          {vias.map((via) => <path key={`f${via.nombre}`} id={via.id} className="mpa-via" d={via.d} strokeWidth={anchoVia} />)}
          {vias.map((via) => via.rotulo !== null && (
            <text key={`t${via.nombre}`} className="mpa-via-nombre" textAnchor="middle" dy="0.35em">
              <textPath href={`#${via.id}`} startOffset={r1(via.rotulo)}>{via.nombre}</textPath>
            </text>
          ))}
        </g>

        {/* Zonas de ejemplo (encima de las vías, con halo) */}
        <g className="mpa-zonas" aria-hidden>
          {ZONAS.map((z) => {
            const [x, y] = aPantalla(z.lat, z.lng)
            if (!visible(x, y, 120)) return null
            return (
              <text key={z.nombre} className="mpa-zona" x={r1(x)} y={r1(y)} textAnchor="middle" style={{ fontSize: fsZona }}>
                {z.nombre.toLocaleUpperCase('es-MX')}
              </text>
            )
          })}
        </g>

        {/* Zonas escolares: círculo con el radio real escalado */}
        <g className="mpa-escuelas-zonas" aria-hidden>
          {escPx.map(({ e, x, y, sel, off, rpx }) => rpx >= 3 && visible(x, y, rpx + 10) && (
            <circle
              key={e.id}
              className={`mpa-escuela-zona${off ? ' mpa-escuela-zona--off' : ''}${!off && e.enHorario ? ' mpa-escuela-zona--horario' : ''}${e.destacado || sel ? ' mpa-escuela-zona--dest' : ''}`}
              cx={r1(x)} cy={r1(y)} r={r1(rpx)}
            />
          ))}
        </g>

        {/* Rutas */}
        <g className="mpa-lineas">
          {lineasOrdenadas.map(({ l, d, sel, flecha, programada, nombre }) => {
            const titulo = `${nombre} · ${programada ? 'programada' : 'activa'}${sel ? ' · seleccionada' : ''}`
            return (
              <g
                key={l.id}
                className={`mpa-linea mpa-linea--${programada ? 'programada' : 'activa'}${sel ? ' mpa-linea--sel' : ''}${clicable ? ' mpa-sel' : ''}`}
                {...interaccion(l.id, 'linea', titulo, sel)}
              >
                <title>{titulo}</title>
                <path className="mpa-linea-foco" d={d} />
                <path className="mpa-linea-casco" d={d} />
                <path className="mpa-linea-trazo" d={d} />
                {sel && !programada && <path className="mpa-flujo" d={d} />}
                {flecha && (
                  <path
                    className="mpa-flecha"
                    d="M8 0L-6 -7L-2.5 0L-6 7Z"
                    transform={`translate(${r1(flecha.x)} ${r1(flecha.y)}) rotate(${r1(flecha.ang)})${sel ? ' scale(1.2)' : ''}`}
                  />
                )}
                <path className="mpa-linea-hit" d={d} />
              </g>
            )
          })}
        </g>

        {/* Semáforos */}
        <g className="mpa-semaforos">
          {semVis.map(({ s, x, y, sel, off }) => {
            const titulo = `Semáforo (demo) · ${s.cruce} · ${off ? 'inactivo' : 'activo'}`
            return (
              <g
                key={s.id}
                className={`mpa-semaforo${off ? ' mpa-semaforo--off' : ''}${sel ? ' mpa-semaforo--sel' : ''}${clicable ? ' mpa-sel' : ''}`}
                transform={`translate(${r1(x)} ${r1(y)}) scale(${escalaSem})`}
                {...interaccion(s.id, 'semaforo', titulo, sel)}
              >
                <title>{titulo}</title>
                {(sel || s.destacado) && <circle className="mpa-semaforo-halo" r={16} />}
                <rect className="mpa-hit" x={-12} y={-16} width={24} height={32} />
                <rect className="mpa-semaforo-caja" x={-5.5} y={-12.5} width={11} height={25} rx={5.5} filter={sombraSuave} />
                <circle className="mpa-luz mpa-luz--roja" cy={-6.4} r={2.7} />
                <circle className="mpa-luz" cy={0} r={2.7} />
                <circle className="mpa-luz" cy={6.4} r={2.7} />
                {off && (
                  <g className="mpa-tachado" aria-hidden>
                    <path className="mpa-tachado-casco" d="M-8.5 10.5L8.5 -10.5" />
                    <path className="mpa-tachado-trazo" d="M-8.5 10.5L8.5 -10.5" />
                  </g>
                )}
                <rect className="mpa-foco" x={-10} y={-17} width={20} height={34} rx={10} />
              </g>
            )
          })}
        </g>

        {/* Insignias de escuela */}
        <g className="mpa-escuelas">
          {escVis.map(({ e, x, y, sel, off, radio }) => {
            const horario = off ? ' · inactiva' : e.enHorario ? ' · en horario escolar' : e.enHorario === false ? ' · fuera de horario' : ''
            const titulo = `Zona escolar (demo) · ${e.nombre} · radio ${Math.round(radio)} m${horario}`
            return (
              <g
                key={e.id}
                className={`mpa-escuela${off ? ' mpa-escuela--off' : ''}${e.destacado ? ' mpa-escuela--dest' : ''}${sel ? ' mpa-escuela--sel' : ''}${clicable ? ' mpa-sel' : ''}`}
                transform={`translate(${r1(x)} ${r1(y)})`}
                {...interaccion(e.id, 'escuela', titulo, sel)}
              >
                <title>{titulo}</title>
                <circle className="mpa-escuela-insignia" r={11.5} filter={sombraSuave} />
                <School className="mpa-icono-escuela" x={-7} y={-7} size={14} strokeWidth={2.2} aria-hidden />
                {off && (
                  <g className="mpa-tachado" aria-hidden>
                    <path className="mpa-tachado-casco" d="M-8 8L8 -8" />
                    <path className="mpa-tachado-trazo" d="M-8 8L8 -8" />
                  </g>
                )}
                {!off && e.enHorario && (
                  <g className="mpa-reloj" transform="translate(9 -9)" aria-hidden>
                    <circle r={6.5} />
                    <Clock className="mpa-reloj-icono" x={-4.5} y={-4.5} size={9} strokeWidth={2.75} aria-hidden />
                  </g>
                )}
                <circle className="mpa-foco" r={16} />
              </g>
            )
          })}
        </g>

        {/* Marcadores */}
        <g className="mpa-marcadores">
          {marcVis.map(({ m, x, y, tipo, sel }) => {
            const nombreTipo = NOMBRE_TIPO[tipo] ?? 'Ubicación'
            const num = numParada.get(m.id)
            const titulo = `${m.etiqueta} · ${nombreTipo}${tipo === 'parada' && num ? ` ${num}` : ''}${m.completado ? ' · visitada' : ''}${m.destacado ? ' · destacado' : ''}`
            const clase = `mpa-m mpa-m--${tipo}${m.destacado ? ' mpa-m--dest' : ''}${m.completado ? ' mpa-m--hecho' : ''}${sel ? ' mpa-m--sel' : ''}${clicable ? ' mpa-sel' : ''}`
            const Icono = tipo === 'cedis' ? Warehouse : tipo === 'sucursal' ? Building2 : MapPin
            // Parada sin rótulo visible: muestra su número (orden entre las paradas) para relacionarla con la lista.
            const mostrarNum = tipo === 'parada' && !m.completado && !!num && num < 100 && !colocados.has(`marcador:${m.id}`)
            return (
              <g key={m.id} className={clase} transform={`translate(${r1(x)} ${r1(y)})`} {...interaccion(m.id, 'marcador', titulo, sel)}>
                <title>{titulo}</title>
                {tipo === 'unidad' ? (
                  <>
                    {m.destacado && <circle className="mpa-pulso" r={15} />}
                    <g className="mpa-cuerpo">
                      <circle className="mpa-unidad-cuerpo" r={15} filter={sombra} />
                      <Truck className="mpa-icono" x={-8.5} y={-8.5} size={17} strokeWidth={2.2} aria-hidden />
                      {sel && <circle className="mpa-anillo" r={19.5} />}
                    </g>
                    <circle className="mpa-foco" r={23} />
                  </>
                ) : tipo === 'parada' ? (
                  <>
                    <circle className="mpa-hit" r={13} />
                    <g className="mpa-cuerpo">
                      <circle className="mpa-parada-punto" r={mostrarNum ? 8.5 : 7.5} filter={sombraSuave} />
                      {m.completado
                        ? <Check className="mpa-icono" x={-5} y={-5} size={10} strokeWidth={3.5} aria-hidden />
                        : mostrarNum
                          ? <text className="mpa-parada-num" dy="0.35em" textAnchor="middle">{num}</text>
                          : <circle className="mpa-parada-centro" r={2.8} />}
                      {sel && <circle className="mpa-anillo" r={12.5} />}
                    </g>
                    <circle className="mpa-foco" r={15.5} />
                  </>
                ) : (
                  <>
                    <ellipse className="mpa-suelo" rx={6} ry={2.2} />
                    <g className="mpa-cuerpo">
                      <path className="mpa-pin-forma" d={PIN} filter={sombra} />
                      <Icono className="mpa-icono" x={-8} y={-31} size={16} strokeWidth={2.2} aria-hidden />
                      {sel && <circle className="mpa-anillo" cy={-23} r={18.5} />}
                    </g>
                    <circle className="mpa-foco" cy={-23} r={21} />
                  </>
                )}
              </g>
            )
          })}
        </g>

        {/* Rótulos de rutas */}
        <g className="mpa-rotulos-lineas">
          {rotulosLinea.map((r) => pildora(r, 'mpa-ruta-etq'))}
        </g>

        {/* Rótulos de marcadores, semáforos y escuelas (+ rótulo emergente encima de todo) */}
        <g className="mpa-rotulos">
          {rotulosPuntos.map((r) => pildora(r, 'mpa-etq'))}
          {emergente && pildora(emergente, emergente.tipo === 'linea' ? 'mpa-ruta-etq' : 'mpa-etq')}
        </g>

        {/* Mira para elegir el centro con el teclado (visible con el mapa enfocado) */}
        {onClickMapa && (
          <g className="mpa-mira" transform={`translate(${r1(W / 2)} ${r1(H / 2)})`} aria-hidden>
            <circle className="mpa-mira-casco" r={11} />
            <path className="mpa-mira-casco" d="M-19 0H-7M7 0H19M0 -19V-7M0 7V19" />
            <circle className="mpa-mira-trazo" r={11} />
            <path className="mpa-mira-trazo" d="M-19 0H-7M7 0H19M0 -19V-7M0 7V19" />
            <text className="mpa-mira-texto" y={36} textAnchor="middle">Enter: elegir este punto</text>
          </g>
        )}

        {/* Escala aproximada */}
        <g className="mpa-escala" transform={`translate(12 ${r1(escalaY)})`} aria-hidden>
          <rect className="mpa-escala-fondo" x={-6} y={-26} width={r1(pxEscala + 12)} height={30} rx={6} />
          <text x={0} y={-12}>{textoEscala}</text>
          <path className="mpa-escala-barra" d={`M0 -7V-2H${r1(pxEscala)}V-7`} />
        </g>
      </svg>

      <p id={`${uid}-ayuda`} className="sr-only">
        Mapa esquemático de demostración. Con el mapa enfocado usa las flechas para desplazarte, + y − para acercar o alejar y 0 para
        encuadrar. Con el ratón, arrastra para mover y usa Ctrl + rueda para acercar; en pantallas táctiles usa dos dedos.
        {onSeleccionar ? ' Pulsa Tab para entrar a los elementos del mapa, recórrelos con las flechas, selecciona con Enter y vuelve al mapa con Escape.' : ''}
        {onClickMapa ? ' Para elegir una ubicación haz clic en el fondo del mapa, o pulsa Enter con el mapa enfocado para elegir el centro, marcado con una mira.' : ''}
      </p>

      <div ref={insigniaRef} className="mpa-insignia">
        <EtiquetaDemo>
          <IconoMapa size={12} aria-hidden />
          Mapa esquemático · demo
        </EtiquetaDemo>
      </div>

      <div ref={controlesRef} className="mpa-controles" role="group" aria-label="Controles del mapa">
        <button type="button" className="mpa-ctrl" onClick={() => zoomEn(W / 2, H / 2, 1.5)} disabled={v.k >= K_MAX} aria-label="Acercar" title="Acercar">
          <Plus size={18} aria-hidden />
        </button>
        <button type="button" className="mpa-ctrl" onClick={() => zoomEn(W / 2, H / 2, 1 / 1.5)} disabled={v.k <= K_MIN} aria-label="Alejar" title="Alejar">
          <Minus size={18} aria-hidden />
        </button>
        <button type="button" className="mpa-ctrl" onClick={encuadrarTodo} aria-label="Encuadrar todo el contenido" title="Encuadrar">
          <LocateFixed size={17} aria-hidden />
        </button>
      </div>

      {aviso && <div className="mpa-aviso" aria-hidden="true">{aviso}</div>}

      {leyenda && <div ref={leyendaRef} className="mpa-leyenda">{leyenda}</div>}
    </div>
  )
}
