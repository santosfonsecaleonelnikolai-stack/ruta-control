// CONTRATO: modelo 3D simplificado (caja con cabina, ruedas y carga) con control para ver la carga.
// Las props NO deben cambiar. Implementado con CSS 3D (preserve-3d + perspective), sin librerías.
import { memo, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { AlertCircle, AlertTriangle, ChevronDown, ChevronUp, Eye, EyeOff, Info, Layers, Package, Rotate3d, RotateCcw, RotateCw, Undo2 } from 'lucide-react'
import type { TipoUnidad } from '../lib/api'
import { fmtKg, fmtNum, fmtPct } from '../lib/format'
import { Boton, EtiquetaDemo } from './ui'
import './Camion3D.css'

export interface Camion3DProps {
  codigo: string
  tipo: TipoUnidad
  /** total de cajas a bordo */
  cajas: number
  /** número de pallets a bordo */
  pallets: number
  cargaKg: number
  capacidadKg: number
  /** controlado: true = caja abierta mostrando la carga */
  verCarga: boolean
  onVerCargaChange?: (v: boolean) => void
}

/* ------------------------------------------------------------------ */
/* Geometría (px). Ejes CSS: x → derecha (frente del vehículo), y → abajo, z → hacia el observador. */
/* ------------------------------------------------------------------ */

interface Geom {
  caja: { x0: number; x1: number; alto: number; ancho: number }
  cab: { x0: number; x1: number; alto: number; ancho: number }
  /** cofre (solo camioneta): de cab.x1 a x1 */
  cofre?: { x1: number; alto: number }
  ruedas: { r: number; t: number; ejes: number[] }
  chasis: { x0: number; x1: number; ancho: number }
}

/** y del piso de la caja de carga */
const PISO = 28

const GEOM: Record<TipoUnidad, Geom> = {
  camion: {
    caja: { x0: -150, x1: 40, alto: 112, ancho: 100 },
    cab: { x0: 46, x1: 114, alto: 82, ancho: 94 },
    ruedas: { r: 22, t: 14, ejes: [-114, -68, 82] },
    chasis: { x0: -146, x1: 112, ancho: 64 },
  },
  camioneta: {
    caja: { x0: -104, x1: 24, alto: 84, ancho: 88 },
    cab: { x0: 24, x1: 70, alto: 84, ancho: 88 },
    cofre: { x1: 96, alto: 36 },
    ruedas: { r: 18, t: 12, ejes: [-68, 70] },
    chasis: { x0: -100, x1: 92, ancho: 52 },
  },
}

const MAX_PALLETS = 24
/** límite de dibujo: cada caja son 5 capas 3D; más de esto se nota en teléfonos modestos */
const MAX_CAJAS = 96

interface Vista {
  rx: number
  ry: number
}
const VISTA_INICIAL: Vista = { rx: -16, ry: -32 }
/** vista de 3/4 trasera y desde arriba para ver la carga por las puertas abiertas */
const VISTA_CARGA: Vista = { rx: -32, ry: 30 }
const RX_MIN = -72
const RX_MAX = -2
const PASO_BOTON = 30
const PASO_TECLA = 15
const PASO_INCLINAR = 15
/** px que debe moverse el puntero antes de considerarlo un arrastre (un clic con temblor no fija la vista) */
const UMBRAL_ARRASTRE = 4

const limitar = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
const plural = (n: number, uno: string, varios: string) => `${fmtNum(n)} ${n === 1 ? uno : varios}`

/* ------------------------------------------------------------------ */
/* Primitivas 3D                                                       */
/* ------------------------------------------------------------------ */

type Cara = 'frente' | 'atras' | 'der' | 'izq' | 'techo' | 'piso'

interface CuboProps {
  /** centro */
  x: number
  y: number
  z: number
  /** largo (x), ancho (z), alto (y) */
  l: number
  a: number
  h: number
  className?: string
  contenido?: Partial<Record<Cara, ReactNode>>
  claseCara?: Partial<Record<Cara, string>>
  omitir?: Cara[]
}

/** Prisma rectangular: frente = +z, atras = −z, der = +x, izq = −x, techo = −y, piso = +y. */
function Cubo({ x, y, z, l, a, h, className = '', contenido, claseCara, omitir }: CuboProps) {
  const caras: [Cara, number, number, string][] = [
    ['frente', l, h, `translateZ(${a / 2}px)`],
    ['atras', l, h, `rotateY(180deg) translateZ(${a / 2}px)`],
    ['der', a, h, `rotateY(90deg) translateZ(${l / 2}px)`],
    ['izq', a, h, `rotateY(-90deg) translateZ(${l / 2}px)`],
    ['techo', l, a, `rotateX(90deg) translateZ(${h / 2}px)`],
    ['piso', l, a, `rotateX(-90deg) translateZ(${h / 2}px)`],
  ]
  return (
    <div className={`c3d-obj ${className}`} style={{ transform: `translate3d(${x}px, ${y}px, ${z}px)` }}>
      {caras
        .filter(([c]) => !omitir?.includes(c))
        .map(([c, w, hh, t]) => (
          <div
            key={c}
            className={`c3d-cara c3d-cara--${c} ${claseCara?.[c] ?? ''}`}
            style={{ width: w, height: hh, marginLeft: -w / 2, marginTop: -hh / 2, transform: t }}
          >
            {contenido?.[c]}
          </div>
        ))}
    </div>
  )
}

/** Rueda: dos discos + banda de rodadura poligonal. El eje es z. */
function Rueda({ x, y, z, r, t }: { x: number; y: number; z: number; r: number; t: number }) {
  const N = 12
  const seg = 2 * r * Math.tan(Math.PI / N) + 1
  const lado = z >= 0 ? 1 : -1
  return (
    <div className="c3d-obj" style={{ transform: `translate3d(${x}px, ${y}px, ${z}px)` }}>
      {[1, -1].map((s) => (
        <div
          key={s}
          className={`c3d-cara c3d-rueda-disco ${s === lado ? 'c3d-rueda-disco--ext' : ''}`}
          style={{ width: 2 * r, height: 2 * r, marginLeft: -r, marginTop: -r, transform: `translateZ(${(s * t) / 2}px)` }}
        />
      ))}
      {Array.from({ length: N }, (_, i) => (
        <div
          key={i}
          className="c3d-cara c3d-rueda-banda"
          style={{
            width: seg,
            height: t,
            marginLeft: -seg / 2,
            marginTop: -t / 2,
            transform: `rotateZ(${(i * 360) / N}deg) translateY(${-(r - 0.5)}px) rotateX(90deg)`,
          }}
        />
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Acomodo de la carga                                                 */
/* ------------------------------------------------------------------ */

interface Pieza {
  key: string
  tipo: 'pallet' | 'carton'
  /** número de pallet (1…n, desde la cabina) */
  num?: number
  x: number
  y: number
  z: number
  l: number
  a: number
  h: number
}

function repartir(total: number, partes: number): number[] {
  const base = Math.floor(total / partes)
  const resto = total % partes
  return Array.from({ length: partes }, (_, i) => base + (i < resto ? 1 : 0))
}

/** Reparte las cajas entre los pallets y las apila dentro de la caja de carga. */
function acomodarCarga(g: Geom, cajas: number, pallets: number): { piezas: Pieza[]; cajasMostradas: number; palletsMostrados: number } {
  const p = limitar(Math.floor(pallets || 0), 0, MAX_PALLETS)
  const c = limitar(Math.floor(cajas || 0), 0, MAX_CAJAS)
  const piezas: Pieza[] = []
  const { x0, x1, alto, ancho } = g.caja
  const m = 6
  const gap = 4
  const largoUtil = x1 - x0 - m * 2
  const anchoUtil = ancho - m * 2
  const altoUtil = alto - 8
  const grupos = p > 0 ? p : c > 0 ? 1 : 0
  if (!grupos) return { piezas, cajasMostradas: 0, palletsMostrados: 0 }

  const conPallet = p > 0
  const filas = conPallet && grupos >= 2 ? 2 : 1
  const cols = Math.ceil(grupos / filas)
  let pl: number
  let pa: number
  if (conPallet) {
    pl = Math.min(44, (largoUtil - (cols - 1) * gap) / cols)
    pa = filas === 2 ? Math.min(40, (anchoUtil - gap) / 2) : Math.min(40, anchoUtil)
  } else {
    // sin pallets: las cajas van directo al piso, desde la cabina hacia atrás
    pl = Math.min(largoUtil, Math.max(40, Math.ceil(c / 12) * 22))
    pa = anchoUtil
  }
  const hp = conPallet ? 10 : 0
  const porGrupo = repartir(c, grupos)

  for (let i = 0; i < grupos; i++) {
    const col = Math.floor(i / filas)
    const fila = i % filas
    const cx = x1 - m - pl / 2 - col * (pl + gap)
    const cz = filas === 2 ? (fila === 0 ? 1 : -1) * (pa / 2 + gap / 2) : 0
    if (conPallet) {
      piezas.push({ key: `p${i}`, tipo: 'pallet', num: i + 1, x: cx, y: PISO - hp / 2, z: cz, l: pl, a: pa, h: hp })
    }
    const n = porGrupo[i]
    if (!n) continue
    // elige la rejilla por nivel para que la estiba quepa a lo alto
    let gx = 1
    let gz = 1
    let bh = 16
    for (const tam of [20, 16, 13, 10, 8, 6, 5]) {
      gx = Math.max(1, Math.floor(pl / tam))
      gz = Math.max(1, Math.floor(pa / tam))
      const niveles = Math.ceil(n / (gx * gz))
      bh = Math.min(tam * 0.85, (altoUtil - hp) / niveles)
      if (bh >= 6) break
    }
    const cl = pl / gx
    const ca = pa / gz
    const porNivel = gx * gz
    for (let k = 0; k < n; k++) {
      const nivel = Math.floor(k / porNivel)
      const pos = k % porNivel
      const ix = pos % gx
      const iz = Math.floor(pos / gx)
      piezas.push({
        key: `c${i}-${k}`,
        tipo: 'carton',
        x: cx - pl / 2 + (ix + 0.5) * cl,
        y: PISO - hp - (nivel + 0.5) * bh,
        z: cz - pa / 2 + (iz + 0.5) * ca,
        l: Math.max(2, cl - 1.6),
        a: Math.max(2, ca - 1.6),
        h: Math.max(2, bh - 1),
      })
    }
  }
  return { piezas, cajasMostradas: c, palletsMostrados: p }
}

/* ------------------------------------------------------------------ */
/* Modelo                                                              */
/* ------------------------------------------------------------------ */

const Faros = () => (
  <>
    <div className="c3d-faro c3d-faro--a" />
    <div className="c3d-faro c3d-faro--b" />
  </>
)

function LadoCabina({ espejo, van }: { espejo?: boolean; van?: boolean }) {
  return (
    <div className={`c3d-cab-lado ${espejo ? 'c3d-cab-lado--espejo' : ''} ${van ? 'c3d-cab-lado--van' : ''}`}>
      <div className="c3d-ventana" />
      <div className="c3d-puerta-cab" />
      <div className="c3d-manija" />
      <div className="c3d-franja" />
    </div>
  )
}

function Rotulo({ codigo }: { codigo: string }) {
  return (
    <>
      <div className="c3d-rotulo">
        <span className="c3d-logo">RC</span>
        <span className="c3d-marca">Ruta Control</span>
        <span className="c3d-codigo">{codigo}</span>
      </div>
      <div className="c3d-franja c3d-franja--caja" />
    </>
  )
}

interface ModeloProps {
  tipo: TipoUnidad
  codigo: string
  abierto: boolean
  piezas: Pieza[]
}

const Modelo = memo(function Modelo({ tipo, codigo, abierto, piezas }: ModeloProps) {
  const g = GEOM[tipo]
  const { caja, cab, cofre, ruedas, chasis } = g
  const van = tipo === 'camioneta'
  const cajaL = caja.x1 - caja.x0
  const cajaCx = (caja.x0 + caja.x1) / 2
  const cajaCy = PISO - caja.alto / 2
  const cabL = cab.x1 - cab.x0
  const frenteX = cofre ? cofre.x1 : cab.x1
  const suelo = PISO + 4 + ruedas.r * 2
  const ruedaY = PISO + 4 + ruedas.r
  const ruedaZ = caja.ancho / 2 - ruedas.t / 2 - 3

  const xMin = caja.x0
  const xMax = frenteX + 6
  const yMin = PISO - Math.max(caja.alto, cab.alto)
  const despX = -(xMin + xMax) / 2
  const despY = -(yMin + suelo) / 2

  return (
    <div className="c3d-obj" style={{ transform: `translate3d(${despX}px, ${despY}px, 0)` }}>
      {/* sombra en el suelo */}
      <div
        className="c3d-cara c3d-sombra"
        style={{
          width: xMax - xMin + 70,
          height: caja.ancho + 60,
          marginLeft: -(xMax - xMin + 70) / 2,
          marginTop: -(caja.ancho + 60) / 2,
          transform: `translate3d(${(xMin + xMax) / 2}px, ${suelo + 0.5}px, 0) rotateX(90deg)`,
        }}
      />

      {/* chasis */}
      <Cubo
        x={(chasis.x0 + chasis.x1) / 2}
        y={PISO + 7}
        z={0}
        l={chasis.x1 - chasis.x0}
        a={chasis.ancho}
        h={10}
        className="c3d-chasis"
        omitir={['piso']}
      />

      {/* ruedas */}
      {ruedas.ejes.flatMap((ex) =>
        [1, -1].map((s) => <Rueda key={`${ex}${s}`} x={ex} y={ruedaY} z={s * ruedaZ} r={ruedas.r} t={ruedas.t} />),
      )}

      {/* cabina */}
      <Cubo
        x={(cab.x0 + cab.x1) / 2}
        y={PISO - cab.alto / 2}
        z={0}
        l={cabL}
        a={cab.ancho}
        h={cab.alto}
        className="c3d-cabina"
        omitir={van ? ['izq', 'piso'] : ['piso']}
        claseCara={{ der: van ? 'c3d-cab-frente c3d-cab-frente--van' : 'c3d-cab-frente' }}
        contenido={{
          frente: <LadoCabina van={van} />,
          atras: <LadoCabina espejo van={van} />,
          der: (
            <>
              <div className="c3d-parabrisas" />
              {!van && (
                <>
                  <div className="c3d-parrilla" />
                  <Faros />
                  <div className="c3d-franja" />
                </>
              )}
            </>
          ),
        }}
      />

      {/* cofre (camioneta) */}
      {cofre && (
        <Cubo
          x={(cab.x1 + cofre.x1) / 2}
          y={PISO - cofre.alto / 2}
          z={0}
          l={cofre.x1 - cab.x1}
          a={cab.ancho}
          h={cofre.alto}
          className="c3d-cofre"
          omitir={['izq', 'piso']}
          contenido={{
            der: (
              <>
                <div className="c3d-parrilla c3d-parrilla--van" />
                <Faros />
              </>
            ),
            frente: <div className="c3d-franja c3d-franja--cofre" />,
            atras: <div className="c3d-franja c3d-franja--cofre" />,
          }}
        />
      )}

      {/* defensa */}
      <Cubo
        x={frenteX + 3}
        y={PISO - 1}
        z={0}
        l={6}
        a={cab.ancho - 6}
        h={18}
        className="c3d-defensa"
        omitir={['izq', 'piso']}
      />

      {/* caja de carga (la pared trasera son las puertas) */}
      <Cubo
        x={cajaCx}
        y={cajaCy}
        z={0}
        l={cajaL}
        a={caja.ancho}
        h={caja.alto}
        className="c3d-caja"
        omitir={['izq']}
        claseCara={{
          frente: 'c3d-pared c3d-pared--lado',
          atras: 'c3d-pared c3d-pared--lado',
          techo: 'c3d-pared c3d-pared--techo',
          der: 'c3d-pared--mampara',
          piso: 'c3d-piso-caja',
        }}
        contenido={{
          frente: <Rotulo codigo={codigo} />,
          atras: <Rotulo codigo={codigo} />,
        }}
      />

      {/* puertas traseras: giran sobre sus bisagras al abrir */}
      <div className="c3d-obj" style={{ transform: `translate3d(${caja.x0}px, ${cajaCy}px, 0) rotateY(-90deg)` }}>
        {(['a', 'b'] as const).map((p) => (
          <div
            key={p}
            className={`c3d-cara c3d-puerta c3d-puerta--${p}`}
            style={{
              width: caja.ancho / 2,
              height: caja.alto,
              marginLeft: p === 'a' ? -caja.ancho / 2 : 0,
              marginTop: -caja.alto / 2,
              transform: abierto ? `rotateY(${p === 'a' ? -108 : 108}deg)` : 'rotateY(0deg)',
            }}
          >
            <div className="c3d-puerta-barra" />
            {p === 'b' && <span className="c3d-puerta-codigo">{codigo}</span>}
          </div>
        ))}
      </div>

      {/* carga: solo se monta cuando la caja está abierta */}
      {abierto &&
        piezas.map((pz) => (
          <Cubo
            key={pz.key}
            x={pz.x}
            y={pz.y}
            z={pz.z}
            l={pz.l}
            a={pz.a}
            h={pz.h}
            className={`c3d-carga c3d-${pz.tipo}`}
            omitir={['piso']}
            claseCara={
              pz.tipo === 'pallet'
                ? { frente: 'c3d-pallet-lado', atras: 'c3d-pallet-lado', der: 'c3d-pallet-lado', izq: 'c3d-pallet-lado' }
                : undefined
            }
            contenido={
              pz.tipo === 'pallet' && pz.num
                ? {
                    frente: <span className="c3d-pallet-num">P{pz.num}</span>,
                    atras: <span className="c3d-pallet-num">P{pz.num}</span>,
                    izq: <span className="c3d-pallet-num">P{pz.num}</span>,
                  }
                : undefined
            }
          />
        ))}
    </div>
  )
})

/* ------------------------------------------------------------------ */
/* Componente público                                                  */
/* ------------------------------------------------------------------ */

export default function Camion3D({
  codigo,
  tipo,
  cajas,
  pallets,
  cargaKg,
  capacidadKg,
  verCarga,
  onVerCargaChange,
}: Camion3DProps) {
  const uid = useId()
  const idAyuda = `${uid}-ayuda`
  const idOcupacion = `${uid}-ocupacion`

  // Si el padre no maneja el cambio, el botón funciona con estado interno.
  const [abiertoInterno, setAbiertoInterno] = useState(verCarga)
  const [previoProp, setPrevioProp] = useState(verCarga)
  if (previoProp !== verCarga) {
    setPrevioProp(verCarga)
    setAbiertoInterno(verCarga)
  }
  const abierto = onVerCargaChange ? verCarga : abiertoInterno

  // null = vista automática (cambia sola al abrir/cerrar la caja); el usuario la fija al girar.
  const [vistaUsuario, setVistaUsuario] = useState<Vista | null>(null)
  // Vueltas completas (múltiplo de 360°) que se suman a la vista automática para que, al restablecer
  // tras varios giros, la transición tome el camino corto en lugar de dar vueltas.
  const [vueltas, setVueltas] = useState(0)
  const auto = abierto ? VISTA_CARGA : VISTA_INICIAL
  const vista: Vista = vistaUsuario ?? { rx: auto.rx, ry: auto.ry + vueltas }
  const [arrastrando, setArrastrando] = useState(false)
  const arrastre = useRef<{ id: number; x: number; y: number; v: Vista; movido: boolean } | null>(null)

  const geom = GEOM[tipo] ?? GEOM.camion
  const tipoSeguro: TipoUnidad = GEOM[tipo] ? tipo : 'camion'
  const { piezas, cajasMostradas, palletsMostrados } = useMemo(
    () => acomodarCarga(geom, cajas, pallets),
    [geom, cajas, pallets],
  )

  const nCajas = Math.max(0, Math.floor(cajas || 0))
  const nPallets = Math.max(0, Math.floor(pallets || 0))
  const kg = Math.max(0, cargaKg || 0)
  const cap = Math.max(0, capacidadKg || 0)
  const sinCapacidad = cap <= 0
  const pct = sinCapacidad ? 0 : (kg / cap) * 100
  const pctTxt = fmtPct(Math.round(pct * 10) / 10)
  const nivel: 'normal' | 'alto' | 'exceso' = sinCapacidad ? 'normal' : pct > 100 ? 'exceso' : pct >= 90 ? 'alto' : 'normal'
  const nombreTipo = tipoSeguro === 'camioneta' ? 'Camioneta' : 'Camión'

  // El detalle de carga y ocupación ya está en el resumen y el medidor de abajo; aquí solo lo esencial.
  const descripcion = `${nombreTipo} ${codigo}, modelo 3D simplificado, caja ${abierto ? 'abierta mostrando la carga' : 'cerrada'}`
  const notaPallets =
    palletsMostrados > 0
      ? (palletsMostrados === 1 ? 'Pallet rotulado P1' : `Pallets numerados P1…P${palletsMostrados} desde la cabina`) +
        (palletsMostrados > 1 && cajasMostradas > 0 ? ' · reparto de cajas ilustrativo' : '')
      : null

  const cambiarCarga = () => {
    const nuevo = !abierto
    if (onVerCargaChange) onVerCargaChange(nuevo)
    else setAbiertoInterno(nuevo)
  }

  const girar = (dy: number, dx = 0) =>
    setVistaUsuario((v) => {
      const base = v ?? vista
      return { ry: base.ry + dy, rx: limitar(base.rx + dx, RX_MIN, RX_MAX) }
    })

  const restablecer = () => {
    if (!vistaUsuario) return
    // destino equivalente (±360°) más cercano al ángulo actual: la transición no da vueltas extra
    setVueltas(Math.round((vistaUsuario.ry - auto.ry) / 360) * 360)
    setVistaUsuario(null)
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    arrastre.current = { id: e.pointerId, x: e.clientX, y: e.clientY, v: vista, movido: false }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const a = arrastre.current
    if (!a || a.id !== e.pointerId) return
    const dx = e.clientX - a.x
    const dy = e.clientY - a.y
    if (!a.movido) {
      if (Math.hypot(dx, dy) < UMBRAL_ARRASTRE) return
      a.movido = true
      setArrastrando(true)
    }
    setVistaUsuario({ ry: a.v.ry + dx * 0.5, rx: limitar(a.v.rx - dy * 0.35, RX_MIN, RX_MAX) })
  }
  const terminarArrastre = (e: PointerEvent<HTMLDivElement>) => {
    const a = arrastre.current
    if (!a || a.id !== e.pointerId) return
    arrastre.current = null
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    setArrastrando(false)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    switch (e.key) {
      case 'ArrowLeft':
        girar(-PASO_TECLA)
        break
      case 'ArrowRight':
        girar(PASO_TECLA)
        break
      case 'ArrowDown':
        girar(0, -8)
        break
      case 'ArrowUp':
        girar(0, 8)
        break
      case 'Home':
        restablecer()
        break
      default:
        return
    }
    e.preventDefault()
  }

  return (
    <div className={`c3d c3d--${tipoSeguro} ${abierto ? 'c3d--abierto' : ''}`}>
      <div
        className={`c3d-escena ${arrastrando ? 'c3d-escena--arrastrando' : ''}`}
        role="group"
        aria-roledescription="visor 3D"
        aria-label={descripcion}
        aria-describedby={idAyuda}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={terminarArrastre}
        onPointerCancel={terminarArrastre}
        onLostPointerCapture={terminarArrastre}
        onKeyDown={onKeyDown}
      >
        <div className="c3d-sup">
          <EtiquetaDemo>{abierto ? 'Modelo 3D simplificado · acomodo ilustrativo' : 'Modelo 3D simplificado'}</EtiquetaDemo>
          <span className="c3d-placa">
            <span className="c3d-placa-tipo">{nombreTipo}</span>
            <span className="rc-folio">{codigo}</span>
          </span>
        </div>

        <div className="c3d-lienzo" aria-hidden="true">
          <div
            className="c3d-mundo"
            style={{ transform: `scale(var(--c3d-s, 1)) rotateX(${vista.rx}deg) rotateY(${vista.ry}deg)` }}
          >
            <Modelo tipo={tipoSeguro} codigo={codigo} abierto={abierto} piezas={piezas} />
          </div>
        </div>

        <p className="c3d-ayuda" id={idAyuda}>
          <Rotate3d size={14} aria-hidden />
          <span>
            Arrastra para girar<span className="c3d-ayuda-teclado"> · flechas del teclado · Inicio restablece</span>
          </span>
        </p>
      </div>

      <div className="c3d-controles">
        <Boton
          variante={abierto ? 'secundario' : 'primario'}
          icono={abierto ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
          onClick={cambiarCarga}
        >
          {abierto ? 'Ocultar carga' : 'Ver carga'}
        </Boton>
        <div className="c3d-giro" role="group" aria-label="Girar el modelo">
          <Boton
            variante="secundario"
            tam="sm"
            className="c3d-btn-icono"
            aria-label="Girar a la izquierda"
            title="Girar a la izquierda"
            icono={<RotateCcw size={16} aria-hidden />}
            onClick={() => girar(-PASO_BOTON)}
          />
          <Boton
            variante="secundario"
            tam="sm"
            className="c3d-btn-icono"
            aria-label="Girar a la derecha"
            title="Girar a la derecha"
            icono={<RotateCw size={16} aria-hidden />}
            onClick={() => girar(PASO_BOTON)}
          />
          <Boton
            variante="secundario"
            tam="sm"
            className="c3d-btn-icono"
            aria-label="Subir la vista (ver desde más arriba)"
            title="Subir la vista"
            icono={<ChevronUp size={16} aria-hidden />}
            onClick={() => girar(0, -PASO_INCLINAR)}
          />
          <Boton
            variante="secundario"
            tam="sm"
            className="c3d-btn-icono"
            aria-label="Bajar la vista (ver más de lado)"
            title="Bajar la vista"
            icono={<ChevronDown size={16} aria-hidden />}
            onClick={() => girar(0, PASO_INCLINAR)}
          />
          {/* aria-disabled en vez de disabled: al restablecer, el foco del teclado no se pierde */}
          <Boton
            variante="fantasma"
            tam="sm"
            className="c3d-btn-restablecer"
            icono={<Undo2 size={16} aria-hidden />}
            onClick={restablecer}
            aria-disabled={vistaUsuario === null}
          >
            Restablecer
          </Boton>
        </div>
      </div>

      <ul className="c3d-resumen" aria-label="Carga a bordo">
        <li>
          <Package size={15} aria-hidden />
          {plural(nCajas, 'caja', 'cajas')}
        </li>
        <li>
          <Layers size={15} aria-hidden />
          {plural(nPallets, 'pallet', 'pallets')}
        </li>
        {notaPallets && (
          <li className="c3d-resumen-nota">
            <Info size={15} aria-hidden />
            {notaPallets}
          </li>
        )}
        {(nCajas > cajasMostradas || nPallets > palletsMostrados) && (
          <li className="c3d-resumen-nota">
            <Info size={15} aria-hidden />
            El modelo dibuja hasta {fmtNum(MAX_CAJAS)} cajas y {fmtNum(MAX_PALLETS)} pallets
          </li>
        )}
      </ul>

      <div className={`c3d-ocupacion c3d-ocupacion--${sinCapacidad ? 'sin-capacidad' : nivel}`}>
        <div className="c3d-ocupacion-cab">
          <span id={idOcupacion}>Ocupación por peso</span>
          <strong>{sinCapacidad ? `${fmtKg(kg)} a bordo` : `${fmtKg(kg)} de ${fmtKg(cap)} · ${pctTxt}`}</strong>
        </div>
        {sinCapacidad ? (
          <p className="c3d-aviso c3d-aviso--info">
            <Info size={15} aria-hidden />
            Capacidad no registrada: no se puede calcular la ocupación
          </p>
        ) : (
          <div
            className="c3d-barra"
            role="meter"
            aria-labelledby={idOcupacion}
            aria-valuemin={0}
            aria-valuemax={cap}
            aria-valuenow={Math.min(kg, cap)}
            aria-valuetext={`${fmtKg(kg)} de ${fmtKg(cap)}, ${pctTxt}`}
          >
            <div className="c3d-barra-relleno" style={{ width: `${limitar(pct, 0, 100)}%` }} />
          </div>
        )}
        {nivel === 'exceso' && (
          <p className="c3d-aviso">
            <AlertTriangle size={15} aria-hidden />
            Sobrecarga: excede la capacidad en {fmtKg(Math.round(kg - cap))}
          </p>
        )}
        {nivel === 'alto' && (
          <p className="c3d-aviso c3d-aviso--alto">
            <AlertCircle size={15} aria-hidden />
            Casi a capacidad máxima
          </p>
        )}
      </div>
    </div>
  )
}
