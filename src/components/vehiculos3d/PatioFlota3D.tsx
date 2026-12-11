// CONTRATO: patio 3D con todas las unidades de la flota lado a lado, cada una con su modelo y nivel de carga.
// Convención en METROS. Cada unidad se estaciona de reversa contra el andén (línea x=0): sus puertas quedan del lado +x
// y la cabina apunta hacia -x. El suelo del patio está en y=0 y cada vehículo se eleva alturaPiso(modelo).
// Se carga con React.lazy (export default). Con frameloop="demand" solo se dibuja cuando algo cambia.
import {
  Component, Suspense, useEffect, useId, useMemo, useRef, useState, type ComponentRef, type ReactNode, type RefObject,
} from 'react'
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber'
import { Html, OrbitControls } from '@react-three/drei'
import { Path, Shape } from 'three'
import {
  AlertTriangle, CalendarClock, CheckCircle2, LocateFixed, MonitorX, Package, Truck, UserRound, Wrench,
} from 'lucide-react'
import ModeloVehiculo3D, { alturaPiso } from './ModeloVehiculo3D'
import type { EstadoUnidad, ModeloVehiculo, UnidadPatio } from '../../lib/api'
import { etiquetaUnidad, fmtKg } from '../../lib/format'
import { useTema } from '../../lib/tema'
import { Boton, EtiquetaDemo, UnidadChip } from '../ui'
import './vehiculos3d.css'

