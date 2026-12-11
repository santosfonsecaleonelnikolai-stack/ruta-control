// CONTRATO: patio 3D con todas las unidades de la flota lado a lado, cada una con su modelo y nivel de carga.
// Convención en METROS. Cada unidad se estaciona de reversa contra el andén (línea x=0): sus puertas quedan del lado +x
// y la cabina apunta hacia -x. El suelo del patio está en y=0 y cada vehículo se eleva alturaPiso(modelo).
// Se carga con React.lazy (export default). Con frameloop="demand" solo se dibuja cuando algo cambia.
import {
  Component, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type ComponentRef, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject,
} from 'react'
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber'
import { Html, OrbitControls } from '@react-three/drei'
import { Path, Shape, Vector3 } from 'three'
import {
  AlertTriangle, CalendarClock, CheckCircle2, LocateFixed, MonitorX, Package, RefreshCw, RotateCcw, RotateCw, Truck,
  UserRound, Wrench, ZoomIn, ZoomOut,
} from 'lucide-react'
import ModeloVehiculo3D, { alturaPiso } from './ModeloVehiculo3D'
import type { EstadoUnidad, ModeloVehiculo, UnidadPatio } from '../../lib/api'
import { etiquetaUnidad, fmtKg, fmtNum } from '../../lib/format'
import { useTema } from '../../lib/tema'
import { Boton, EtiquetaDemo, UnidadChip, Vacio } from '../ui'
import './vehiculos3d.css'

// ───────────────────────── CONFIG visual (ajustar aquí con la referencia del usuario) ─────────────────────────
const CONFIG = {
  camara: {
    fov: 40,
    near: 0.1,
    far: 600,
    /** dirección desde el centro del patio hacia la cámara (se normaliza): -x = frente de las cabinas */
    direccion: [-0.8, 0.62, 0.72] as [number, number, number],
    /** distancia = max(ancho del patio, fondo) * factor + extra */
    factorDistancia: 0.72,
    distanciaExtra: 4,
    alturaObjetivo: 1.4,
    /** punto de mira a lo largo del fondo del cajón (0 = andén, 1 = línea de alto) */
    objetivoFondo: 0.4,
  },
  controles: {
    amortiguacion: 0.12,
    distanciaMin: 3,
    /** múltiplo de la distancia inicial */
    distanciaMaxFactor: 2.4,
    /** nunca por debajo del suelo (radianes desde la vertical) */
    anguloPolarMin: 0.12,
    anguloPolarMax: Math.PI / 2 - 0.06,
    /** px que puede moverse el puntero entre presionar y soltar para contar como clic */
    umbralClicPx: 6,
    /** altura máxima (m) del punto de mira al desplazar */
    alturaMaxObjetivo: 6,
    /** botones y teclado: factor de acercamiento por paso (<1 acerca) */
    pasoZoom: 0.82,
    /** botones y teclado: grados por giro */
    pasoGiroGrados: 15,
    /** teclado (flechas): metros por paso de desplazamiento */
    pasoDesplazamiento: 1.2,
  },
  colores: {
    fondo: '#fafafa',
    piso: '#d9d9d9',
    lineas: '#ffffff',
    anden: '#a3a3a3',
    bordeAnden: '#c41230',
    seleccion: '#c41230',
    resaltado: '#c41230',
    carga: '#c9a46b',
    tarima: '#8b6b4a',
    excede: '#c41230',
  },
  /** reemplazos con el tema «negativo» (oscuro) de la app */
  coloresOscuro: {
    fondo: '#111111',
    piso: '#2b2b2b',
    lineas: '#d4d4d4',
    anden: '#404040',
    resaltado: '#e0294a',
    seleccion: '#e0294a',
  },
  luces: {
    ambiente: 0.75,
    direccional: 1.15,
    posicion: [-12, 18, 10] as [number, number, number],
    hemisferio: { cielo: '#ffffff', suelo: '#bdbdbd', intensidad: 0.35 },
  },
  patio: {
    anchoCajonMin: 3.1,
    holguraLateral: 1.3,
    holguraFondo: 1.6,
    /** separación de las puertas respecto a la línea del andén */
    retiroAnden: 0.45,
    pasilloFrente: 7,
    fondoAnden: 3,
    altoAnden: 0.22,
    margenLateral: 2.5,
    grosorLinea: 0.12,
  },
  /** largo aproximado de la cabina por tipo (solo para dimensionar cajón, aro y etiqueta) */
  largoCabina: { van: 1.5, camioneta: 1.9, camion: 2.3 },
  /** la pila ocupa el largo de la caja en proporción al PESO (carga/capacidad), no al volumen */
  pila: { largoTarima: 1.2, separacion: 0.08, holguraPared: 0.08, altoRelativo: 0.72, altoTarima: 0.12 },
  paredesTransparentes: true,
  aro: { grosor: 0.16, holguraX: 0.55, holguraZ: 0.35, opacidadResaltado: 0.14 },
  etiqueta: {
    alturaExtra: 0.85,
    /** alterna la altura de las etiquetas vecinas para que no se encimen */
    escalon: 1.1,
    /** con más unidades que esto, solo la resaltada/seleccionada muestra la etiqueta completa */
    maxCompletas: 3,
    zIndex: [30, 0] as [number, number],
  },
} as const

