// CONTRATO: escena 3D interactiva de la carga dentro del vehículo (React Three Fiber). Se carga con React.lazy.
// Espacio 3D en el que el usuario se puede MOVER (orbitar o recorrer el interior en primera persona) para ver si cabe una caja más.
// Convención en METROS (ver ModeloVehiculo3D): interior de x=0 (pared frontal) a x=largo_m (puertas), y=0 piso a alto_m,
// z de -ancho_m/2 a +ancho_m/2. El empaque viene en cm con z desde la pared izquierda: z3D = z/100 - ancho/2 + a/200.
import {
  Component, Suspense, type ComponentProps, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type ErrorInfo, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode, type RefObject,
} from 'react'
import { Canvas, invalidate, useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { Html, Line, OrbitControls } from '@react-three/drei'
import * as THREE from 'three'
import {
  AlertTriangle, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Boxes, ChevronsDown, ChevronsUp, CircleCheck, CircleX,
  Columns3, Crosshair, DoorOpen, Eye, EyeOff, Footprints, Keyboard, Layers, MonitorX, Package, Palette, PanelTop, Rotate3d,
  RotateCcw, RotateCw, Ruler, ScanEye, Truck, Weight,
} from 'lucide-react'
import type { ModeloVehiculo } from '../../lib/api'
import type { CajaColocada, ItemEmpaque, PruebaCaja, ResultadoEmpaque } from '../../lib/empaque'
import ModeloVehiculo3D, { alturaPiso } from '../vehiculos3d/ModeloVehiculo3D'
import { EtiquetaDemo } from '../ui'
import { fmtKg, fmtNum, fmtPct } from '../../lib/format'
import './EscenaCarga3D.css'

/* =====================================================================================
 * CONFIG — todas las constantes visuales (cámara, colores, alturas, velocidades).
 * Ajusta aquí para empatar con la referencia visual.
 * ===================================================================================== */
const CONFIG = {
  camara: {
    fov: 45, // grados, modo Orbitar
    fovRecorrer: 70, // grados, modo Recorrer el interior
    cerca: 0.03,
    lejos: 300,
    factorDistancia: 0.85, // distancia de las vistas rápidas = tamaño mayor × factor + extra
    distanciaExtra: 1.2,
    duracionTransicionS: 0.6, // transición entre vistas (0 con prefers-reduced-motion)
  },
  vistas: {
    // distancia = medida × factor + extra (m)
    traseraFactor: 1.5, // × max(ancho, alto), desde las puertas
    traseraAlto: 0.85, // × alto interior
    lateralFactor: 0.75, // × largo, desde la pared lateral
    lateralAlto: 0.7,
    superiorFactor: 0.75, // × largo, sobre el techo
    extra: 0.8,
  },
  orbita: {
    distanciaMin: 0.5,
    distanciaMax: 45,
    anguloPolarMax: Math.PI * 0.56, // no dejar pasar la cámara bajo el suelo
    pasoGiroRad: Math.PI / 18, // flechas en modo Orbitar
    factorZoom: 1.15, // + / −
    amortiguar: true, // damping (se apaga con prefers-reduced-motion)
  },
  recorrer: {
    alturaOjo: 1.5, // altura inicial de la vista sobre el piso de carga (m); se limita al alto interior
    alturaOjoMin: 0.2,
    radio: 0.16, // medio ancho horizontal del volumen de colisión de la cámara (m)
    radioVertical: 0.08, // medio alto del volumen de colisión (m): permite asomarse sobre las cajas
    velocidad: 1.3, // m/s caminando
    velocidadGiro: 1.7, // rad/s con Q/E
    velocidadVertical: 0.8, // m/s con R/F
    sensibilidadArrastre: 0.005, // rad por píxel
    pitchMax: 1.25, // rad
    salidaPuertas: 0.7, // cuánto se puede salir por las puertas (m)
    pasoTeclado: 0.25, // paso discreto (botones con teclado) en m
    pasoGiro: Math.PI / 12,
    pasoVertical: 0.1,
    deltaMax: 0.1, // s, tope por cuadro (equipos lentos)
  },
  colores: {
    fondo: '#FAFAFA',
    suelo: '#EFEFEF',
    pisoCarga: '#E5E5E5',
    rejilla: '#A3A3A3',
    contorno: '#525252',
    paredInterior: '#FFFFFF',
    aristas: '#171717',
    resalte: '#C41230',
    seleccion: '#171717',
    calorMin: '#FFFFFF', // mapa de calor por peso: de blanco…
    calorMax: '#C41230', // …a rojo
    fantasmaCabe: '#FFFFFF',
    contornoCabe: '#171717',
    fantasmaNoCabe: '#C41230',
    contornoNoCabe: '#9B0E26',
    medidas: '#404040',
    libre: '#C41230',
    // paleta de respaldo por producto (sin verdes, por marca)
    paleta: ['#C41230', '#404040', '#B45309', '#1D4ED8', '#7C3AED', '#DB2777', '#9B0E26', '#A3A3A3', '#F59E0B', '#525252'],
  },
  cajas: { separacion: 0.008, opacidadAristas: 0.55, rugosidad: 0.85 },
  fantasma: { opacidadCabe: 0.35, opacidadNoCabe: 0.45, holguraBoca: 0.2, medidaDefectoCm: 40 },
  paredes: { opacidadInterior: 0.22 },
  luces: { ambiente: 0.7, hemisferio: 0.45, direccional: 1.1, posicionDireccional: [6, 9, 5] as [number, number, number] },
  rejilla: { paso: 0.5, opacidad: 0.55 },
  medidas: { separacion: 0.14, grosor: 1.5, grosorLibre: 2.5 },
  /** mapa de calor por peso: escala ABSOLUTA de 0 kg a max(caja más pesada, refKg) */
  calor: { refKg: 25, empateKg: 0.05 },
  /** «Peso en 3D»: centro de gravedad y peso por tramo (barras en el suelo junto al vehículo) */
  peso3D: {
    cgColor: '#C41230',
    cgRadio: 0.07, // m
    cgLinea: '#C41230',
    cgGrosorLinea: 0.012, // radio (m) de la línea vertical al piso
    cgAnillo: 0.16, // radio del anillo en el piso de carga (m)
    tramoColorMin: '#FFFFFF',
    tramoColorMax: '#C41230',
    tramoAncho: 0.45, // m (sobre z)
    tramoSeparacionLateral: 0.55, // m desde la pared derecha (lado +z)
    tramoHueco: 0.03, // m entre tramos
    tramoAltoMin: 0.015, // m (tramo vacío)
    tramoAltoMax: 0.6, // m (tramo más cargado)
    tramoContorno: '#525252',
  },
  tip: { altura: 0.04 },
  leyendaMax: 8,
  sueloTam: 240, // lado del plano de suelo (m)
  dpr: [1, 2] as [number, number],
}

/* ============================== Tipos y utilidades ============================== */

export interface EscenaCarga3DProps {
  modelo: ModeloVehiculo
  codigo: string
  empaque: ResultadoEmpaque
  /** caja de prueba «¿cabe una más?»: fantasma translúcido si cabe, rojo en la boca de la caja si no */
  prueba?: PruebaCaja | null
  /** color de las cajas: por producto o mapa de calor por peso */
  colorPor?: 'producto' | 'peso'
  alto?: number | string
  /** (opcional) descripción por SKU para el tooltip */
  descripciones?: Record<string, string>
  /** (opcional) producto probado: da medidas al fantasma rojo cuando no cabe */
  pruebaItem?: ItemEmpaque | null
  /** (opcional) aviso cuando el usuario cambia el color desde la escena */
  onColorPorChange?: (v: 'producto' | 'peso') => void
  /** (opcional) capacidad (kg) con la que se armó el contenedor del empaque. Si falta se deduce de
   *  empaque.peso_kg / pct_peso y, al final, de modelo.capacidad_kg. */
  capacidadKg?: number
}

type Modo = 'orbitar' | 'recorrer'
type Vehiculo = 'completo' | 'transparente' | 'caja'
type IdVista = 'inicial' | 'trasera' | 'lateral' | 'superior'
type Accion = 'adelante' | 'atras' | 'izq' | 'der' | 'girarIzq' | 'girarDer' | 'subir' | 'bajar'
type CmdOrbita = { tipo: 'girar'; az: number; pol: number } | { tipo: 'zoom'; f: number }
interface EstadoCaminante { x: number; y: number; z: number; yaw: number; pitch: number }
interface Caja3D { i: number; c: CajaColocada; p: [number, number, number]; s: [number, number, number] }
interface ControlesOrbita { target: THREE.Vector3; update: () => void }

const TECLAS_CAMINAR: Record<string, Accion> = {
  KeyW: 'adelante', ArrowUp: 'adelante', KeyS: 'atras', ArrowDown: 'atras',
  KeyA: 'izq', ArrowLeft: 'izq', KeyD: 'der', ArrowRight: 'der',
  KeyQ: 'girarIzq', KeyE: 'girarDer', KeyR: 'subir', KeyF: 'bajar',
}

const GEO_CAJA = new THREE.BoxGeometry(1, 1, 1)
const GEO_ARISTAS = new THREE.EdgesGeometry(GEO_CAJA)

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const fmtM = (v: number) => `${v.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m`
const fmtCm = (v: number) => v.toLocaleString('es-MX', { maximumFractionDigits: 1 })

function aCaja3D(c: CajaColocada, i: number, anchoM: number): Caja3D {
  const sx = c.l / 100
  const sy = c.h / 100
  const sz = c.a / 100
  return { i, c, p: [c.x / 100 + sx / 2, c.y / 100 + sy / 2, c.z / 100 - anchoM / 2 + sz / 2], s: [sx, sy, sz] }
}

function hashTexto(s: string) {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return Math.abs(h)
}

/** Color por producto; si viene vacío, inválido o verde (prohibido por marca) usa la paleta de respaldo. */
function colorProducto(color: string | null | undefined, sku: string): string {
  const respaldo = CONFIG.colores.paleta[hashTexto(sku) % CONFIG.colores.paleta.length]
  const t = (color ?? '').trim()
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(t)) return respaldo
  const c = new THREE.Color(t)
  const hsl = { h: 0, s: 0, l: 0 }
  c.getHSL(hsl, THREE.SRGBColorSpace)
  const tono = hsl.h * 360
  if (hsl.s > 0.18 && tono >= 70 && tono <= 170) return respaldo
  return `#${c.getHexString(THREE.SRGBColorSpace)}`
}