// ───────────────────────── CONFIG visual (ajustar aquí con la referencia del usuario) ─────────────────────────
const CONFIG = {
  camara: {
    fov: 40,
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
  luces: { ambiente: 0.75, direccional: 1.15, posicion: [-12, 18, 10] as [number, number, number] },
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

function hayWebGL(): boolean {
  if (typeof document === 'undefined') return false
  try {
    const c = document.createElement('canvas')
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')))
  } catch {
    return false
  }
}

function resolverModelo(u: UnidadPatio, modelos: ModeloVehiculo[]): ModeloVehiculo | null {
  return (
    modelos.find((m) => m.id === u.modelo_id) ??
    modelos.find((m) => m.tipo === u.tipo) ??
    modelos[0] ??
    null
  )
}

const largoCabina = (m: ModeloVehiculo) =>
  m.carroceria === 'van' ? CONFIG.largoCabina.van : m.tipo === 'camion' ? CONFIG.largoCabina.camion : CONFIG.largoCabina.camioneta

interface Plaza {
  u: UnidadPatio
  modelo: ModeloVehiculo
  generico: boolean
  z: number
  anchoCajon: number
  cabina: number
  capacidad: number
  ratio: number
  excede: boolean
  pct: number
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
    const encontrado = resolverModelo(u, modelos)
    const modelo = encontrado ?? MODELO_GENERICO
    const capacidad = Number(u.capacidad_kg) > 0 ? Number(u.capacidad_kg) : Number(modelo.capacidad_kg)
    const carga = Math.max(0, Number(u.carga_kg) || 0)
    const ratio = capacidad > 0 ? carga / capacidad : carga > 0 ? 2 : 0
    return {
      u, modelo, generico: !encontrado, capacidad, ratio, excede: ratio > 1, pct: Math.round(ratio * 100),
      cabina: largoCabina(modelo),
      anchoCajon: Math.max(P.anchoCajonMin, modelo.ancho_m + P.holguraLateral),
    }
  })
  const anchoPatio = base.reduce((s, b) => s + b.anchoCajon, 0)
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

/** Pila de tarimas desde la pared frontal hacia las puertas, proporcional a carga/capacidad. Roja si excede. */
function PilaCarga({ modelo, ratio }: { modelo: ModeloVehiculo; ratio: number }) {
  const P = CONFIG.pila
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
  const colorCaja = excede ? CONFIG.colores.excede : CONFIG.colores.carga
  return (
    <group>
      {piezas.map((p, i) => (
        <group key={i} position={[p.x, 0, p.z]}>
          <mesh position={[0, P.altoTarima / 2, 0]}>
            <boxGeometry args={[p.largo, P.altoTarima, anchoCol]} />
            <meshStandardMaterial color={CONFIG.colores.tarima} roughness={0.95} />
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
  return (
    <div
      aria-hidden
      className={`vh3d-etq${seleccionada ? ' vh3d-etq--sel' : ''}${resaltada ? ' vh3d-etq--hover' : ''}${p.excede ? ' vh3d-etq--excede' : ''}`}
    >
      <strong className="vh3d-etq-codigo">{p.u.codigo}</strong>
      {completa && (
        <span className="vh3d-etq-linea">
          <UserRound size={12} aria-hidden /> {p.u.chofer ?? 'Sin chofer'}
        </span>
      )}
      <span className="vh3d-etq-linea vh3d-etq-carga">
        {p.excede ? <AlertTriangle size={12} aria-hidden /> : <Package size={12} aria-hidden />}
        {p.pct}% de carga
        {completa && ` · ${fmtKg(Number(p.u.carga_kg) || 0)} / ${p.capacidad > 0 ? fmtKg(p.capacidad) : 'sin capacidad'}`}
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
        <PilaCarga modelo={m} ratio={p.ratio} />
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

/** Coloca la cámara en la vista general al montar, al cambiar el patio y al pulsar «Centrar». */
function Encuadre({ d, nonce, controles }: { d: Distribucion; nonce: number; controles: RefObject<Controles | null> }) {
  const camera = useThree((s) => s.camera)
  const invalidate = useThree((s) => s.invalidate)
  const clave = `${d.posicion.map((v) => v.toFixed(2)).join(',')}|${d.objetivo.map((v) => v.toFixed(2)).join(',')}`
  const dRef = useRef(d)
  dRef.current = d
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
  }, [clave, nonce, camera, controles, invalidate])
  return null
}

class LimiteError extends Component<{ children: ReactNode; aviso: ReactNode }, { error: boolean }> {
  state = { error: false }
  static getDerivedStateFromError() {
    return { error: true }
  }
  componentDidCatch(e: unknown) {
    console.error('PatioFlota3D:', e)
  }
  render() {
    return this.state.error ? this.props.aviso : this.props.children
  }
}

function AvisoSin3D({ texto }: { texto: string }) {
  return (
    <div className="vh3d-sin3d" role="note">
      <MonitorX size={28} aria-hidden />
      <strong>Vista 3D no disponible</strong>
      <span>{texto}</span>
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
  const webgl = useMemo(hayWebGL, [])
  const { tema } = useTema()
  const paleta: Paleta = useMemo(() => (tema === 'negativo' ? { ...CONFIG.colores, ...CONFIG.coloresOscuro } : { ...CONFIG.colores }), [tema])
  const d = useMemo(() => distribuir(unidades, modelos), [unidades, modelos])
  const [hover, setHover] = useState<{ codigo: string; origen: '3d' | 'lista' } | null>(null)
  const [nonce, setNonce] = useState(0)
  const controles = useRef<Controles | null>(null)
  const lienzo = useRef<HTMLDivElement | null>(null)
  const C = CONFIG.controles
  const completas = d.plazas.length <= CONFIG.etiqueta.maxCompletas
  const idTitulo = useId()

  useEffect(() => {
    if (lienzo.current) lienzo.current.style.cursor = hover?.origen === '3d' ? 'pointer' : ''
  }, [hover])

  const entrar = (codigo: string) => setHover({ codigo, origen: '3d' })
  const salir = (codigo: string) => setHover((h) => (h?.codigo === codigo ? null : h))
  const elegir = (codigo: string) => onSeleccionar?.(codigo)

  /** mantiene el punto de mira dentro del patio y por encima del suelo */
  const acotar = () => {
    const c = controles.current
    if (!c) return
    const t = c.target
    const { xMin, xMax, zMin, zMax } = d.limites
    t.x = Math.min(xMax, Math.max(xMin, t.x))
    t.z = Math.min(zMax, Math.max(zMin, t.z))
    t.y = Math.min(6, Math.max(0, t.y))
  }

  const excedidas = d.plazas.filter((p) => p.excede).length
  const resumen = `Patio con ${d.plazas.length} ${d.plazas.length === 1 ? 'unidad' : 'unidades'}${excedidas ? `; ${excedidas} con carga excedida` : ''}.`

  return (
    <section className="vh3d-patio" aria-label="Patio de la flota en 3D">
      <div className="vh3d-barra">
        <div className="vh3d-leyenda" aria-hidden>
          <span><i className="vh3d-muestra vh3d-muestra--carga" /> Carga a bordo</span>
          <span><i className="vh3d-muestra vh3d-muestra--excede" /><AlertTriangle size={12} /> Excede capacidad</span>
          <span><i className="vh3d-muestra vh3d-muestra--sel" /> Seleccionada</span>
        </div>
        <EtiquetaDemo>Acomodo en patio (demo)</EtiquetaDemo>
        {webgl && (
          <Boton variante="secundario" tam="sm" icono={<LocateFixed size={14} aria-hidden />} onClick={() => setNonce((n) => n + 1)}>
            Centrar
          </Boton>
        )}
      </div>

      <div
        ref={lienzo}
        className="vh3d-lienzo"
        style={{ height: alto }}
        onPointerLeave={() => setHover((h) => (h?.origen === '3d' ? null : h))}
      >
        {!webgl ? (
          <AvisoSin3D texto="Tu navegador o equipo no tiene WebGL activo. Usa la lista de unidades para consultar la carga." />
        ) : (
          <LimiteError aviso={<AvisoSin3D texto="No se pudo dibujar la escena 3D. Usa la lista de unidades para consultar la carga." />}>
            <Canvas
              frameloop="demand"
              dpr={[1, 2]}
              camera={{ fov: CONFIG.camara.fov, near: 0.1, far: 600, position: d.posicion }}
              fallback={<AvisoSin3D texto="Tu navegador no soporta WebGL." />}
              aria-hidden
            >
              <color attach="background" args={[paleta.fondo]} />
              <ambientLight intensity={CONFIG.luces.ambiente} />
              <directionalLight position={CONFIG.luces.posicion} intensity={CONFIG.luces.direccional} />
              <hemisphereLight args={['#ffffff', '#bdbdbd', 0.35]} />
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
              <Encuadre d={d} nonce={nonce} controles={controles} />
            </Canvas>
          </LimiteError>
        )}
      </div>
      {webgl && (
        <p className="vh3d-ayuda">
          Arrastra para girar · rueda o pellizco para acercar · clic derecho o dos dedos para desplazar · clic en una unidad para abrirla.
        </p>
      )}

      <div className={lista === 'visible' ? 'vh3d-lista-caja' : 'vh3d-lista-caja vh3d-sr-foco'}>
        <p className="vh3d-lista-titulo" id={idTitulo}>
          {resumen} Lista equivalente a la vista 3D:
        </p>
        <ul className="vh3d-lista" aria-labelledby={idTitulo}>
          {d.plazas.map((p) => {
            const sel = p.u.codigo === seleccion
            const clase = `vh3d-item${sel ? ' vh3d-item--sel' : ''}${p.excede ? ' vh3d-item--excede' : ''}`
            const contenido = (
              <>
                <span className="vh3d-item-cab">
                  <strong>{p.u.codigo}</strong>
                  <UnidadChip estado={p.u.estado} />
                </span>
                <span className="vh3d-item-linea">
                  {p.modelo.nombre}
                  {p.generico ? ' (sin modelo asignado)' : ''}
                </span>
                <span className="vh3d-item-linea">
                  <UserRound size={13} aria-hidden /> {p.u.chofer ?? 'Sin chofer'}
                </span>
                <span className="vh3d-item-linea">
                  {p.excede ? <AlertTriangle size={13} aria-hidden /> : <Package size={13} aria-hidden />}
                  {p.pct}% de carga · {fmtKg(Number(p.u.carga_kg) || 0)} / {p.capacidad > 0 ? fmtKg(p.capacidad) : 'sin capacidad'}
                  {p.excede ? ' · Excede la capacidad' : ''}
                </span>
                <span className="vh3d-medidor" aria-hidden>
                  <span style={{ width: `${Math.min(100, p.pct)}%` }} />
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