// ───────────────────────── Utilidades ─────────────────────────
const MODELO_GENERICO: ModeloVehiculo = {
  id: '__generico__', nombre: 'Modelo genérico', tipo: 'camioneta', descripcion: 'Sin modelo en el catálogo',
  capacidad_kg: 0, largo_m: 4, ancho_m: 2, alto_m: 2, volumen_m3: 16, carroceria: 'cabina', ejes: 2, color: '#ffffff',
}

/** Resultado cacheado: cada prueba crea un contexto WebGL; se libera al momento para no gastar el límite del navegador. */
let webglCache: boolean | null = null
function hayWebGL(): boolean {
  if (webglCache !== null) return webglCache
  if (typeof document === 'undefined') return false
  try {
    const c = document.createElement('canvas')
    const gl = (c.getContext('webgl2') || c.getContext('webgl')) as WebGLRenderingContext | WebGL2RenderingContext | null
    webglCache = !!(window.WebGLRenderingContext && gl)
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
  } catch {
    webglCache = false
  }
  return webglCache
}

/** Modelo exacto de la unidad; si no lo hay, uno de referencia (mismo tipo, o el primero) solo para dibujar. */
function resolverModelo(u: UnidadPatio, modelos: ModeloVehiculo[]): { modelo: ModeloVehiculo; exacto: boolean } {
  const exacto = u.modelo_id ? modelos.find((m) => m.id === u.modelo_id) : undefined
  if (exacto) return { modelo: exacto, exacto: true }
  return { modelo: modelos.find((m) => m.tipo === u.tipo) ?? modelos[0] ?? MODELO_GENERICO, exacto: false }
}

const largoCabina = (m: ModeloVehiculo) =>
  m.carroceria === 'van' ? CONFIG.largoCabina.van : m.tipo === 'camion' ? CONFIG.largoCabina.camion : CONFIG.largoCabina.camioneta

const acotarNum = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

interface Plaza {
  u: UnidadPatio
  modelo: ModeloVehiculo
  /** true si la unidad no tiene modelo asignado (o no está en el catálogo) y se dibuja uno de referencia */
  generico: boolean
  z: number
  anchoCajon: number
  cabina: number
  /** 0 = capacidad desconocida */
  capacidad: number
  carga: number
  /** carga/capacidad; null si la capacidad es desconocida */
  ratio: number | null
  excede: boolean
  pct: number | null
}

interface Distribucion {
  plazas: Plaza[]
  anchoPatio: number
  fondo: number
  objetivo: [number, number, number]
  posicion: [number, number, number]
  distancia: number
  limites: { xMin: number; xMax: number; zMin: number; zMax: number }
}

function distribuir(unidades: UnidadPatio[], modelos: ModeloVehiculo[]): Distribucion {
  const P = CONFIG.patio
  const base = unidades.map((u) => {
    const { modelo, exacto } = resolverModelo(u, modelos)
    // la capacidad del modelo de referencia no es de la unidad: solo se usa la del modelo exacto
    const capacidad = Number(u.capacidad_kg) > 0 ? Number(u.capacidad_kg) : exacto ? Math.max(0, Number(modelo.capacidad_kg) || 0) : 0
    const carga = Math.max(0, Number(u.carga_kg) || 0)
    const ratio = capacidad > 0 ? carga / capacidad : null
    return {
      u, modelo, generico: !exacto, capacidad, carga, ratio,
      excede: ratio !== null && ratio > 1,
      pct: ratio === null ? null : Math.round(ratio * 100),
      cabina: largoCabina(modelo),
      anchoCajon: Math.max(P.anchoCajonMin, modelo.ancho_m + P.holguraLateral),
    }
  })
  // nunca 0 (evita geometrías de ancho 0 si llegara una lista vacía)
  const anchoPatio = Math.max(P.anchoCajonMin, base.reduce((s, b) => s + b.anchoCajon, 0))
  let acumulado = -anchoPatio / 2
  const plazas: Plaza[] = base.map((b) => {
    const z = acumulado + b.anchoCajon / 2
    acumulado += b.anchoCajon
    return { ...b, z }
  })
  const largoMax = plazas.reduce((s, p) => Math.max(s, p.modelo.largo_m + p.cabina), 4)
  const fondo = largoMax + P.retiroAnden + P.holguraFondo
  const C = CONFIG.camara
  const objetivo: [number, number, number] = [-fondo * C.objetivoFondo, C.alturaObjetivo, 0]
  const distancia = Math.max(anchoPatio, fondo) * C.factorDistancia + C.distanciaExtra
  const [dx, dy, dz] = C.direccion
  const n = Math.hypot(dx, dy, dz) || 1
  const posicion: [number, number, number] = [
    objetivo[0] + (dx / n) * distancia,
    objetivo[1] + (dy / n) * distancia,
    objetivo[2] + (dz / n) * distancia,
  ]
  return {
    plazas, anchoPatio, fondo, objetivo, posicion, distancia,
    limites: { xMin: -fondo - P.pasilloFrente, xMax: P.fondoAnden, zMin: -anchoPatio / 2 - P.margenLateral, zMax: anchoPatio / 2 + P.margenLateral },
  }
}