function hexARgb(h: string): [number, number, number] {
  const s = h.replace('#', '')
  const n = parseInt(s.length === 3 ? s.split('').map((x) => x + x).join('') : s, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
/** Interpola en sRGB (perceptualmente más parejo que en lineal). */
function mezclarHex(a: string, b: string, t: number): string {
  const x = hexARgb(a)
  const y = hexARgb(b)
  const k = clamp(t, 0, 1)
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * k).toString(16).padStart(2, '0')).join('')}`
}

function hayWebGL(): boolean {
  try {
    if (typeof window === 'undefined' || !window.WebGLRenderingContext) return false
    const c = document.createElement('canvas')
    const gl = (c.getContext('webgl2') || c.getContext('webgl')) as WebGLRenderingContext | null
    if (!gl) return false
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return true
  } catch {
    return false
  }
}

function useMenosMovimiento(): boolean {
  const [v, setV] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    if (!mq) return
    const f = () => setV(mq.matches)
    mq.addEventListener('change', f)
    return () => mq.removeEventListener('change', f)
  }, [])
  return v
}

function posicionVista(id: IdVista, L: number, W: number, A: number): THREE.Vector3 {
  const d = Math.max(L, W, A) * CONFIG.camara.factorDistancia + CONFIG.camara.distanciaExtra
  const V = CONFIG.vistas
  switch (id) {
    case 'trasera':
      return new THREE.Vector3(L + Math.max(W, A) * V.traseraFactor + V.extra, A * V.traseraAlto, W * 0.08)
    case 'lateral':
      return new THREE.Vector3(L / 2, A * V.lateralAlto, W / 2 + L * V.lateralFactor + V.extra)
    case 'superior':
      return new THREE.Vector3(L / 2, A + L * V.superiorFactor + V.extra, 0.02)
    default:
      return new THREE.Vector3(L + d * 0.55, A + d * 0.4, W / 2 + d * 0.7)
  }
}

/** ¿El volumen de la cámara (cubo de medio lado r centrado en el ojo) choca con alguna caja? */
function chocaConCajas(x: number, y: number, z: number, r: number, cajas: Caja3D[]): boolean {
  const rv = CONFIG.recorrer.radioVertical
  for (const k of cajas) {
    if (
      Math.abs(x - k.p[0]) < k.s[0] / 2 + r &&
      Math.abs(y - k.p[1]) < k.s[1] / 2 + rv &&
      Math.abs(z - k.p[2]) < k.s[2] / 2 + r
    ) return true
  }
  return false
}

/** Cuánto se mete el volumen de la cámara en las cajas (suma de la menor penetración por caja). 0 = libre. */
function penetracion(x: number, y: number, z: number, r: number, cajas: Caja3D[]): number {
  const rv = CONFIG.recorrer.radioVertical
  let total = 0
  for (const k of cajas) {
    const px = k.s[0] / 2 + r - Math.abs(x - k.p[0])
    const py = k.s[1] / 2 + rv - Math.abs(y - k.p[1])
    const pz = k.s[2] / 2 + r - Math.abs(z - k.p[2])
    if (px > 0 && py > 0 && pz > 0) total += Math.min(px, py, pz)
  }
  return total
}

/** Punto libre más cercano (misma altura de vista) dentro de los límites; si no hay, afuera junto a las puertas. */
function puntoLibreCercano(
  e: { x: number; y: number; z: number },
  cajas: Caja3D[],
  r: number,
  lim: { xMin: number; xMax: number; zMin: number; zMax: number },
  L: number,
): { x: number; y: number; z: number } {
  if (!chocaConCajas(e.x, e.y, e.z, r, cajas)) return e
  const paso = 0.1
  const cand: { x: number; z: number; d: number }[] = []
  for (let x = lim.xMin; x <= lim.xMax + 1e-6; x += paso) {
    for (let z = lim.zMin; z <= lim.zMax + 1e-6; z += paso) cand.push({ x, z, d: (x - e.x) ** 2 + (z - e.z) ** 2 })
  }
  cand.sort((a, b) => a.d - b.d)
  for (const c of cand) if (!chocaConCajas(c.x, e.y, c.z, r, cajas)) return { x: c.x, y: e.y, z: c.z }
  return { x: Math.min(L + 0.35, lim.xMax), y: e.y, z: 0 }
}

/** Distancia libre al frente (horizontal) hasta una caja o pared. */
function libreAlFrente(e: EstadoCaminante, cajas: Caja3D[], L: number, W: number): { d: number; que: string } {
  const fx = -Math.sin(e.yaw)
  const fz = -Math.cos(e.yaw)
  if (e.x > L && fx >= 0) return { d: Infinity, que: 'afuera de la caja' }
  let best = Infinity
  let que = ''
  const prueba = (t: number, q: string) => {
    if (t >= 0 && t < best) { best = t; que = q }
  }
  if (fx < -1e-6) prueba((0 - e.x) / fx, 'la pared frontal')
  if (fx > 1e-6 && e.x < L) prueba((L - e.x) / fx, 'las puertas')
  if (fz > 1e-6) prueba((W / 2 - e.z) / fz, 'la pared derecha')
  if (fz < -1e-6) prueba((-W / 2 - e.z) / fz, 'la pared izquierda')
  for (const k of cajas) {
    const rv = CONFIG.recorrer.radioVertical
    if (e.y + rv <= k.p[1] - k.s[1] / 2 || e.y - rv >= k.p[1] + k.s[1] / 2) continue
    let tmin = -Infinity
    let tmax = Infinity
    const ejes: [number, number, number, number][] = [
      [e.x, fx, k.p[0] - k.s[0] / 2, k.p[0] + k.s[0] / 2],
      [e.z, fz, k.p[2] - k.s[2] / 2, k.p[2] + k.s[2] / 2],
    ]
    let fuera = false
    for (const [o, d, mn, mx] of ejes) {
      if (Math.abs(d) < 1e-9) {
        if (o < mn || o > mx) { fuera = true; break }
      } else {
        let t1 = (mn - o) / d
        let t2 = (mx - o) / d
        if (t1 > t2) [t1, t2] = [t2, t1]
        tmin = Math.max(tmin, t1)
        tmax = Math.min(tmax, t2)
      }
    }
    if (!fuera && tmax >= Math.max(0, tmin)) prueba(Math.max(0, tmin), `caja ${k.c.sku}`)
  }
  return { d: best, que }
}

/** Límite de error que se reinicia solo cuando cambia `resetKey` (otra unidad, modelo o empaque) o con «Reintentar». */
class LimiteError extends Component<
  { children: ReactNode; fallback: ReactNode | ((reintentar: () => void) => ReactNode); resetKey?: string },
  { fallo: boolean }
> {
  state = { fallo: false }
  static getDerivedStateFromError() {
    return { fallo: true }
  }
  componentDidCatch(e: Error, info: ErrorInfo) {
    console.error('[EscenaCarga3D]', e, info.componentStack)
  }
  componentDidUpdate(prev: { resetKey?: string }) {
    if (this.state.fallo && prev.resetKey !== this.props.resetKey) this.setState({ fallo: false })
  }
  reintentar = () => this.setState({ fallo: false })
  render() {
    if (!this.state.fallo) return this.props.children
    const f = this.props.fallback
    return typeof f === 'function' ? f(this.reintentar) : f
  }
}

/* ============================== Piezas dentro del Canvas ============================== */

function InstanciasCajas({
  cajas, colores, onHover, onElegir, arrastreRef,
}: {
  cajas: Caja3D[]
  colores: string[]
  onHover: (i: number | null) => void
  onElegir: (i: number) => void
  arrastreRef: RefObject<{ movido: number }>
}) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const n = cajas.length
  useLayoutEffect(() => {
    const m = ref.current
    if (!m) return
    const o = new THREE.Object3D()
    const col = new THREE.Color()
    const sep = CONFIG.cajas.separacion
    cajas.forEach((k, i) => {
      o.position.set(k.p[0], k.p[1], k.p[2])
      o.scale.set(Math.max(k.s[0] - sep, 0.002), Math.max(k.s[1] - sep, 0.002), Math.max(k.s[2] - sep, 0.002))
      o.updateMatrix()
      m.setMatrixAt(i, o.matrix)
      m.setColorAt(i, col.set(colores[i] ?? CONFIG.colores.paleta[0]))
    })
    m.instanceMatrix.needsUpdate = true
    if (m.instanceColor) m.instanceColor.needsUpdate = true
    m.computeBoundingSphere()
    m.computeBoundingBox()
    invalidate()
  }, [cajas, colores])

  if (n === 0) return null
  return (
    <instancedMesh
      key={n}
      ref={ref}
      args={[undefined, undefined, n]}
      onPointerMove={(e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation()
        onHover(e.instanceId ?? null)
      }}
      onPointerOut={() => onHover(null)}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation()
        if (arrastreRef.current.movido > 6 || e.instanceId == null) return
        onElegir(e.instanceId)
      }}
    >
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial roughness={CONFIG.cajas.rugosidad} metalness={0} />
    </instancedMesh>
  )
}

/** Aristas visibles de todas las cajas en un solo LineSegments. */
function AristasCajas({ cajas }: { cajas: Caja3D[] }) {
  const geo = useMemo(() => {
    const pos = new Float32Array(cajas.length * 24 * 3)
    const sep = CONFIG.cajas.separacion / 2
    let o = 0
    for (const k of cajas) {
      const mn = [k.p[0] - k.s[0] / 2 + sep, k.p[1] - k.s[1] / 2 + sep, k.p[2] - k.s[2] / 2 + sep]
      const mx = [k.p[0] + k.s[0] / 2 - sep, k.p[1] + k.s[1] / 2 - sep, k.p[2] + k.s[2] / 2 - sep]
      const esq = (b: number) => [b & 1 ? mx[0] : mn[0], b & 2 ? mx[1] : mn[1], b & 4 ? mx[2] : mn[2]]
      for (let b = 0; b < 8; b++) {
        for (const bit of [1, 2, 4]) {
          if (b & bit) continue
          const a = esq(b)
          const c = esq(b | bit)
          pos[o++] = a[0]; pos[o++] = a[1]; pos[o++] = a[2]
          pos[o++] = c[0]; pos[o++] = c[1]; pos[o++] = c[2]
        }
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    return g
  }, [cajas])
  useEffect(() => () => geo.dispose(), [geo])
  if (cajas.length === 0) return null
  return (
    <lineSegments geometry={geo} raycast={() => null}>
      <lineBasicMaterial color={CONFIG.colores.aristas} transparent opacity={CONFIG.cajas.opacidadAristas} />
    </lineSegments>
  )
}

function Contorno({ p, s, color, crecer = 0 }: { p: [number, number, number]; s: [number, number, number]; color: string; crecer?: number }) {
  return (
    <lineSegments geometry={GEO_ARISTAS} position={p} scale={[s[0] + crecer, s[1] + crecer, s[2] + crecer]} raycast={() => null}>
      <lineBasicMaterial color={color} />
    </lineSegments>
  )
}

function TipCaja({ k, descripcion }: { k: Caja3D; descripcion?: string }) {
  const c = k.c
  return (
    <Etiqueta position={[k.p[0], k.p[1] + k.s[1] / 2 + CONFIG.tip.altura, k.p[2]]} zIndexRange={[25, 0]} style={{ pointerEvents: 'none' }}>
      <div className="ec3-tip" role="tooltip">
        <strong className="ec3-tip-sku">{c.sku}</strong>
        {descripcion && <span className="ec3-tip-desc">{descripcion}</span>}
        <dl>
          <div><dt>Peso</dt><dd>{fmtKg(c.peso_kg)}</dd></div>
          <div><dt>Medidas</dt><dd>{fmtCm(c.l)} × {fmtCm(c.a)} × {fmtCm(c.h)} cm{c.rotada ? ' (girada)' : ''}</dd></div>
          <div><dt>Del frente</dt><dd>{fmtM(c.x / 100)} (pared frontal)</dd></div>
          <div><dt>Del piso</dt><dd>{fmtM(c.y / 100)}</dd></div>
          <div><dt>De la izq.</dt><dd>{fmtM(c.z / 100)} (pared izquierda)</dd></div>
        </dl>
      </div>
    </Etiqueta>
  )
}

/** Monta las etiquetas Html un tick después del primer commit (evita que drei/Html quede vacío al montar junto con el Canvas). */
function useMontado(): boolean {
  const [m, setM] = useState(false)
  useEffect(() => {
    const id = requestAnimationFrame(() => setM(true))
    return () => cancelAnimationFrame(id)
  }, [])
  return m
}

/** Html de drei montado un cuadro después del primer commit: al montar junto con el Canvas, el primer Html puede quedar vacío. */
function Etiqueta(props: ComponentProps<typeof Html>) {
  const montado = useMontado()
  return montado ? <Html {...props} /> : null
}

function Fantasma({
  prueba, item, L, W, A, libreLargo, pesoLibre,
}: {
  prueba: PruebaCaja
  item?: ItemEmpaque | null
  L: number
  W: number
  A: number
  /** largo libre en todo el ancho, de la última caja a las puertas (m) */
  libreLargo: number
  /** kg que aún aguanta la unidad (capacidad − total a bordo) */
  pesoLibre: number
}) {
  if (prueba.cabe) {
    // «cabe» sin posición: el aviso de estado ya lo dice; no se dibuja un fantasma rojo contradictorio
    if (!prueba.caja) return null
    const k = aCaja3D(prueba.caja, -1, W)
    return (
      <group>
        <mesh geometry={GEO_CAJA} position={k.p} scale={k.s} renderOrder={2} raycast={() => null}>
          <meshStandardMaterial color={CONFIG.colores.fantasmaCabe} transparent opacity={CONFIG.fantasma.opacidadCabe} depthWrite={false} />
        </mesh>
        <Contorno p={k.p} s={k.s} color={CONFIG.colores.contornoCabe} crecer={0.004} />
        <Etiqueta position={[k.p[0], k.p[1] + k.s[1] / 2 + CONFIG.tip.altura, k.p[2]]} zIndexRange={[24, 0]} style={{ pointerEvents: 'none' }}>
          <div className="ec3-etq ec3-etq--cabe">
            <CircleCheck size={15} aria-hidden />
            <span>Cabe{prueba.adicionales_max > 0 ? ` · hasta ${fmtNum(prueba.adicionales_max)} de este producto` : ''}</span>
          </div>
        </Etiqueta>
      </group>
    )
  }
  const defecto = CONFIG.fantasma.medidaDefectoCm
  const lcm = prueba.caja?.l ?? item?.largo_cm ?? defecto
  const hcm = prueba.caja?.h ?? item?.alto_cm ?? defecto
  const acm = prueba.caja?.a ?? item?.ancho_cm ?? defecto
  const s: [number, number, number] = [lcm / 100, hcm / 100, acm / 100]
  const p: [number, number, number] = [L + s[0] / 2 + CONFIG.fantasma.holguraBoca, s[1] / 2, 0]
  const texto = prueba.motivo === 'peso' ? 'No cabe: peso' : prueba.motivo === 'espacio' ? 'No cabe: espacio' : 'No cabe'
  const medidasCaja = `Caja ${fmtCm(lcm)} × ${fmtCm(acm)} × ${fmtCm(hcm)} cm (largo × ancho × alto)`
  const pesoCaja = item?.peso_kg ?? prueba.caja?.peso_kg
  const detalle =
    prueba.motivo === 'peso'
      ? `${pesoCaja != null ? `pesa ${fmtKg(Math.round(pesoCaja * 10) / 10)} · ` : ''}quedan ${fmtKg(Math.max(0, Math.round(pesoLibre * 10) / 10))} libres`
      : `${medidasCaja} · alto interior ${fmtM(A)} · libre en todo el ancho hasta las puertas: ${fmtM(Math.max(0, libreLargo))}`
  return (
    <group>
      <mesh geometry={GEO_CAJA} position={p} scale={s} renderOrder={2} raycast={() => null}>
        <meshStandardMaterial color={CONFIG.colores.fantasmaNoCabe} transparent opacity={CONFIG.fantasma.opacidadNoCabe} depthWrite={false} />
      </mesh>
      <Contorno p={p} s={s} color={CONFIG.colores.contornoNoCabe} crecer={0.004} />
      <Etiqueta position={[p[0], p[1] + s[1] / 2 + CONFIG.tip.altura, p[2]]} zIndexRange={[24, 0]} style={{ pointerEvents: 'none' }}>
        <div className="ec3-etq ec3-etq--nocabe ec3-etq--detalle">
          <CircleX size={15} aria-hidden />
          <span>
            <span className="ec3-etq-tit">{texto}</span>
            <span className="ec3-etq-sub">{detalle}</span>
          </span>
        </div>
      </Etiqueta>
    </group>
  )
}

function CajaInterior({ L, W, A, paredesInteriores }: { L: number; W: number; A: number; paredesInteriores: boolean }) {
  const rejilla = useMemo(() => {
    const paso = CONFIG.rejilla.paso
    const v: number[] = []
    for (let x = paso; x < L - 1e-6; x += paso) v.push(x, 0.003, -W / 2, x, 0.003, W / 2)
    for (let z = -W / 2 + paso; z < W / 2 - 1e-6; z += paso) v.push(0, 0.003, z, L, 0.003, z)
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3))
    return g
  }, [L, W])
  useEffect(() => () => rejilla.dispose(), [rejilla])
  return (
    <group>
      <mesh position={[L / 2, 0.001, 0]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => null}>
        <planeGeometry args={[L, W]} />
        <meshStandardMaterial color={CONFIG.colores.pisoCarga} polygonOffset polygonOffsetFactor={-1} polygonOffsetUnits={-1} />
      </mesh>
      <lineSegments geometry={rejilla} raycast={() => null}>
        <lineBasicMaterial color={CONFIG.colores.rejilla} transparent opacity={CONFIG.rejilla.opacidad} />
      </lineSegments>
      <Contorno p={[L / 2, A / 2, 0]} s={[L, A, W]} color={CONFIG.colores.contorno} />
      {paredesInteriores && (
        <mesh geometry={GEO_CAJA} position={[L / 2, A / 2, 0]} scale={[L + 0.004, A + 0.004, W + 0.004]} raycast={() => null}>
          <meshStandardMaterial
            color={CONFIG.colores.paredInterior}
            side={THREE.BackSide}
            transparent
            opacity={CONFIG.paredes.opacidadInterior}
            depthWrite={false}
          />
        </mesh>
      )}
    </group>
  )
}

function Medidas({
  L, W, A, maxX, volLibreM3, pctLibre, soloLibre = false,
}: { L: number; W: number; A: number; maxX: number; volLibreM3: number; pctLibre: number; soloLibre?: boolean }) {
  const s = CONFIG.medidas.separacion
  const libre = Math.max(0, L - maxX)
  const c = CONFIG.colores.medidas
  const g = CONFIG.medidas.grosor
  return (
    <group>
      {!soloLibre && (<>
      <Line points={[[0, 0.005, W / 2 + s], [L, 0.005, W / 2 + s]]} color={c} lineWidth={g} />
      <Etiqueta position={[L / 2, 0.005, W / 2 + s]} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
        <div className="ec3-medida">Largo interior: {fmtM(L)}</div>
      </Etiqueta>
      <Line points={[[L + s, 0.005, -W / 2], [L + s, 0.005, W / 2]]} color={c} lineWidth={g} />
      <Etiqueta position={[L + s, 0.005, 0]} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
        <div className="ec3-medida">Ancho: {fmtM(W)}</div>
      </Etiqueta>
      <Line points={[[0, 0, W / 2 + s], [0, A, W / 2 + s]]} color={c} lineWidth={g} />
      <Etiqueta position={[0, A / 2, W / 2 + s]} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
        <div className="ec3-medida">Alto: {fmtM(A)}</div>
      </Etiqueta>
      </>)}
      {libre > 0.01 ? (
        <>
          <Line
            points={[[maxX, 0.012, 0], [L, 0.012, 0]]}
            color={CONFIG.colores.libre}
            lineWidth={CONFIG.medidas.grosorLibre}
            dashed
            dashSize={0.08}
            gapSize={0.05}
          />
          <Etiqueta position={[(maxX + L) / 2, 0.14, 0]} center zIndexRange={[21, 0]} style={{ pointerEvents: 'none' }}>
            <div className="ec3-medida ec3-medida--libre">Libre en todo el ancho, de la última caja a las puertas: {fmtM(libre)}</div>
          </Etiqueta>
        </>
      ) : (
        <Etiqueta position={[L, A + 0.08, 0]} center zIndexRange={[21, 0]} style={{ pointerEvents: 'none' }}>
          <div className="ec3-medida ec3-medida--libre">
            Hay cajas junto a las puertas · volumen libre: {fmtNum(Math.round(volLibreM3 * 100) / 100)} m³ ({fmtPct(pctLibre)})
          </div>
        </Etiqueta>
      )}
    </group>
  )
}

/** Peso en 3D: centro de gravedad (visible a través de las cajas) y barras de peso por tramo junto al vehículo. */
function Peso3D({
  cg, distribucion, L, W, piso,
}: { cg: ResultadoEmpaque['centro_gravedad']; distribucion: number[]; L: number; W: number; piso: number }) {
  const P = CONFIG.peso3D
  const n = distribucion.length
  const maxKg = n ? Math.max(...distribucion, 0) : 0
  const z0 = W / 2 + P.tramoSeparacionLateral + P.tramoAncho / 2
  const paso = n ? L / n : 0
  const cgP: [number, number, number] | null = cg ? [cg.x / 100, cg.y / 100, cg.z / 100 - W / 2] : null
  return (
    <group>
      {cgP && (
        <group>
          <mesh position={cgP} renderOrder={10} raycast={() => null}>
            <sphereGeometry args={[P.cgRadio, 20, 14]} />
            <meshBasicMaterial color={P.cgColor} depthTest={false} transparent opacity={0.95} />
          </mesh>
          {cgP[1] > 0.01 && (
            <mesh position={[cgP[0], cgP[1] / 2, cgP[2]]} renderOrder={10} raycast={() => null}>
              <cylinderGeometry args={[P.cgGrosorLinea, P.cgGrosorLinea, cgP[1], 8]} />
              <meshBasicMaterial color={P.cgLinea} depthTest={false} transparent opacity={0.9} />
            </mesh>
          )}
          <mesh position={[cgP[0], 0.008, cgP[2]]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={10} raycast={() => null}>
            <ringGeometry args={[P.cgAnillo * 0.7, P.cgAnillo, 32]} />
            <meshBasicMaterial color={P.cgColor} depthTest={false} transparent opacity={0.9} side={THREE.DoubleSide} />
          </mesh>
          <Etiqueta position={[cgP[0], cgP[1] + P.cgRadio + 0.04, cgP[2]]} zIndexRange={[23, 0]} style={{ pointerEvents: 'none' }}>
            <div className="ec3-etq ec3-etq--cg">
              <Crosshair size={14} aria-hidden />
              <span>Centro de gravedad</span>
            </div>
          </Etiqueta>
        </group>
      )}
      {n > 0 && (
        <group>
          {distribucion.map((kg, k) => {
            const t = maxKg > 0 ? kg / maxKg : 0
            const h = P.tramoAltoMin + t * (P.tramoAltoMax - P.tramoAltoMin)
            const p: [number, number, number] = [(k + 0.5) * paso, -piso + h / 2, z0]
            const s: [number, number, number] = [Math.max(paso - P.tramoHueco, 0.01), h, P.tramoAncho]
            return (
              <group key={k}>
                <mesh geometry={GEO_CAJA} position={p} scale={s} raycast={() => null}>
                  <meshStandardMaterial color={mezclarHex(P.tramoColorMin, P.tramoColorMax, t)} roughness={0.8} />
                </mesh>
                <Contorno p={p} s={s} color={P.tramoContorno} crecer={0.002} />
              </group>
            )
          })}
          <Etiqueta position={[L / 2, -piso + P.tramoAltoMax + 0.12, z0]} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
            <div className="ec3-medida">
              <Weight size={12} aria-hidden /> Peso por tramo, del frente a las puertas · máx. {fmtKg(Math.round(maxKg * 10) / 10)}
            </div>
          </Etiqueta>
        </group>
      )}
    </group>
  )
}

/** Orbitar: transiciones entre vistas rápidas y órdenes de teclado. */
function RigOrbita({
  vista, L, W, A, reducir, cmdRef,
}: { vista: { id: IdVista; n: number }; L: number; W: number; A: number; reducir: boolean; cmdRef: RefObject<CmdOrbita[]> }) {
  const camera = useThree((s) => s.camera)
  const controls = useThree((s) => s.controls) as unknown as ControlesOrbita | null
  const centro = useMemo(() => new THREE.Vector3(L / 2, A / 2, 0), [L, A])
  const anim = useRef<{ desde: THREE.Vector3; hacia: THREE.Vector3; t: number } | null>(null)

  useEffect(() => {
    const destino = posicionVista(vista.id, L, W, A)
    if (reducir || CONFIG.camara.duracionTransicionS <= 0) {
      anim.current = null
      camera.position.copy(destino)
      camera.lookAt(centro)
    } else {
      anim.current = { desde: camera.position.clone(), hacia: destino, t: 0 }
    }
    invalidate()
    // solo cuando se pide una vista (vista.n)
  }, [vista.n]) // eslint-disable-line react-hooks/exhaustive-deps

  useFrame((_, dt) => {
    const objetivo = controls?.target ?? centro
    const a = anim.current
    if (a) {
      a.t = Math.min(1, a.t + Math.min(dt, 1 / 30) / CONFIG.camara.duracionTransicionS)
      const k = a.t < 0.5 ? 2 * a.t * a.t : 1 - Math.pow(-2 * a.t + 2, 2) / 2
      camera.position.lerpVectors(a.desde, a.hacia, k)
      camera.lookAt(objetivo)
      controls?.update()
      if (a.t < 1) invalidate()
      else anim.current = null
    }
    const cmds = cmdRef.current
    if (cmds.length) {
      const off = new THREE.Vector3().copy(camera.position).sub(objetivo)
      const sph = new THREE.Spherical().setFromVector3(off)
      for (const c of cmds.splice(0)) {
        if (c.tipo === 'girar') {
          sph.theta += c.az
          sph.phi = clamp(sph.phi + c.pol, 0.05, CONFIG.orbita.anguloPolarMax)
        } else {
          sph.radius = clamp(sph.radius * c.f, CONFIG.orbita.distanciaMin, CONFIG.orbita.distanciaMax)
        }
      }
      anim.current = null
      camera.position.copy(objetivo).add(off.setFromSpherical(sph))
      camera.lookAt(objetivo)
      controls?.update()
    }
  })
  return null
}

/** Recorrer el interior: primera persona con colisión AABB contra paredes y cajas. */
function Caminante({
  cajas, L, W, A, reinicio, estRef, teclasRef, pasosRef, lecturaRef,
}: {
  cajas: Caja3D[]
  L: number
  W: number
  A: number
  reinicio: number
  estRef: RefObject<EstadoCaminante>
  teclasRef: RefObject<Set<Accion>>
  pasosRef: RefObject<Accion[]>
  lecturaRef: RefObject<HTMLSpanElement | null>
}) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const R = CONFIG.recorrer
  const r = R.radio
  const lim = useMemo(() => {
    const yMax = Math.max(A - R.radioVertical, A / 2)
    return {
      xMin: r, xMax: L + R.salidaPuertas, zMin: -W / 2 + r, zMax: W / 2 - r,
      yMin: Math.min(R.alturaOjoMin, yMax), yMax,
    }
  }, [L, W, A, r, R.salidaPuertas, R.alturaOjoMin, R.radioVertical])
  const ultimaLectura = useRef('')
  const enMovimiento = useRef(false)

  useLayoutEffect(() => {
    const y0 = clamp(R.alturaOjo, lim.yMin, lim.yMax)
    let p = { x: Math.max(L - r - 0.02, lim.xMin), y: y0, z: 0 }
    if (chocaConCajas(p.x, p.y, p.z, r, cajas)) {
      let libre = false
      for (let y = lim.yMin; y <= lim.yMax + 1e-6; y += 0.05) {
        if (!chocaConCajas(p.x, y, 0, r, cajas)) { p = { ...p, y }; libre = true; break }
      }
      if (!libre) p = { x: L + Math.min(0.35, R.salidaPuertas), y: y0, z: 0 }
    }
    estRef.current = { ...p, yaw: Math.PI / 2, pitch: -0.05 }
    camera.fov = CONFIG.camara.fovRecorrer
    camera.updateProjectionMatrix()
    camera.rotation.order = 'YXZ'
    ultimaLectura.current = ''
    invalidate()
    return () => {
      camera.fov = CONFIG.camara.fov
      camera.rotation.order = 'XYZ'
      camera.updateProjectionMatrix()
    }
  }, [reinicio]) // eslint-disable-line react-hooks/exhaustive-deps

  // Cambió la carga mientras se recorre: si la vista quedó dentro de una caja, se mueve al punto libre más cercano.
  const cajasMontadas = useRef(cajas)
  useEffect(() => {
    if (cajasMontadas.current === cajas) return
    cajasMontadas.current = cajas
    const e = estRef.current
    const libre = puntoLibreCercano({ x: clamp(e.x, lim.xMin, lim.xMax), y: clamp(e.y, lim.yMin, lim.yMax), z: clamp(e.z, lim.zMin, lim.zMax) }, cajas, r, lim, L)
    e.x = libre.x
    e.y = libre.y
    e.z = libre.z
    ultimaLectura.current = ''
    invalidate()
  }, [cajas, lim, r, L, estRef])

  useFrame((_, delta) => {
    const e = estRef.current
    const t = teclasRef.current
    // primer cuadro tras reposo (frameloop demand): delta acumulado no cuenta
    const dt = enMovimiento.current ? Math.min(delta, R.deltaMax) : 1 / 60
    enMovimiento.current = t.size > 0
    let avance = 0
    let lateral = 0
    let giro = 0
    let vert = 0
    if (t.has('adelante')) avance += R.velocidad * dt
    if (t.has('atras')) avance -= R.velocidad * dt
    if (t.has('der')) lateral += R.velocidad * dt
    if (t.has('izq')) lateral -= R.velocidad * dt
    if (t.has('girarIzq')) giro += R.velocidadGiro * dt
    if (t.has('girarDer')) giro -= R.velocidadGiro * dt
    if (t.has('subir')) vert += R.velocidadVertical * dt
    if (t.has('bajar')) vert -= R.velocidadVertical * dt
    for (const a of pasosRef.current.splice(0)) {
      if (a === 'adelante') avance += R.pasoTeclado
      else if (a === 'atras') avance -= R.pasoTeclado
      else if (a === 'der') lateral += R.pasoTeclado
      else if (a === 'izq') lateral -= R.pasoTeclado
      else if (a === 'girarIzq') giro += R.pasoGiro
      else if (a === 'girarDer') giro -= R.pasoGiro
      else if (a === 'subir') vert += R.pasoVertical
      else vert -= R.pasoVertical
    }
    e.yaw += giro
    const fx = -Math.sin(e.yaw)
    const fz = -Math.cos(e.yaw)
    const rx = Math.cos(e.yaw)
    const rz = -Math.sin(e.yaw)
    const dx = fx * avance + rx * lateral
    const dz = fz * avance + rz * lateral
    // Si quedó dentro de una caja (p. ej. cambió la carga), sólo se aceptan movimientos que reduzcan la penetración
    // o lleguen a un punto libre: así no se atraviesan cajas en cadena.
    const permitido = (x: number, y: number, z: number) => {
      const pen0 = penetracion(e.x, e.y, e.z, r, cajas)
      if (pen0 <= 0) return !chocaConCajas(x, y, z, r, cajas)
      const pen1 = penetracion(x, y, z, r, cajas)
      return pen1 < pen0 - 1e-6
    }
    if (dx) {
      const nx = clamp(e.x + dx, lim.xMin, lim.xMax)
      if (permitido(nx, e.y, e.z)) e.x = nx
    }
    if (dz) {
      const nz = clamp(e.z + dz, lim.zMin, lim.zMax)
      if (permitido(e.x, e.y, nz)) e.z = nz
    }
    if (vert) {
      const ny = clamp(e.y + vert, lim.yMin, lim.yMax)
      if (permitido(e.x, ny, e.z)) e.y = ny
    }
    // clamp por si cambió el modelo
    e.x = clamp(e.x, lim.xMin, lim.xMax)
    e.z = clamp(e.z, lim.zMin, lim.zMax)
    e.y = clamp(e.y, lim.yMin, lim.yMax)
    e.pitch = clamp(e.pitch, -R.pitchMax, R.pitchMax)
    camera.position.set(e.x, e.y, e.z)
    camera.rotation.set(e.pitch, e.yaw, 0, 'YXZ')
    if (t.size > 0) invalidate()

    const el = lecturaRef.current
    if (el) {
      const fr = libreAlFrente(e, cajas, L, W)
      const lado = e.z < -0.05 ? `${fmtM(e.z + W / 2)} de la pared izquierda` : e.z > 0.05 ? `${fmtM(W / 2 - e.z)} de la pared derecha` : 'al centro'
      const pos = e.x > L ? `afuera, a ${fmtM(e.x - L)} de las puertas` : `a ${fmtM(e.x)} de la pared frontal`
      const frente = Number.isFinite(fr.d) ? `Libre al frente: ${fmtM(fr.d)} hasta ${fr.que}` : `Libre al frente: ${fr.que}`
      const txt = `${frente} · Estás ${pos}, ${lado} · vista a ${fmtM(e.y)} del piso`
      if (txt !== ultimaLectura.current) {
        ultimaLectura.current = txt
        el.textContent = txt
      }
    }
  })
  return null
}

/* ============================== Componente principal ============================== */

export default function EscenaCarga3D(props: EscenaCarga3DProps) {
  const { modelo, codigo, empaque, prueba, descripciones, pruebaItem, onColorPorChange } = props
  const L = Number(modelo.largo_m) || 1
  const W = Number(modelo.ancho_m) || 1
  const A = Number(modelo.alto_m) || 1
  const piso = alturaPiso(modelo)

  const reducir = useMenosMovimiento()
  const webgl = useMemo(() => hayWebGL(), [])
  const idAyuda = useId()
  const idTitulo = useId()

  const [modo, setModo] = useState<Modo>('orbitar')
  const [vehiculo, setVehiculo] = useState<Vehiculo>('transparente')
  const [medidas, setMedidas] = useState(true)
  const [peso3D, setPeso3D] = useState(true)
  const [intento, setIntento] = useState(0)
  const [contextoPerdido, setContextoPerdido] = useState(false)
  const quitarEscuchasRef = useRef<(() => void) | null>(null)
  useEffect(() => () => quitarEscuchasRef.current?.(), [])
  const [colorPor, setColorPor] = useState<'producto' | 'peso'>(props.colorPor ?? 'producto')
  const [colorPorPrev, setColorPorPrev] = useState(props.colorPor)
  if (props.colorPor !== colorPorPrev) {
    setColorPorPrev(props.colorPor)
    if (props.colorPor) setColorPor(props.colorPor)
  }
  const [sel, setSel] = useState<number | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  const [vista, setVista] = useState<{ id: IdVista; n: number }>({ id: 'inicial', n: 0 })
  const [reinicio, setReinicio] = useState(0)

  const escenarioRef = useRef<HTMLDivElement>(null)
  const lecturaRef = useRef<HTMLSpanElement>(null)
  const teclasRef = useRef<Set<Accion>>(new Set())
  const pasosRef = useRef<Accion[]>([])
  const cmdRef = useRef<CmdOrbita[]>([])
  const estRef = useRef<EstadoCaminante>({ x: L - 0.3, y: 1.2, z: 0, yaw: Math.PI / 2, pitch: 0 })
  const arrastreRef = useRef({ activo: false, x: 0, y: 0, movido: 0, id: -1 })

  const cajas = useMemo(() => empaque.colocadas.map((c, i) => aCaja3D(c, i, W)), [empaque.colocadas, W])

  // Cambió la lista de cajas (vista previa, carga subida/quitada, otro modelo): la selección sigue a la MISMA caja
  // (por su key) o se limpia; el hover se limpia (la instancedMesh se vuelve a montar sin disparar onPointerOut).
  const [cajasPrev, setCajasPrev] = useState(cajas)
  if (cajas !== cajasPrev) {
    setCajasPrev(cajas)
    const key = sel != null ? cajasPrev[sel]?.c.key : undefined
    const idx = key != null ? cajas.findIndex((k) => k.c.key === key) : -1
    setSel(idx >= 0 ? idx : null)
    setHover(null)
  }

  // Cambiaron las medidas (otro modelo con la escena montada): volver a encuadrar la cámara.
  const dims = `${L}|${W}|${A}`
  const [dimsPrev, setDimsPrev] = useState(dims)
  if (dims !== dimsPrev) {
    setDimsPrev(dims)
    setVista((v) => ({ id: 'inicial', n: v.n + 1 }))
    if (modo === 'recorrer') setReinicio((r) => r + 1)
  }
  const rangoPeso = useMemo<[number, number]>(() => {
    if (!cajas.length) return [0, 0]
    let mn = Infinity
    let mx = -Infinity
    for (const k of cajas) { mn = Math.min(mn, k.c.peso_kg); mx = Math.max(mx, k.c.peso_kg) }
    return [mn, mx]
  }, [cajas])
  const colorSku = useMemo(() => {
    const m = new Map<string, string>()
    for (const k of cajas) if (!m.has(k.c.sku)) m.set(k.c.sku, colorProducto(k.c.color, k.c.sku))
    return m
  }, [cajas])
  // Escala ABSOLUTA de 0 kg a max(caja más pesada, CONFIG.calor.refKg): dos cajas de 10 y 11 kg se ven casi iguales.
  const topeCalor = Math.max(rangoPeso[1], CONFIG.calor.refKg)
  const colores = useMemo(() => {
    if (colorPor === 'peso') {
      return cajas.map((k) => mezclarHex(CONFIG.colores.calorMin, CONFIG.colores.calorMax, topeCalor > 0 ? k.c.peso_kg / topeCalor : 0))
    }
    return cajas.map((k) => colorSku.get(k.c.sku) ?? CONFIG.colores.paleta[0])
  }, [cajas, colorPor, topeCalor, colorSku])
  const leyenda = useMemo(() => {
    const m = new Map<string, number>()
    for (const k of cajas) m.set(k.c.sku, (m.get(k.c.sku) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([sku, n]) => ({ sku, n, color: colorSku.get(sku) ?? CONFIG.colores.paleta[0] }))
  }, [cajas, colorSku])
  const maxX = useMemo(() => cajas.reduce((s, k) => Math.max(s, k.p[0] + k.s[0] / 2), 0), [cajas])
  const sinLugar = empaque.no_colocadas.reduce((s, n) => s + n.cantidad, 0)
  // Misma capacidad con la que el motor calculó pct_peso / excede_peso (la del contenedor), no la del modelo de referencia.
  const capacidad = useMemo(() => {
    const p = Number(props.capacidadKg)
    if (Number.isFinite(p) && p > 0) return p
    const delModelo = Number(modelo.capacidad_kg) || 0
    const peso = Number(empaque.peso_kg)
    const pct = Number(empaque.pct_peso)
    if (peso > 0 && pct > 0) {
      // pct_peso viene redondeado a 2 decimales: si la del modelo explica ese porcentaje, es la misma capacidad
      if (delModelo > 0 && Math.abs((peso / delModelo) * 100 - pct) <= 0.006) return delModelo
      return Math.round(peso / (pct / 100))
    }
    return delModelo
  }, [props.capacidadKg, empaque.peso_kg, empaque.pct_peso, modelo.capacidad_kg])
  const pesoAcomodado = useMemo(() => cajas.reduce((s, k) => s + (Number(k.c.peso_kg) || 0), 0), [cajas])
  const pesoTotal = Number(empaque.peso_kg) || 0
  const hayNoAcomodado = sinLugar > 0 || Math.abs(pesoTotal - pesoAcomodado) > 0.05
  const pctDe = (v: number) => (capacidad > 0 ? (v / capacidad) * 100 : 0)
  const volMax = L * W * A
  const volOcupado = Number(empaque.volumen_m3) || 0
  const pctLibreVol = Math.max(0, 100 - (Number(empaque.pct_volumen) || 0))
  const volLibre = Math.max(0, volMax - volOcupado)
  const cg = empaque.centro_gravedad
  const textoCg = cg
    ? (() => {
        const lat = cg.z / 100 - W / 2
        const lado = Math.abs(lat) < 0.02 ? 'centrado a lo ancho' : `${fmtM(Math.abs(lat))} hacia la ${lat < 0 ? 'izquierda' : 'derecha'}`
        return `a ${fmtM(cg.x / 100)} de la pared frontal (${fmtPct((cg.x / 100 / L) * 100)} del largo), ${fmtM(cg.y / 100)} sobre el piso, ${lado}`
      })()
    : null
  const resetKey = `${modelo.id}|${dims}|${empaque.colocadas.length}`

  const idxTip = hover ?? sel
  const cajaTip = idxTip != null ? cajas[idxTip] ?? null : null
  const cajaSel = sel != null ? cajas[sel] ?? null : null
  const objetivo = useMemo<[number, number, number]>(() => [L / 2, A / 2, 0], [L, A])
  const camaraInicial = useMemo(() => posicionVista('inicial', L, W, A).toArray() as [number, number, number], [L, W, A])

  // Re-dibuja (frameloop demand) al cambiar cosas fuera de props de three
  useEffect(() => { invalidate() }, [vehiculo, medidas, peso3D, colorPor, prueba, empaque, hover, sel, modo])

  const textoPrueba = prueba
    ? prueba.cabe
      ? `Cabe una caja más${prueba.adicionales_max > 0 ? ` (hasta ${fmtNum(prueba.adicionales_max)} de este producto)` : ''}`
      : prueba.motivo === 'peso' ? 'No cabe: peso' : prueba.motivo === 'espacio' ? 'No cabe: espacio' : 'No cabe'
    : null

  const anuncio = cajaSel
    ? `Caja ${sel! + 1} de ${cajas.length}: ${cajaSel.c.sku}${descripciones?.[cajaSel.c.sku] ? `, ${descripciones[cajaSel.c.sku]}` : ''}, ${fmtKg(cajaSel.c.peso_kg)}, a ${fmtM(cajaSel.c.x / 100)} de la pared frontal, ${fmtM(cajaSel.c.y / 100)} sobre el piso y ${fmtM(cajaSel.c.z / 100)} de la pared izquierda.`
    : ''

  function cambiarModo(m: Modo) {
    // ya en ese modo: no se pierde el encuadre ni la posición del recorrido
    if (m === modo) return
    teclasRef.current.clear()
    pasosRef.current = []
    if (m === 'orbitar') {
      setModo('orbitar')
      setVista((v) => ({ id: 'trasera', n: v.n + 1 }))
    } else {
      setModo('recorrer')
      setReinicio((n) => n + 1)
    }
    invalidate()
  }
  function irVista(id: IdVista | 'interior') {
    if (id === 'interior') {
      // «Interior» es una vista: si ya se recorre, regresa a propósito al punto de entrada
      if (modo === 'recorrer') {
        teclasRef.current.clear()
        pasosRef.current = []
        setReinicio((n) => n + 1)
        invalidate()
      } else cambiarModo('recorrer')
      escenarioRef.current?.focus({ preventScroll: true })
      return
    }
    teclasRef.current.clear()
    if (modo !== 'orbitar') setModo('orbitar')
    setVista((v) => ({ id, n: v.n + 1 }))
    invalidate()
  }
  function elegirColor(v: 'producto' | 'peso') {
    setColorPor(v)
    onColorPorChange?.(v)
  }
  function moverSeleccion(d: 1 | -1) {
    if (!cajas.length) return
    setSel((s) => (s == null ? (d === 1 ? 0 : cajas.length - 1) : (s + d + cajas.length) % cajas.length))
  }

  function onKeyDown(e: RKeyboardEvent<HTMLDivElement>) {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const acc = TECLAS_CAMINAR[e.code]
    if (modo === 'recorrer' && acc) {
      e.preventDefault()
      teclasRef.current.add(acc)
      invalidate()
      return
    }
    if (modo === 'orbitar') {
      const p = CONFIG.orbita.pasoGiroRad
      const cmd: CmdOrbita | null =
        e.key === 'ArrowLeft' ? { tipo: 'girar', az: -p, pol: 0 }
        : e.key === 'ArrowRight' ? { tipo: 'girar', az: p, pol: 0 }
        : e.key === 'ArrowUp' ? { tipo: 'girar', az: 0, pol: -p }
        : e.key === 'ArrowDown' ? { tipo: 'girar', az: 0, pol: p }
        : e.key === '+' || e.key === '=' || e.code === 'NumpadAdd' ? { tipo: 'zoom', f: 1 / CONFIG.orbita.factorZoom }
        : e.key === '-' || e.code === 'NumpadSubtract' ? { tipo: 'zoom', f: CONFIG.orbita.factorZoom }
        : null
      if (cmd) {
        e.preventDefault()
        cmdRef.current.push(cmd)
        invalidate()
        return
      }
    }
    switch (e.key) {
      case '1': e.preventDefault(); irVista('trasera'); break
      case '2': e.preventDefault(); irVista('lateral'); break
      case '3': e.preventDefault(); irVista('superior'); break
      case '4': e.preventDefault(); irVista('interior'); break
      case 'm': case 'M': e.preventDefault(); cambiarModo(modo === 'orbitar' ? 'recorrer' : 'orbitar'); break
      case 'n': case 'N': e.preventDefault(); moverSeleccion(1); break
      case 'p': case 'P': e.preventDefault(); moverSeleccion(-1); break
      case 'Escape': if (sel != null) { e.preventDefault(); setSel(null) } break
    }
  }
  function onKeyUp(e: RKeyboardEvent<HTMLDivElement>) {
    const acc = TECLAS_CAMINAR[e.code]
    if (acc) teclasRef.current.delete(acc)
  }
  function onPointerDown(e: RPointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return
    arrastreRef.current = { activo: true, x: e.clientX, y: e.clientY, movido: 0, id: e.pointerId }
  }
  function onPointerMove(e: RPointerEvent<HTMLDivElement>) {
    const a = arrastreRef.current
    if (!a.activo || a.id !== e.pointerId) return
    // se soltó el botón fuera de la escena (no llegó el pointerup): el arrastre termina aquí
    if ((e.buttons & 1) === 0) {
      a.activo = false
      return
    }
    const dx = e.clientX - a.x
    const dy = e.clientY - a.y
    a.x = e.clientX
    a.y = e.clientY
    a.movido += Math.abs(dx) + Math.abs(dy)
    if (modo === 'recorrer') {
      // ya es arrastre (no clic): capturar el puntero para recibir el pointerup aunque se suelte fuera de la escena.
      // Se captura tarde a propósito: capturar en el pointerdown le quitaría el clic a R3F (selección de cajas).
      const el = e.currentTarget
      if (a.movido > 6 && !el.hasPointerCapture(e.pointerId)) {
        try { el.setPointerCapture(e.pointerId) } catch { /* el puntero ya no está activo */ }
      }
      const s = CONFIG.recorrer.sensibilidadArrastre
      const est = estRef.current
      est.yaw += dx * s
      est.pitch = clamp(est.pitch + dy * s, -CONFIG.recorrer.pitchMax, CONFIG.recorrer.pitchMax)
      invalidate()
    }
  }
  function onPointerUp(e: RPointerEvent<HTMLDivElement>) {
    if (arrastreRef.current.id === e.pointerId) arrastreRef.current.activo = false
  }

  const etiquetaEscena = `Vista 3D de la carga de ${codigo} (${modelo.nombre}): ${fmtNum(cajas.length)} cajas colocadas. Modo ${modo === 'orbitar' ? 'Orbitar' : 'Recorrer el interior'}.`
  const kg1 = (v: number) => fmtKg(Math.round(v * 10) / 10)
  const m3 = (v: number) => `${fmtNum(Math.round(v * 100) / 100)} m³`
  const excedeAcomodado = capacidad > 0 && pesoAcomodado > capacidad + 0.05

  const hud = (
    <div className="ec3-hud" aria-label="Resumen de la carga">
      <div className="ec3-hud-cab">
        <EtiquetaDemo>Acomodo simulado (demo)</EtiquetaDemo>
      </div>
      <ul className="ec3-hud-lista">
        <li><Boxes size={15} aria-hidden /> <span>Cajas colocadas:</span> <strong>{fmtNum(cajas.length)}</strong></li>
        <li className={sinLugar > 0 ? 'ec3-hud-alerta' : undefined}>
          {sinLugar > 0 ? <AlertTriangle size={15} aria-hidden /> : <CircleCheck size={15} aria-hidden />}
          <span>No colocadas:</span> <strong>{fmtNum(sinLugar)}</strong>
        </li>
        <li className={`ec3-hud-ancho${(hayNoAcomodado ? excedeAcomodado : empaque.excede_peso) ? ' ec3-hud-alerta' : ''}`}>
          {(hayNoAcomodado ? excedeAcomodado : empaque.excede_peso) ? <AlertTriangle size={15} aria-hidden /> : <Weight size={15} aria-hidden />}
          <span>{hayNoAcomodado ? 'Peso de las cajas acomodadas:' : 'Peso a bordo:'}</span> <strong>{kg1(pesoAcomodado)}</strong>
          <span className="ec3-hud-sub">
            de {fmtKg(capacidad)} que aguanta ({fmtPct(hayNoAcomodado ? pctDe(pesoAcomodado) : empaque.pct_peso)})
            {(hayNoAcomodado ? excedeAcomodado : empaque.excede_peso) ? ' · excede la capacidad' : ''}
          </span>
        </li>
        {hayNoAcomodado && (
          <li className={`ec3-hud-ancho${empaque.excede_peso ? ' ec3-hud-alerta' : ''}`}>
            {empaque.excede_peso ? <AlertTriangle size={15} aria-hidden /> : <Weight size={15} aria-hidden />}
            <span>Peso total a bordo (incluye no acomodadas):</span> <strong>{kg1(pesoTotal)}</strong>
            <span className="ec3-hud-sub">
              ({fmtPct(empaque.pct_peso)}){empaque.excede_peso ? ' · excede la capacidad' : ''}
            </span>
          </li>
        )}
        <li className="ec3-hud-ancho">
          <Package size={15} aria-hidden /> <span>Volumen:</span> <strong>{m3(volOcupado)}</strong>
          <span className="ec3-hud-sub">de {m3(volMax)} ({fmtPct(empaque.pct_volumen)})</span>
        </li>
      </ul>
    </div>
  )

  const datos = (
    <ul className="ec3-datos" aria-label="Medidas y centro de gravedad">
      <li>
        <Ruler size={15} aria-hidden /> <span>Interior:</span>{' '}
        <strong>{fmtM(L)} × {fmtM(W)} × {fmtM(A)}</strong> <span className="ec3-hud-sub">(largo × ancho × alto) · aguanta {fmtKg(capacidad)} y {m3(volMax)}</span>
      </li>
      <li>
        <Crosshair size={15} aria-hidden /> <span>Centro de gravedad:</span>{' '}
        <span className="ec3-hud-sub">{textoCg ?? 'sin cajas colocadas'}</span>
      </li>
      {peso3D && empaque.distribucion.length > 0 && (
        <li className="sr-only">
          Peso por tramo, del frente a las puertas:{' '}
          {empaque.distribucion.map((kg, k) => `tramo ${k + 1}: ${kg1(kg)}`).join('; ')}.
        </li>
      )}
    </ul>
  )

  const aviso = (
    <div className="ec3-aviso" role="alert">
      <MonitorX size={28} aria-hidden />
      <div>
        <strong>No se puede mostrar la vista 3D.</strong>
        <p>Tu navegador o equipo no tiene WebGL disponible (o está desactivado). El resumen de la carga sigue disponible aquí y en la vista de peso.</p>
      </div>
    </div>
  )

  const reintentarEscena = () => {
    setContextoPerdido(false)
    setIntento((n) => n + 1)
  }
  const avisoError = (reintentar: () => void) => (
    <div className="ec3-aviso" role="alert">
      <AlertTriangle size={28} aria-hidden />
      <div>
        <strong>Ocurrió un error al dibujar la escena 3D.</strong>
        <p>El resumen de la carga sigue disponible aquí y en la vista de peso. Puedes intentar dibujarla de nuevo.</p>
        <button type="button" className="ec3-btn ec3-btn--borde" onClick={() => { reintentar(); reintentarEscena() }}>
          <RotateCcw size={16} aria-hidden /> Reintentar
        </button>
      </div>
    </div>
  )

  return (
    <figure className="ec3" aria-labelledby={idTitulo}>
      <figcaption id={idTitulo} className="sr-only">Espacio 3D de la carga de {codigo}, {modelo.nombre}</figcaption>

      {/* Sin role=toolbar (no hay navegación con flechas entre botones); los atajos viven en la escena (role=application). */}
      <div className="ec3-barra" role="group" aria-label="Controles de la vista 3D">
        <div className="ec3-grupo" role="group" aria-label="Modo de cámara">
          <button type="button" className="ec3-btn" aria-pressed={modo === 'orbitar'} onClick={() => cambiarModo('orbitar')}>
            <Rotate3d size={16} aria-hidden /> Orbitar
          </button>
          <button
            type="button"
            className="ec3-btn"
            aria-pressed={modo === 'recorrer'}
            onClick={() => { cambiarModo('recorrer'); escenarioRef.current?.focus({ preventScroll: true }) }}
          >
            <Footprints size={16} aria-hidden /> Recorrer el interior
          </button>
        </div>
        <div className="ec3-grupo" role="group" aria-label="Vistas rápidas">
          <button type="button" className="ec3-btn" onClick={() => irVista('trasera')}><DoorOpen size={16} aria-hidden /> Trasera</button>
          <button type="button" className="ec3-btn" onClick={() => irVista('lateral')}><Columns3 size={16} aria-hidden /> Lateral</button>
          <button type="button" className="ec3-btn" onClick={() => irVista('superior')}><PanelTop size={16} aria-hidden /> Superior</button>
          <button type="button" className="ec3-btn" onClick={() => irVista('interior')}><ScanEye size={16} aria-hidden /> Interior</button>
        </div>
        <div className="ec3-grupo" role="group" aria-label="Cómo se dibuja el vehículo">
          <span className="ec3-grupo-tit"><Truck size={15} aria-hidden /> Vehículo:</span>
          <button type="button" className="ec3-btn" aria-pressed={vehiculo === 'completo'} onClick={() => setVehiculo('completo')}>
            <Eye size={16} aria-hidden /> Completo
          </button>
          <button type="button" className="ec3-btn" aria-pressed={vehiculo === 'transparente'} onClick={() => setVehiculo('transparente')}>
            <Layers size={16} aria-hidden /> Paredes transparentes
          </button>
          <button type="button" className="ec3-btn" aria-pressed={vehiculo === 'caja'} onClick={() => setVehiculo('caja')}>
            <EyeOff size={16} aria-hidden /> Solo la caja de carga
          </button>
        </div>
        <div className="ec3-grupo" role="group" aria-label="Opciones de visualización">
          <button type="button" className="ec3-btn" aria-pressed={medidas} onClick={() => setMedidas((v) => !v)}>
            <Ruler size={16} aria-hidden /> Medidas
          </button>
          <button type="button" className="ec3-btn" aria-pressed={peso3D} onClick={() => setPeso3D((v) => !v)}>
            <Weight size={16} aria-hidden /> Peso en 3D
          </button>
        </div>
        <div className="ec3-grupo" role="group" aria-label="Color de las cajas">
          <span className="ec3-grupo-tit"><Palette size={15} aria-hidden /> Color:</span>
          <button type="button" className="ec3-btn" aria-pressed={colorPor === 'producto'} onClick={() => elegirColor('producto')}>Producto</button>
          <button type="button" className="ec3-btn" aria-pressed={colorPor === 'peso'} onClick={() => elegirColor('peso')}>Peso</button>
        </div>
      </div>

      <div className="ec3-zona">
      {hud}
      <div className="ec3-marco" data-modo={modo} style={{ height: props.alto ?? 460 }}>
        <div
          ref={escenarioRef}
          className="ec3-escenario"
          data-modo={modo}
          data-hover={idxTip != null && hover != null ? 'si' : undefined}
          tabIndex={0}
          role="application"
          aria-roledescription="escena 3D"
          aria-label={etiquetaEscena}
          aria-describedby={idAyuda}
          aria-keyshortcuts="M 1 2 3 4 N P Escape W A S D Q E R F ArrowUp ArrowDown ArrowLeft ArrowRight + -"
          onKeyDown={onKeyDown}
          onKeyUp={onKeyUp}
          onBlur={() => teclasRef.current.clear()}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onLostPointerCapture={onPointerUp}
        >
          {webgl ? (
            <LimiteError key={intento} resetKey={resetKey} fallback={avisoError}>
              <Canvas
                frameloop="demand"
                flat
                dpr={CONFIG.dpr}
                camera={{ fov: CONFIG.camara.fov, near: CONFIG.camara.cerca, far: CONFIG.camara.lejos, position: camaraInicial }}
                gl={{ antialias: true }}
                onCreated={({ gl }) => {
                  quitarEscuchasRef.current?.()
                  const el = gl.domElement
                  const perdido = () => setContextoPerdido(true)
                  const recuperado = () => { setContextoPerdido(false); invalidate() }
                  el.addEventListener('webglcontextlost', perdido)
                  el.addEventListener('webglcontextrestored', recuperado)
                  quitarEscuchasRef.current = () => {
                    el.removeEventListener('webglcontextlost', perdido)
                    el.removeEventListener('webglcontextrestored', recuperado)
                  }
                }}
                onPointerMissed={() => { if (arrastreRef.current.movido <= 6) setSel(null) }}
              >
                <color attach="background" args={[CONFIG.colores.fondo]} />
                <ambientLight intensity={CONFIG.luces.ambiente} />
                <hemisphereLight args={['#ffffff', '#d4d4d4', CONFIG.luces.hemisferio]} />
                <directionalLight position={CONFIG.luces.posicionDireccional} intensity={CONFIG.luces.direccional} />

                <mesh position={[L / 2, -piso - 0.002, 0]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => null}>
                  <planeGeometry args={[CONFIG.sueloTam, CONFIG.sueloTam]} />
                  <meshStandardMaterial color={CONFIG.colores.suelo} />
                </mesh>

                {vehiculo !== 'caja' && (
                  <LimiteError fallback={null} resetKey={modelo.id}>
                    <Suspense fallback={null}>
                      <ModeloVehiculo3D modelo={modelo} codigo={codigo} transparente={vehiculo === 'transparente'} puertasAbiertas />
                    </Suspense>
                  </LimiteError>
                )}
                <CajaInterior L={L} W={W} A={A} paredesInteriores={modo === 'recorrer' && vehiculo !== 'caja'} />

                <InstanciasCajas
                  cajas={cajas}
                  colores={colores}
                  arrastreRef={arrastreRef}
                  onHover={(i) => setHover((h) => (h === i ? h : i))}
                  onElegir={(i) => setSel(i)}
                />
                <AristasCajas cajas={cajas} />
                {cajaSel && <Contorno p={cajaSel.p} s={cajaSel.s} color={CONFIG.colores.seleccion} crecer={0.02} />}
                {hover != null && cajas[hover] && hover !== sel && (
                  <Contorno p={cajas[hover].p} s={cajas[hover].s} color={CONFIG.colores.resalte} crecer={0.015} />
                )}
                {cajaTip && <TipCaja k={cajaTip} descripcion={descripciones?.[cajaTip.c.sku]} />}
                {prueba && (
                  <Fantasma
                    prueba={prueba}
                    item={pruebaItem}
                    L={L}
                    W={W}
                    A={A}
                    libreLargo={L - maxX}
                    pesoLibre={capacidad - pesoTotal}
                  />
                )}
                {medidas && (
                  <Medidas L={L} W={W} A={A} maxX={maxX} volLibreM3={volLibre} pctLibre={pctLibreVol} soloLibre={modo === 'recorrer'} />
                )}
                {peso3D && <Peso3D cg={empaque.centro_gravedad} distribucion={empaque.distribucion ?? []} L={L} W={W} piso={piso} />}

                {modo === 'orbitar' ? (
                  <>
                    <OrbitControls
                      makeDefault
                      target={objetivo}
                      enableDamping={CONFIG.orbita.amortiguar && !reducir}
                      minDistance={CONFIG.orbita.distanciaMin}
                      maxDistance={CONFIG.orbita.distanciaMax}
                      maxPolarAngle={CONFIG.orbita.anguloPolarMax}
                    />
                    <RigOrbita vista={vista} L={L} W={W} A={A} reducir={reducir} cmdRef={cmdRef} />
                  </>
                ) : (
                  <Caminante
                    cajas={cajas}
                    L={L}
                    W={W}
                    A={A}
                    reinicio={reinicio}
                    estRef={estRef}
                    teclasRef={teclasRef}
                    pasosRef={pasosRef}
                    lecturaRef={lecturaRef}
                  />
                )}
              </Canvas>
            </LimiteError>
          ) : (
            aviso
          )}
        </div>

        {webgl && contextoPerdido && (
          <div className="ec3-aviso ec3-aviso--encima" role="alert">
            <MonitorX size={28} aria-hidden />
            <div>
              <strong>Se perdió la vista 3D (el equipo liberó la tarjeta gráfica).</strong>
              <p>Suele recuperarse sola en unos segundos. Si no, vuelve a dibujarla.</p>
              <button type="button" className="ec3-btn ec3-btn--borde" onClick={reintentarEscena}>
                <RotateCcw size={16} aria-hidden /> Reintentar
              </button>
            </div>
          </div>
        )}

        {textoPrueba && (
          <div className={`ec3-prueba ${prueba?.cabe ? 'ec3-prueba--cabe' : 'ec3-prueba--nocabe'}`} role="status">
            {prueba?.cabe ? <CircleCheck size={16} aria-hidden /> : <CircleX size={16} aria-hidden />}
            <span><span className="ec3-prueba-tit">¿Cabe una más?</span> {textoPrueba}</span>
          </div>
        )}

        {modo === 'recorrer' && webgl && (
          <>
            <div className="ec3-mira" aria-hidden />
            <div className="ec3-lectura">
              <span ref={lecturaRef}>Usa W/A/S/D o las flechas para caminar.</span>
            </div>
            <div className="ec3-dpad" role="group" aria-label="Controles para recorrer el interior">
              <BotonPaso accion="girarIzq" etiqueta="Girar a la izquierda (Q)" teclasRef={teclasRef} pasosRef={pasosRef}><RotateCcw size={18} aria-hidden /></BotonPaso>
              <BotonPaso accion="adelante" etiqueta="Avanzar (W)" teclasRef={teclasRef} pasosRef={pasosRef}><ArrowUp size={18} aria-hidden /></BotonPaso>
              <BotonPaso accion="girarDer" etiqueta="Girar a la derecha (E)" teclasRef={teclasRef} pasosRef={pasosRef}><RotateCw size={18} aria-hidden /></BotonPaso>
              <BotonPaso accion="izq" etiqueta="Paso a la izquierda (A)" teclasRef={teclasRef} pasosRef={pasosRef}><ArrowLeft size={18} aria-hidden /></BotonPaso>
              <BotonPaso accion="atras" etiqueta="Retroceder (S)" teclasRef={teclasRef} pasosRef={pasosRef}><ArrowDown size={18} aria-hidden /></BotonPaso>
              <BotonPaso accion="der" etiqueta="Paso a la derecha (D)" teclasRef={teclasRef} pasosRef={pasosRef}><ArrowRight size={18} aria-hidden /></BotonPaso>
              <BotonPaso accion="subir" etiqueta="Subir la vista (R)" teclasRef={teclasRef} pasosRef={pasosRef}><ChevronsUp size={18} aria-hidden /></BotonPaso>
              <BotonPaso accion="bajar" etiqueta="Bajar la vista (F)" teclasRef={teclasRef} pasosRef={pasosRef}><ChevronsDown size={18} aria-hidden /></BotonPaso>
            </div>
          </>
        )}
      </div>
      </div>

      <div className="ec3-pie">
        {colorPor === 'producto' ? (
          <ul className="ec3-leyenda" aria-label="Colores por producto">
            {leyenda.slice(0, CONFIG.leyendaMax).map((l) => (
              <li key={l.sku}>
                <span className="ec3-muestra" style={{ background: l.color }} aria-hidden />
                <span className="ec3-leyenda-sku">{l.sku}</span>
                <span className="ec3-leyenda-n">{fmtNum(l.n)} cajas</span>
              </li>
            ))}
            {leyenda.length > CONFIG.leyendaMax && <li className="ec3-leyenda-mas">+{leyenda.length - CONFIG.leyendaMax} productos más</li>}
            {leyenda.length === 0 && <li className="ec3-leyenda-mas">Sin cajas colocadas</li>}
          </ul>
        ) : (
          <div className="ec3-calor" role="group" aria-label="Mapa de calor por peso de caja">
            <Weight size={15} aria-hidden />
            <span>0 kg</span>
            <span
              className="ec3-calor-barra"
              style={{ background: `linear-gradient(90deg, ${CONFIG.colores.calorMin}, ${CONFIG.colores.calorMax})` }}
              aria-hidden
            />
            <span>{kg1(topeCalor)}</span>
            <span className="ec3-calor-rango">
              {cajas.length === 0
                ? 'Sin cajas colocadas'
                : rangoPeso[1] - rangoPeso[0] < CONFIG.calor.empateKg
                  ? `Todas las cajas pesan ${kg1(rangoPeso[1])}`
                  : `Cajas de ${kg1(rangoPeso[0])} a ${kg1(rangoPeso[1])}`}
            </span>
          </div>
        )}
        {datos}
        <p id={idAyuda} className="ec3-ayuda">
          <Keyboard size={15} aria-hidden />
          <span>
            Enfoca la escena (clic o Tab). <b>M</b> cambia de modo · <b>1</b> Trasera · <b>2</b> Lateral · <b>3</b> Superior · <b>4</b> Interior ·
            {' '}<b>N</b>/<b>P</b> siguiente o anterior caja · <b>Esc</b> quita la selección.
            {' '}<em>Orbitar:</em> arrastra o usa las flechas para girar, <b>+</b>/<b>−</b> o la rueda para acercar.
            {' '}<em>Recorrer:</em> <b>W A S D</b> o flechas para caminar, <b>Q</b>/<b>E</b> o arrastre para girar, <b>R</b>/<b>F</b> suben o bajan la vista.
          </span>
        </p>
      </div>

      <div className="sr-only" aria-live="polite">{anuncio}</div>
    </figure>
  )
}

function BotonPaso({
  accion, etiqueta, children, teclasRef, pasosRef,
}: { accion: Accion; etiqueta: string; children: ReactNode; teclasRef: RefObject<Set<Accion>>; pasosRef: RefObject<Accion[]> }) {
  const soltar = () => {
    teclasRef.current.delete(accion)
  }
  return (
    <button
      type="button"
      className={`ec3-paso ec3-paso--${accion}`}
      aria-label={etiqueta}
      title={etiqueta}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        teclasRef.current.add(accion)
        invalidate()
      }}
      onPointerUp={soltar}
      onPointerCancel={soltar}
      onLostPointerCapture={soltar}
      onClick={(e) => {
        // activación por teclado (Enter/Espacio): un paso discreto
        if (e.detail === 0) {
          pasosRef.current.push(accion)
          invalidate()
        }
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </button>
  )
}