const ICONO_ESTADO: Record<EstadoUnidad, typeof Truck> = {
  en_ruta: Truck,
  programada: CalendarClock,
  disponible: CheckCircle2,
  mantenimiento: Wrench,
}

const textoCajas = (c: number) => `${fmtNum(Math.max(0, Number(c) || 0))} ${Number(c) === 1 ? 'caja' : 'cajas'}`
const textoPct = (p: Plaza) => (p.pct === null ? 'Capacidad desconocida' : `${p.pct}% de carga`)
const textoModelo = (p: Plaza) =>
  p.generico
    ? `Sin modelo asignado (se muestra ${p.modelo === MODELO_GENERICO ? 'un modelo genérico' : p.modelo.nombre} de referencia, demo)`
    : p.modelo.nombre

// ───────────────────────── Piezas 3D ─────────────────────────
/** Elipse (aro o relleno) sobre el piso, con grosor uniforme. */
function Elipse({ rx, rz, grosor, color, opacidad = 1 }: { rx: number; rz: number; grosor?: number; color: string; opacidad?: number }) {
  const forma = useMemo(() => {
    const s = new Shape()
    s.absellipse(0, 0, rx, rz, 0, Math.PI * 2, false, 0)
    if (grosor) {
      const h = new Path()
      h.absellipse(0, 0, Math.max(0.05, rx - grosor), Math.max(0.05, rz - grosor), 0, Math.PI * 2, true, 0)
      s.holes.push(h)
    }
    return s
  }, [rx, rz, grosor])
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={2}>
      <shapeGeometry args={[forma, 72]} />
      <meshBasicMaterial color={color} transparent={opacidad < 1} opacity={opacidad} depthWrite={false} toneMapped={false} />
    </mesh>
  )
}

/** Pila de tarimas desde la pared frontal hacia las puertas, proporcional al PESO (carga/capacidad). Roja si excede. */
function PilaCarga({ modelo, ratio, paleta }: { modelo: ModeloVehiculo; ratio: number | null; paleta: Paleta }) {
  const P = CONFIG.pila
  if (ratio === null) return null
  const r = Math.min(Math.max(ratio, 0), 1)
  if (r <= 0) return null
  const excede = ratio > 1
  const largoLleno = (modelo.largo_m - P.holguraPared * 2) * r
  const columnas = modelo.ancho_m >= 1.9 ? 2 : 1
  const anchoCol = (modelo.ancho_m - P.holguraPared * 2 - P.separacion * (columnas - 1)) / columnas
  const altoPila = Math.max(0.2, modelo.alto_m * P.altoRelativo - P.altoTarima)
  const piezas: { x: number; z: number; largo: number }[] = []
  const n = Math.ceil(largoLleno / P.largoTarima)
  for (let i = 0; i < n; i++) {
    const x0 = P.holguraPared + i * P.largoTarima
    const largo = Math.min(P.largoTarima, P.holguraPared + largoLleno - x0) - P.separacion
    if (largo < 0.08) continue
    for (let c = 0; c < columnas; c++) {
      piezas.push({ x: x0 + largo / 2, z: -modelo.ancho_m / 2 + P.holguraPared + anchoCol / 2 + c * (anchoCol + P.separacion), largo })
    }
  }
  const colorCaja = excede ? paleta.excede : paleta.carga
  return (
    <group>
      {piezas.map((p, i) => (
        <group key={i} position={[p.x, 0, p.z]}>
          <mesh position={[0, P.altoTarima / 2, 0]}>
            <boxGeometry args={[p.largo, P.altoTarima, anchoCol]} />
            <meshStandardMaterial color={paleta.tarima} roughness={0.95} />
          </mesh>
          <mesh position={[0, P.altoTarima + altoPila / 2, 0]}>
            <boxGeometry args={[p.largo * 0.96, altoPila, anchoCol * 0.96]} />
            <meshStandardMaterial color={colorCaja} roughness={0.85} />
          </mesh>
        </group>
      ))}
    </group>
  )
}

function Etiqueta({ p, completa, seleccionada, resaltada }: { p: Plaza; completa: boolean; seleccionada: boolean; resaltada: boolean }) {
  const Icono = ICONO_ESTADO[p.u.estado] ?? Truck
  const alerta = p.excede || p.pct === null
  return (
    <div
      aria-hidden
      className={`vh3d-etq${seleccionada ? ' vh3d-etq--sel' : ''}${resaltada ? ' vh3d-etq--hover' : ''}${p.excede ? ' vh3d-etq--excede' : ''}`}
    >
      <strong className="vh3d-etq-codigo">{p.u.codigo}</strong>
      {completa && p.generico && (
        <span className="vh3d-etq-linea vh3d-etq-ref">
          <AlertTriangle size={12} aria-hidden /> Sin modelo asignado · referencia (demo)
        </span>
      )}
      {completa && (
        <span className="vh3d-etq-linea">
          <UserRound size={12} aria-hidden /> {p.u.chofer ?? 'Sin chofer'}
        </span>
      )}
      <span className="vh3d-etq-linea vh3d-etq-carga">
        {alerta ? <AlertTriangle size={12} aria-hidden /> : <Package size={12} aria-hidden />}
        {textoPct(p)}
        {completa && ` · ${fmtKg(p.carga)} / ${p.capacidad > 0 ? fmtKg(p.capacidad) : '—'} · ${textoCajas(p.u.cajas)}`}
        {p.excede && ' · Excede'}
      </span>
      {completa && (
        <span className="vh3d-etq-linea vh3d-etq-estado">
          <Icono size={12} aria-hidden /> {etiquetaUnidad[p.u.estado] ?? p.u.estado}
        </span>
      )}
    </div>
  )
}

function UnidadEnPatio({
  p, indice, seleccionada, resaltada, completa, paleta, onEntrar, onSalir, onClic,
}: {
  p: Plaza; indice: number; seleccionada: boolean; resaltada: boolean; completa: boolean; paleta: Paleta
  onEntrar: (c: string) => void; onSalir: (c: string) => void; onClic: (c: string) => void
}) {
  const m = p.modelo
  const piso = alturaPiso(m)
  const centroX = (m.largo_m - p.cabina) / 2
  const A = CONFIG.aro
  const rx = (m.largo_m + p.cabina) / 2 + A.holguraX
  const rz = Math.min(p.anchoCajon / 2 - 0.08, m.ancho_m / 2 + A.holguraZ + 0.2)
  const E = CONFIG.etiqueta
  const altoEtq = m.alto_m + E.alturaExtra + (indice % 2 === 1 ? E.escalon : 0)
  return (
    <group position={[-(m.largo_m + CONFIG.patio.retiroAnden), 0, p.z]}>
      {/* sobre el piso del patio (y=0) */}
      <group position={[centroX, 0.015, 0]}>
        {resaltada && !seleccionada && <Elipse rx={rx} rz={rz} color={paleta.resaltado} opacidad={A.opacidadResaltado} />}
        {seleccionada && (
          <>
            <Elipse rx={rx} rz={rz} color={paleta.seleccion} opacidad={A.opacidadResaltado} />
            <Elipse rx={rx} rz={rz} grosor={A.grosor} color={paleta.seleccion} />
          </>
        )}
      </group>
      {/* vehículo: su piso de carga queda a alturaPiso(m) sobre el suelo */}
      <group
        position={[0, piso, 0]}
        onPointerOver={(e: ThreeEvent<PointerEvent>) => {
          e.stopPropagation()
          onEntrar(p.u.codigo)
        }}
        onPointerOut={() => onSalir(p.u.codigo)}
        onClick={(e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation()
          if (e.delta > CONFIG.controles.umbralClicPx) return
          onClic(p.u.codigo)
        }}
      >
        <ModeloVehiculo3D
          modelo={m}
          codigo={p.u.codigo}
          transparente={CONFIG.paredesTransparentes}
          puertasAbiertas={false}
          seleccionado={seleccionada}
        />
        <PilaCarga modelo={m} ratio={p.ratio} paleta={paleta} />
        <Html
          position={[centroX, altoEtq, 0]}
          center
          pointerEvents="none"
          zIndexRange={[...E.zIndex]}
          wrapperClass="vh3d-etq-envoltura"
        >
          <Etiqueta p={p} completa={completa} seleccionada={seleccionada} resaltada={resaltada} />
        </Html>
      </group>
    </group>
  )
}

type Paleta = { [K in keyof typeof CONFIG.colores]: string }

function Patio({ d, paleta }: { d: Distribucion; paleta: Paleta }) {
  const P = CONFIG.patio
  const { xMin, xMax, zMin, zMax } = d.limites
  const largoX = xMax - xMin
  const largoZ = zMax - zMin
  const bordes = useMemo(() => {
    const zs: number[] = []
    let z = -d.anchoPatio / 2
    zs.push(z)
    for (const p of d.plazas) {
      z += p.anchoCajon
      zs.push(z)
    }
    return zs
  }, [d])
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[xMin + largoX / 2, 0, zMin + largoZ / 2]}>
        <planeGeometry args={[largoX, largoZ]} />
        <meshStandardMaterial color={paleta.piso} roughness={1} />
      </mesh>
      {/* separadores de cajón */}
      {bordes.map((z, i) => (
        <mesh key={i} rotation={[-Math.PI / 2, 0, 0]} position={[-d.fondo / 2, 0.006, z]}>
          <planeGeometry args={[d.fondo, P.grosorLinea]} />
          <meshBasicMaterial color={paleta.lineas} toneMapped={false} />
        </mesh>
      ))}
      {/* línea de alto frente a las cabinas */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-d.fondo, 0.006, 0]}>
        <planeGeometry args={[P.grosorLinea, d.anchoPatio]} />
        <meshBasicMaterial color={paleta.lineas} toneMapped={false} />
      </mesh>
      {/* andén (tope) detrás de las puertas */}
      <mesh position={[P.fondoAnden / 2 + 0.05, P.altoAnden / 2, 0]}>
        <boxGeometry args={[P.fondoAnden, P.altoAnden, d.anchoPatio + 1]} />
        <meshStandardMaterial color={paleta.anden} roughness={0.9} />
      </mesh>
      <mesh position={[0.06, P.altoAnden / 2, 0]}>
        <boxGeometry args={[0.04, P.altoAnden, d.anchoPatio + 1]} />
        <meshStandardMaterial color={paleta.bordeAnden} roughness={0.7} />
      </mesh>
    </group>
  )
}

type Controles = ComponentRef<typeof OrbitControls>

/**
 * Coloca la cámara en la vista general al montar, al pulsar «Centrar» y cuando cambia el número de unidades.
 * Recargas del patio con las mismas unidades (subir/bajar carga) no mueven la cámara del usuario.
 */
function Encuadre({ d, clave, controles }: { d: Distribucion; clave: string; controles: RefObject<Controles | null> }) {
  const camera = useThree((s) => s.camera)
  const invalidate = useThree((s) => s.invalidate)
  const dRef = useRef(d)
  // la distribución más reciente, sin volver a encuadrar por cada recarga (el efecto de abajo solo depende de `clave`)
  useLayoutEffect(() => {
    dRef.current = d
  }, [d])
  useEffect(() => {
    const { posicion, objetivo } = dRef.current
    camera.position.set(...posicion)
    camera.lookAt(...objetivo)
    const c = controles.current
    if (c) {
      c.target.set(...objetivo)
      c.update()
    }
    invalidate()
  }, [clave, camera, controles, invalidate])
  return null
}

class LimiteError extends Component<
  { children: ReactNode; aviso: (reintentar: () => void) => ReactNode; clave: string | number },
  { error: boolean }
> {
  state = { error: false }
  static getDerivedStateFromError() {
    return { error: true }
  }
  componentDidCatch(e: unknown) {
    console.error('PatioFlota3D:', e)
  }
  componentDidUpdate(prev: { clave: string | number }) {
    if (prev.clave !== this.props.clave && this.state.error) this.setState({ error: false })
  }
  render() {
    return this.state.error ? this.props.aviso(() => this.setState({ error: false })) : this.props.children
  }
}

function AvisoSin3D({ texto, onReintentar }: { texto: string; onReintentar?: () => void }) {
  return (
    <div className="vh3d-sin3d" role="note">
      <MonitorX size={28} aria-hidden />
      <strong>Vista 3D no disponible</strong>
      <span>{texto}</span>
      {onReintentar && (
        <Boton variante="secundario" tam="sm" icono={<RefreshCw size={14} aria-hidden />} onClick={onReintentar}>
          Reintentar
        </Boton>
      )}
    </div>
  )
}

// ───────────────────────── Componente principal ─────────────────────────
export interface PatioFlota3DProps {
  unidades: UnidadPatio[]
  modelos: ModeloVehiculo[]
  seleccion?: string | null
  onSeleccionar?: (codigo: string) => void
  alto?: number | string
  /** lista equivalente para teclado y lectores: 'accesible' (oculta hasta recibir foco) o 'visible' (debajo del 3D) */
  lista?: 'accesible' | 'visible'
}

export default function PatioFlota3D(props: PatioFlota3DProps) {
  const { unidades, modelos, seleccion = null, onSeleccionar, alto = 380, lista = 'accesible' } = props
  const webgl = useMemo(() => hayWebGL(), [])
  const { tema } = useTema()
  const paleta: Paleta = useMemo(() => (tema === 'negativo' ? { ...CONFIG.colores, ...CONFIG.coloresOscuro } : { ...CONFIG.colores }), [tema])
  const d = useMemo(() => distribuir(unidades, modelos), [unidades, modelos])
  const [hover, setHover] = useState<{ codigo: string; origen: '3d' | 'lista' } | null>(null)
  const [nonce, setNonce] = useState(0)
  /** se incrementa para volver a montar el Canvas tras perder el contexto WebGL */
  const [intento, setIntento] = useState(0)
  const [contextoPerdido, setContextoPerdido] = useState(false)
  const quitarEscucha = useRef<(() => void) | null>(null)
  const controles = useRef<Controles | null>(null)
  const lienzo = useRef<HTMLDivElement | null>(null)
  const C = CONFIG.controles
  const completas = d.plazas.length <= CONFIG.etiqueta.maxCompletas
  const idTitulo = useId()
  const idAyuda = useId()
  // la cámara del Canvas se crea una sola vez; después la mueve Encuadre
  const [camaraInicial] = useState(() => ({ fov: CONFIG.camara.fov, near: CONFIG.camara.near, far: CONFIG.camara.far, position: d.posicion }))

  useEffect(() => {
    if (lienzo.current) lienzo.current.style.cursor = hover?.origen === '3d' ? 'pointer' : ''
  }, [hover])

  useEffect(() => () => quitarEscucha.current?.(), [])

  const entrar = (codigo: string) => setHover({ codigo, origen: '3d' })
  const salir = (codigo: string) => setHover((h) => (h?.codigo === codigo ? null : h))
  const elegir = (codigo: string) => onSeleccionar?.(codigo)

  /** mantiene el punto de mira dentro del patio y por encima del suelo; la cámara se mueve lo mismo para no girar la vista */
  const acotar = useCallback(() => {
    const c = controles.current
    if (!c) return
    const t = c.target
    const { xMin, xMax, zMin, zMax } = d.limites
    const nx = acotarNum(t.x, xMin, xMax)
    const ny = acotarNum(t.y, 0, C.alturaMaxObjetivo)
    const nz = acotarNum(t.z, zMin, zMax)
    const dx = nx - t.x
    const dy = ny - t.y
    const dz = nz - t.z
    if (dx === 0 && dy === 0 && dz === 0) return
    t.set(nx, ny, nz)
    c.object.position.x += dx
    c.object.position.y += dy
    c.object.position.z += dz
  }, [d.limites, C.alturaMaxObjetivo])

  /** acercar (<1) o alejar (>1) respetando las distancias mínima y máxima */
  const zoom = (factor: number) => {
    const c = controles.current
    if (!c) return
    const offset = c.object.position.clone().sub(c.target)
    offset.setLength(acotarNum(offset.length() * factor, c.minDistance, c.maxDistance))
    c.object.position.copy(c.target).add(offset)
    c.update()
  }
  /** gira la cámara alrededor del punto de mira (eje vertical) */
  const girar = (grados: number) => {
    const c = controles.current
    if (!c) return
    const offset = c.object.position.clone().sub(c.target)
    offset.applyAxisAngle(new Vector3(0, 1, 0), (grados * Math.PI) / 180)
    c.object.position.copy(c.target).add(offset)
    c.update()
  }
  /** desplaza cámara y punto de mira sobre el piso: adelante (+) / atrás (-), derecha (+) / izquierda (-) */
  const desplazar = (adelante: number, derecha: number) => {
    const c = controles.current
    if (!c) return
    const frente = c.target.clone().sub(c.object.position)
    frente.y = 0
    if (frente.lengthSq() < 1e-6) frente.set(1, 0, 0)
    frente.normalize()
    const lado = frente.clone().cross(new Vector3(0, 1, 0)).normalize()
    const delta = frente.multiplyScalar(adelante * C.pasoDesplazamiento).add(lado.multiplyScalar(derecha * C.pasoDesplazamiento))
    c.target.add(delta)
    c.object.position.add(delta)
    c.update()
  }

  const alTeclear = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey) return
    const G = C.pasoGiroGrados
    let manejada = true
    switch (e.key) {
      case 'ArrowUp': desplazar(1, 0); break
      case 'ArrowDown': desplazar(-1, 0); break
      case 'ArrowLeft': if (e.shiftKey) girar(G); else desplazar(0, -1); break
      case 'ArrowRight': if (e.shiftKey) girar(-G); else desplazar(0, 1); break
      case '+': case '=': zoom(C.pasoZoom); break
      case '-': case '_': zoom(1 / C.pasoZoom); break
      case 'Home': setNonce((n) => n + 1); break
      default: manejada = false
    }
    if (manejada) e.preventDefault()
  }

  const reintentar = () => {
    quitarEscucha.current?.()
    quitarEscucha.current = null
    setContextoPerdido(false)
    setIntento((i) => i + 1)
  }

  if (!d.plazas.length) {
    return (
      <section className="vh3d-patio" aria-label="Patio de la flota en 3D">
        <Vacio titulo="No hay unidades en el patio" icono={<Truck aria-hidden />} />
      </section>
    )
  }

  const excedidas = d.plazas.filter((p) => p.excede).length
  const sinCapacidad = d.plazas.filter((p) => p.pct === null).length
  const resumen =
    `Patio con ${d.plazas.length} ${d.plazas.length === 1 ? 'unidad' : 'unidades'}` +
    `${excedidas ? `; ${excedidas} con carga excedida` : ''}${sinCapacidad ? `; ${sinCapacidad} con capacidad desconocida` : ''}.`
  const mostrar3D = webgl && !contextoPerdido
  const estiloPaleta = { '--vh3d-carga': paleta.carga, '--vh3d-excede': paleta.excede } as CSSProperties

  return (
    <section className="vh3d-patio" aria-label="Patio de la flota en 3D" style={estiloPaleta}>
      <div className="vh3d-barra">
        <div className="vh3d-leyenda" aria-hidden>
          <span><i className="vh3d-muestra vh3d-muestra--carga" /> Pila proporcional al peso (demo)</span>
          <span><i className="vh3d-muestra vh3d-muestra--excede" /><AlertTriangle size={12} /> Excede capacidad</span>
          <span><i className="vh3d-muestra vh3d-muestra--sel" /> Seleccionada</span>
        </div>
        <EtiquetaDemo>Acomodo en patio (demo)</EtiquetaDemo>
        {mostrar3D && (
          <div className="vh3d-controles" role="group" aria-label="Controles de la cámara 3D">
            <Boton variante="secundario" tam="sm" icono={<ZoomIn size={14} aria-hidden />} aria-label="Acercar" title="Acercar (+)" onClick={() => zoom(C.pasoZoom)} />
            <Boton variante="secundario" tam="sm" icono={<ZoomOut size={14} aria-hidden />} aria-label="Alejar" title="Alejar (−)" onClick={() => zoom(1 / C.pasoZoom)} />
            <Boton
              variante="secundario" tam="sm" icono={<RotateCcw size={14} aria-hidden />}
              aria-label={`Girar ${C.pasoGiroGrados}° a la izquierda`} title={`Girar ${C.pasoGiroGrados}° a la izquierda (Mayús + ←)`}
              onClick={() => girar(C.pasoGiroGrados)}
            />
            <Boton
              variante="secundario" tam="sm" icono={<RotateCw size={14} aria-hidden />}
              aria-label={`Girar ${C.pasoGiroGrados}° a la derecha`} title={`Girar ${C.pasoGiroGrados}° a la derecha (Mayús + →)`}
              onClick={() => girar(-C.pasoGiroGrados)}
            />
            <Boton variante="secundario" tam="sm" icono={<LocateFixed size={14} aria-hidden />} title="Centrar (Inicio)" onClick={() => setNonce((n) => n + 1)}>
              Centrar
            </Boton>
          </div>
        )}
      </div>

      <div
        ref={lienzo}
        className="vh3d-lienzo"
        style={{ height: alto }}
        onPointerLeave={() => setHover((h) => (h?.origen === '3d' ? null : h))}
        {...(mostrar3D
          ? {
              tabIndex: 0,
              role: 'application',
              'aria-roledescription': 'vista 3D',
              'aria-label': `Vista 3D del patio. ${resumen}`,
              'aria-describedby': idAyuda,
              onKeyDown: alTeclear,
            }
          : {})}
      >
        {!webgl ? (
          <AvisoSin3D texto="Tu navegador o equipo no tiene WebGL activo. Usa la lista de unidades para consultar la carga." />
        ) : contextoPerdido ? (
          <AvisoSin3D texto="Se perdió el contexto gráfico (WebGL). Usa la lista de unidades o vuelve a intentar." onReintentar={reintentar} />
        ) : (
          <LimiteError
            clave={`${d.plazas.length}|${tema}|${intento}`}
            aviso={(reiniciar) => (
              <AvisoSin3D texto="No se pudo dibujar la escena 3D. Usa la lista de unidades para consultar la carga." onReintentar={reiniciar} />
            )}
          >
            <Canvas
              key={intento}
              frameloop="demand"
              dpr={[1, 2]}
              camera={camaraInicial}
              fallback={<AvisoSin3D texto="Tu navegador no soporta WebGL." />}
              aria-hidden
              onCreated={({ gl }) => {
                quitarEscucha.current?.()
                const el = gl.domElement
                const alPerder = (ev: Event) => {
                  ev.preventDefault()
                  setContextoPerdido(true)
                }
                el.addEventListener('webglcontextlost', alPerder)
                quitarEscucha.current = () => el.removeEventListener('webglcontextlost', alPerder)
              }}
            >
              <color attach="background" args={[paleta.fondo]} />
              <ambientLight intensity={CONFIG.luces.ambiente} />
              <directionalLight position={CONFIG.luces.posicion} intensity={CONFIG.luces.direccional} />
              <hemisphereLight args={[CONFIG.luces.hemisferio.cielo, CONFIG.luces.hemisferio.suelo, CONFIG.luces.hemisferio.intensidad]} />
              <Suspense fallback={null}>
                <Patio d={d} paleta={paleta} />
                {d.plazas.map((p, i) => {
                  const sel = p.u.codigo === seleccion
                  const res = hover?.codigo === p.u.codigo
                  return (
                    <UnidadEnPatio
                      key={p.u.id ?? p.u.codigo}
                      p={p}
                      indice={i}
                      seleccionada={sel}
                      resaltada={res}
                      completa={completas || sel || res}
                      paleta={paleta}
                      onEntrar={entrar}
                      onSalir={salir}
                      onClic={elegir}
                    />
                  )
                })}
              </Suspense>
              <OrbitControls
                ref={controles}
                makeDefault
                enableDamping
                dampingFactor={C.amortiguacion}
                minDistance={C.distanciaMin}
                maxDistance={d.distancia * C.distanciaMaxFactor}
                minPolarAngle={C.anguloPolarMin}
                maxPolarAngle={C.anguloPolarMax}
                screenSpacePanning={false}
                onChange={acotar}
              />
              <Encuadre d={d} clave={`${nonce}|${d.plazas.length}`} controles={controles} />
            </Canvas>
          </LimiteError>
        )}
      </div>
      {mostrar3D && (
        <p className="vh3d-ayuda" id={idAyuda}>
          Ratón: arrastra para girar · rueda o pellizco para acercar · clic derecho o dos dedos para desplazar · clic en una unidad para
          abrirla. Teclado (con la vista enfocada): flechas para desplazar · Mayús + ←/→ para girar · + / − para acercar o alejar · Inicio
          para centrar.
        </p>
      )}

      <div className={lista === 'visible' ? 'vh3d-lista-caja' : 'vh3d-lista-caja vh3d-sr-foco'}>
        <p className="vh3d-lista-titulo" id={idTitulo}>
          {resumen} Lista equivalente a la vista 3D:
        </p>
        <ul className="vh3d-lista" aria-labelledby={idTitulo}>
          {d.plazas.map((p) => {
            const sel = p.u.codigo === seleccion
            const alerta = p.excede || p.pct === null
            const clase = `vh3d-item${sel ? ' vh3d-item--sel' : ''}${p.excede ? ' vh3d-item--excede' : ''}`
            const contenido = (
              <>
                <span className="vh3d-item-cab">
                  <strong>{p.u.codigo}</strong>
                  <UnidadChip estado={p.u.estado} />
                </span>
                <span className={`vh3d-item-linea${p.generico ? ' vh3d-item-ref' : ''}`}>
                  {p.generico && <AlertTriangle size={13} aria-hidden />}
                  {textoModelo(p)}
                </span>
                <span className="vh3d-item-linea">
                  <UserRound size={13} aria-hidden /> {p.u.chofer ?? 'Sin chofer'}
                </span>
                <span className="vh3d-item-linea vh3d-item-carga">
                  {alerta ? <AlertTriangle size={13} aria-hidden /> : <Package size={13} aria-hidden />}
                  {textoPct(p)} · {fmtKg(p.carga)} / {p.capacidad > 0 ? fmtKg(p.capacidad) : '—'} · {textoCajas(p.u.cajas)}
                  {p.excede ? ' · Excede la capacidad' : ''}
                </span>
                <span className="vh3d-medidor" aria-hidden>
                  <span style={{ width: `${Math.min(100, p.pct ?? 0)}%` }} />
                </span>
              </>
            )
            const quitarHover = () => setHover((h) => (h?.codigo === p.u.codigo && h.origen === 'lista' ? null : h))
            return (
              <li key={p.u.id ?? p.u.codigo}>
                {onSeleccionar ? (
                  <button
                    type="button"
                    className={clase}
                    aria-pressed={sel}
                    onClick={() => elegir(p.u.codigo)}
                    onFocus={() => setHover({ codigo: p.u.codigo, origen: 'lista' })}
                    onBlur={quitarHover}
                    onMouseEnter={() => setHover({ codigo: p.u.codigo, origen: 'lista' })}
                    onMouseLeave={quitarHover}
                  >
                    {contenido}
                  </button>
                ) : (
                  <div className={clase} tabIndex={0} onFocus={() => setHover({ codigo: p.u.codigo, origen: 'lista' })} onBlur={quitarHover}>
                    {contenido}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}
