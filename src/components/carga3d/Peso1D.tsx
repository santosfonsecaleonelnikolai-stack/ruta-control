// Vista 1D del peso: medidores de peso/volumen vs capacidad y distribución a lo largo de la caja de carga.
// Sin librerías de gráficas: solo CSS. Todos los números con fmtKg / fmtPct / fmtNum.
import { useId, type CSSProperties, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, CircleHelp, Crosshair, DoorOpen, OctagonAlert, PackageX, Truck } from 'lucide-react'
import type { ModeloVehiculo } from '../../lib/api'
import type { ResultadoEmpaque } from '../../lib/empaque'
import { fmtKg, fmtNum, fmtPct } from '../../lib/format'
import { EtiquetaDemo } from '../ui'
import './Peso1D.css'

/** Constantes de ajuste rápido (umbrales, escala, colores, alturas y geometría aproximada de ejes para la estimación demo). */
const CONFIG = {
  /** % de capacidad (peso o volumen) a partir del cual se avisa "Cerca del límite" */
  umbralCercaPct: 90,
  /** marcas dibujadas sobre las barras (% de la capacidad) */
  marcasPct: [80, 100],
  /** la pista de peso muestra al menos hasta este % de la capacidad (deja ver la zona de exceso) */
  escalaPesoPct: 115,
  /** la pista de volumen muestra hasta este % (el volumen no puede exceder la caja) */
  escalaVolumenPct: 100,
  /** tramos de respaldo de la tira longitudinal si empaque.distribucion viene vacío (el motor entrega 10) */
  tramos: 10,
  /** si el centro de gravedad queda a menos de este % de un extremo, su etiqueta se alinea hacia dentro */
  cgBordePct: 10,
  /**
   * Geometría aproximada para estimar el reparto de la carga entre ejes (DEMO, no es una báscula).
   * delantero_m: posición del eje delantero en metros respecto a la pared frontal de la caja (negativo = bajo la cabina).
   * trasero_frac: posición del eje trasero (o centro del tándem) como fracción del largo interior de la caja.
   */
  ejes: {
    van: { delantero_m: -1.0, trasero_frac: { 2: 0.62, 3: 0.6 } as Record<number, number> },
    cabina: { delantero_m: -1.3, trasero_frac: { 2: 0.68, 3: 0.64 } as Record<number, number> },
  },
  /** decimales para metros y m³ */
  decimalesM: 2,
  /** colores (tokens de la marca; sin verde). Se inyectan como variables CSS --p1d-* */
  colores: {
    relleno: 'var(--rc-gris-700)',
    cerca: 'var(--rc-ambar)',
    rojo: 'var(--rc-rojo)',
    rojoOsc: 'var(--rc-rojo-osc)',
    tramo: 'var(--rc-gris-600)',
    tramoMax: 'var(--rc-texto)',
    ejeDelantero: 'var(--rc-gris-400)',
    ejeTrasero: 'var(--rc-gris-700)',
    sinCapacidad: 'var(--rc-gris-400)',
  },
  /** alturas en px (escritorio / móvil ≤ 900 px) */
  alturas: { pista: 18, pistaMovil: 14, tira: 120, tiraMovil: 96, barraEjes: 14 },
} as const

/** Variables CSS que salen de CONFIG (un solo lugar para ajustar el aspecto). */
const VARS_CSS = {
  '--p1d-relleno': CONFIG.colores.relleno,
  '--p1d-cerca': CONFIG.colores.cerca,
  '--p1d-rojo': CONFIG.colores.rojo,
  '--p1d-rojo-osc': CONFIG.colores.rojoOsc,
  '--p1d-tramo': CONFIG.colores.tramo,
  '--p1d-tramo-max': CONFIG.colores.tramoMax,
  '--p1d-eje-del': CONFIG.colores.ejeDelantero,
  '--p1d-eje-tras': CONFIG.colores.ejeTrasero,
  '--p1d-sincap': CONFIG.colores.sinCapacidad,
  '--p1d-pista-alto': `${CONFIG.alturas.pista}px`,
  '--p1d-pista-alto-movil': `${CONFIG.alturas.pistaMovil}px`,
  '--p1d-tira-alto': `${CONFIG.alturas.tira}px`,
  '--p1d-tira-alto-movil': `${CONFIG.alturas.tiraMovil}px`,
  '--p1d-ejes-alto': `${CONFIG.alturas.barraEjes}px`,
} as CSSProperties

const TITULO_DEFECTO = 'Peso y espacio'

export interface Peso1DProps {
  empaque: ResultadoEmpaque
  /** Capacidad de peso (kg). Debe ser la misma `capacidad_kg` del Contenedor que se pasó a empacar(). */
  capacidadKg: number
  /**
   * Volumen interior (m³). Debe corresponder al Contenedor que se pasó a empacar().
   * Si viene en 0 se deduce de empaque.pct_volumen.
   */
  volumenMaxM3: number
  /** Largo interior del Contenedor que se empacó (cm). */
  largoCm: number
  modelo?: ModeloVehiculo | null
  /**
   * Título de la sección (por defecto "Peso y espacio"). Con null o '' no se pinta el título
   * (úsalo dentro de una <Tarjeta> que ya lo titula). Si se omite y el componente está dentro del
   * cuerpo de una <Tarjeta>, el título por defecto queda solo para lectores de pantalla.
   */
  titulo?: string | null
  /** Oculta la tira longitudinal y el reparto entre ejes (solo medidores) */
  soloMedidores?: boolean
  /**
   * Quita borde, fondo y relleno propios. Si se omite, se quitan solos cuando el componente es hijo
   * directo del cuerpo de una <Tarjeta>; con `false` se fuerza el marco.
   */
  sinMarco?: boolean
  /** Ancho interior del Contenedor que se empacó (cm). Si no viene se usa modelo.ancho_m. */
  anchoCm?: number
  className?: string
}

type Tono = 'normal' | 'cerca' | 'excede' | 'sincap'
type TonoEstado = Tono | 'nocabe'

const r = (v: number, d = 0) => {
  const f = 10 ** d
  return Math.round(v * f) / f
}
const fmtM = (m: number) => `${fmtNum(r(m, CONFIG.decimalesM))} m`
const fmtM3 = (m3: number) => `${fmtNum(r(m3, CONFIG.decimalesM))} m³`
const kg = (v: number) => fmtKg(r(v, v !== 0 && Math.abs(v) < 10 ? 1 : 0))
const pct = (v: number) => fmtPct(r(v, 1))
const fin = (v: unknown) => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : 0
}
const cajas = (n: number) => `${fmtNum(n)} ${n === 1 ? 'caja' : 'cajas'}`

export default function Peso1D({
  empaque, capacidadKg, volumenMaxM3, largoCm, modelo, titulo, soloMedidores = false, sinMarco, anchoCm, className,
}: Peso1DProps) {
  const idBase = useId()
  const tituloTxt = titulo === undefined ? TITULO_DEFECTO : (titulo ?? '').trim()
  const conTitulo = tituloTxt !== ''

  const peso = Math.max(0, fin(empaque?.peso_kg))
  const vol = Math.max(0, fin(empaque?.volumen_m3))
  const cap = Math.max(0, fin(capacidadKg))
  const largo = Math.max(0, fin(largoCm))
  // Volumen: el que se pasa; si no viene, el que implica el motor (volumen / pct_volumen).
  const pctVolMotor = fin(empaque?.pct_volumen)
  const volMaxProp = Math.max(0, fin(volumenMaxM3))
  const volMax = volMaxProp > 0 ? volMaxProp : pctVolMotor > 0 && vol > 0 ? vol / (pctVolMotor / 100) : 0

  const colocadas = Array.isArray(empaque?.colocadas) ? empaque.colocadas : []
  const distRaw = Array.isArray(empaque?.distribucion) ? empaque.distribucion : []
  const pesoColocadas = colocadas.reduce((s, c) => s + Math.max(0, fin(c?.peso_kg)), 0)
  const pesoDist = distRaw.reduce<number>((s, v) => s + Math.max(0, fin(v)), 0)
  /** kilos que sí quedaron dentro de la caja de carga */
  const pesoAcomodado = pesoColocadas > 0 ? pesoColocadas : pesoDist
  const sinLugar = (Array.isArray(empaque?.no_colocadas) ? empaque.no_colocadas : []).reduce((s, n) => s + Math.max(0, fin(n?.cantidad)), 0)

  const sinCap = cap <= 0
  const pctPeso = sinCap ? 0 : (peso / cap) * 100
  const pctVol = volMax > 0 ? (vol / volMax) * 100 : 0
  const excedeKg = sinCap ? 0 : Math.max(0, peso - cap)
  // El estado coincide con el motor: basta con que uno de los dos marque exceso.
  const excede = !sinCap && (peso > cap || empaque?.excede_peso === true)
  const tonoPeso: Tono = sinCap ? 'sincap' : excede ? 'excede' : pctPeso >= CONFIG.umbralCercaPct ? 'cerca' : 'normal'
  const tonoVol: Tono = volMax <= 0 ? 'sincap' : vol > volMax * 1.0001 ? 'excede' : pctVol >= CONFIG.umbralCercaPct ? 'cerca' : 'normal'
  const libreKg = Math.max(0, cap - peso)
  const libreM3 = Math.max(0, volMax - vol)

  // Estado combinado: peso + espacio. El texto (lo que se anuncia) solo cambia al cambiar el tono.
  const pesoCerca = tonoPeso === 'cerca'
  const volCerca = tonoVol === 'cerca' || tonoVol === 'excede'
  const tonoEstado: TonoEstado = excede
    ? 'excede'
    : sinLugar > 0
      ? 'nocabe'
      : sinCap
        ? 'sincap'
        : pesoCerca || volCerca
          ? 'cerca'
          : 'normal'
  const resumenVol = volMax > 0 ? ` y ocupa ${pct(pctVol)} del volumen` : ''

  const estado: { icono: ReactNode; texto: string; detalle: string } =
    tonoEstado === 'excede'
      ? {
          icono: <OctagonAlert aria-hidden />,
          texto: 'Excede la capacidad de peso',
          detalle:
            excedeKg > 0
              ? `Sobran ${kg(excedeKg)}: lleva ${pct(pctPeso)} de ${kg(cap)}. Baja carga antes de salir.`
              : 'El acomodo marca exceso de peso. Baja carga antes de salir.',
        }
      : tonoEstado === 'nocabe'
        ? {
            icono: <PackageX aria-hidden />,
            texto: 'No cabe toda la carga',
            detalle: `${cajas(sinLugar)} sin lugar dentro de la caja de carga: limita el espacio.${
              sinCap ? ' La unidad no tiene capacidad de peso registrada.' : ` El peso va en ${pct(pctPeso)} de la capacidad.`
            }`,
          }
        : tonoEstado === 'sincap'
          ? {
              icono: <CircleHelp aria-hidden />,
              texto: 'Capacidad no registrada',
              detalle:
                peso > 0
                  ? `La unidad no tiene capacidad de peso registrada: no se puede saber si ${kg(peso)} es demasiado.`
                  : 'Registra la capacidad de peso de la unidad o elige un modelo para medir la carga.',
            }
          : tonoEstado === 'cerca'
            ? {
                icono: <AlertTriangle aria-hidden />,
                texto: 'Cerca del límite',
                detalle:
                  pesoCerca && volCerca
                    ? `Limitan el peso y el espacio: lleva ${pct(pctPeso)} de la capacidad${resumenVol}.`
                    : pesoCerca
                      ? `Limita el peso: lleva ${pct(pctPeso)} de la capacidad${resumenVol}.`
                      : `Limita el espacio: ocupa ${pct(pctVol)} del volumen; el peso va en ${pct(pctPeso)}.`,
              }
            : {
                icono: <CheckCircle2 aria-hidden />,
                texto: 'Dentro de capacidad',
                detalle: `Lleva ${pct(pctPeso)} de la capacidad de peso${resumenVol}.`,
              }

  const clases = [
    'p1d',
    sinMarco === true ? 'p1d--plano' : sinMarco === false ? 'p1d--marco' : '',
    titulo === undefined ? 'p1d--titulo-auto' : '',
    className ?? '',
  ].filter(Boolean).join(' ')

  return (
    <section
      className={clases}
      style={VARS_CSS}
      {...(conTitulo ? { 'aria-labelledby': `${idBase}-t` } : { 'aria-label': TITULO_DEFECTO })}
    >
      {conTitulo || modelo ? (
        <header className="p1d__cab">
          {conTitulo ? <h3 id={`${idBase}-t`} className="p1d__titulo">{tituloTxt}</h3> : null}
          {modelo ? (
            <span className="p1d__modelo">
              <Truck aria-hidden /> {modelo.nombre}
            </span>
          ) : null}
        </header>
      ) : null}

      <div className={`p1d-estado p1d-estado--${tonoEstado}`}>
        {estado.icono}
        <div>
          {/* Región viva solo con el texto del estado: se anuncia al cruzar un umbral, no en cada edición. */}
          <strong className="p1d-estado__texto" role="status" aria-live="polite" aria-atomic="true">
            {estado.texto}
          </strong>
          <span className="p1d-estado__detalle">{estado.detalle}</span>
        </div>
      </div>

      <Medidor
        id={`${idBase}-peso`}
        etiqueta="Peso de la carga"
        valor={peso}
        maximo={cap}
        escalaPct={CONFIG.escalaPesoPct}
        tono={tonoPeso}
        fmt={kg}
        sinMaximoTexto="sin capacidad de peso registrada"
        conZonaExceso
      />
      {sinLugar > 0 ? (
        <p className="p1d-acomodado">
          <span>Acomodado dentro de la caja:</span> <strong>{kg(pesoAcomodado)}</strong>
          {peso > pesoAcomodado ? (
            <>
              {' · '}
              <span>sin lugar:</span> <strong>{kg(peso - pesoAcomodado)}</strong>
            </>
          ) : null}
        </p>
      ) : null}
      <Medidor
        id={`${idBase}-vol`}
        etiqueta="Volumen ocupado"
        valor={vol}
        maximo={volMax}
        escalaPct={CONFIG.escalaVolumenPct}
        tono={tonoVol}
        fmt={fmtM3}
        sinMaximoTexto="sin volumen interior registrado"
      />

      <p className="p1d-libre">
        <span className="p1d-libre__k">Aún caben:</span>{' '}
        <strong>{sinCap ? 'peso sin registrar' : kg(libreKg)}</strong> ·{' '}
        <strong>{volMax > 0 ? fmtM3(libreM3) : 'volumen sin registrar'}</strong>
        <span className="p1d-libre__nota"> (volumen libre teórico; confirma en la vista 3D si cabe una caja más)</span>
      </p>

      {sinLugar > 0 && tonoEstado !== 'nocabe' ? (
        <p className="p1d-aviso">
          <PackageX aria-hidden /> {fmtNum(sinLugar)} {sinLugar === 1 ? 'caja quedó' : 'cajas quedaron'} sin lugar dentro de la caja de carga.
        </p>
      ) : null}

      {soloMedidores ? null : (
        <TiraLongitudinal
          idBase={idBase}
          empaque={empaque}
          distRaw={distRaw}
          largoCm={largo}
          peso={peso}
          pesoColocadas={pesoColocadas}
          sinLugar={sinLugar}
          anchoCm={anchoCm}
          modelo={modelo ?? null}
        />
      )}
    </section>
  )
}

/* ───────────────────────── Medidor (barra 1D con role="meter") ───────────────────────── */

function Medidor({
  id, etiqueta, valor, maximo, escalaPct, tono, fmt, sinMaximoTexto, conZonaExceso = false,
}: {
  id: string; etiqueta: string; valor: number; maximo: number; escalaPct: number; tono: Tono
  fmt: (v: number) => string; sinMaximoTexto: string; conZonaExceso?: boolean
}) {
  const sinMax = maximo <= 0
  const escala = sinMax ? Math.max(valor, 1e-9) : Math.max(maximo * (escalaPct / 100), valor * 1.02, 1e-9)
  const pos = (v: number) => Math.min(100, Math.max(0, (v / escala) * 100))
  const p = sinMax ? 0 : (valor / maximo) * 100
  const dentro = sinMax ? 0 : Math.min(valor, maximo)
  const exceso = !sinMax && valor > maximo
  const texto = sinMax
    ? `${fmt(valor)}; ${sinMaximoTexto}`
    : `${fmt(valor)} de ${fmt(maximo)} (${pct(p)})${exceso ? `, excede por ${fmt(valor - maximo)}` : ''}`

  return (
    <div className={`p1d-med p1d-med--${tono}`}>
      <div className="p1d-med__cab">
        <span id={`${id}-l`} className="p1d-med__etq">{etiqueta}</span>
        <span className="p1d-med__val" aria-hidden>
          <strong>{fmt(valor)}</strong>
          {sinMax ? <> · {sinMaximoTexto}</> : <> de {fmt(maximo)} · {pct(p)}</>}
        </span>
      </div>
      <div
        className="p1d-pista"
        role="meter"
        aria-labelledby={`${id}-l`}
        aria-valuemin={0}
        aria-valuemax={sinMax ? Math.max(r(valor, 2), 1) : r(maximo, 2)}
        aria-valuenow={sinMax ? r(valor, 2) : r(dentro, 2)}
        aria-valuetext={texto}
      >
        {sinMax ? (
          <span className="p1d-pista__sincap" aria-hidden />
        ) : (
          <>
            {conZonaExceso ? (
              <span className="p1d-pista__zona" style={{ left: `${pos(maximo)}%`, width: `${100 - pos(maximo)}%` }} aria-hidden />
            ) : null}
            <span className="p1d-pista__relleno" style={{ width: `${pos(dentro)}%` }} aria-hidden />
            {exceso ? (
              <span
                className="p1d-pista__exceso"
                style={{ left: `${pos(maximo)}%`, width: `${pos(valor) - pos(maximo)}%` }}
                aria-hidden
              />
            ) : null}
            {CONFIG.marcasPct.map((m) => (
              <span key={m} className={`p1d-pista__marca${m === 100 ? ' p1d-pista__marca--max' : ''}`} style={{ left: `${pos((maximo * m) / 100)}%` }} aria-hidden />
            ))}
          </>
        )}
      </div>
      {sinMax ? null : (
        <div className="p1d-escala" aria-hidden>
          <span style={{ left: 0 }} className="p1d-escala__ini">0</span>
          {CONFIG.marcasPct.map((m) => (
            <span key={m} style={{ left: `${pos((maximo * m) / 100)}%` }} className={m === 100 ? 'p1d-escala__max' : undefined}>
              {fmtPct(m)}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

/* ───────────────────────── Tira longitudinal + reparto entre ejes ───────────────────────── */

function TiraLongitudinal({
  idBase, empaque, distRaw, largoCm, peso, pesoColocadas, sinLugar, anchoCm, modelo,
}: {
  idBase: string; empaque: ResultadoEmpaque; distRaw: readonly number[]; largoCm: number; peso: number
  pesoColocadas: number; sinLugar: number; anchoCm?: number; modelo: ModeloVehiculo | null
}) {
  // Tantos tramos como entregue el motor (el contrato dice 10); CONFIG.tramos solo es respaldo.
  const n = distRaw.length > 0 ? distRaw.length : CONFIG.tramos
  const dist = Array.from({ length: n }, (_, i) => Math.max(0, fin(distRaw[i])))
  const totalDist = dist.reduce((s, v) => s + v, 0)
  const maxTramo = Math.max(...dist, 0)
  const largoM = largoCm / 100
  const tramoM = largoM / n

  // Centro de gravedad longitudinal (cm): del empaque; si no viene, se estima con la distribución por tramos.
  const cg = empaque?.centro_gravedad ?? null
  let cgX: number | null = cg && Number.isFinite(cg.x) ? cg.x : null
  if (cgX == null && totalDist > 0 && largoCm > 0) {
    cgX = dist.reduce((s, v, i) => s + v * ((i + 0.5) * (largoCm / n)), 0) / totalDist
  }
  const cgPct = cgX != null && largoCm > 0 ? Math.min(100, Math.max(0, (cgX / largoCm) * 100)) : null
  const cgLado = cgPct == null ? '' : cgPct < CONFIG.cgBordePct ? ' p1d-cg--ini' : cgPct > 100 - CONFIG.cgBordePct ? ' p1d-cg--fin' : ''
  const idxMax = maxTramo > 0 ? dist.indexOf(maxTramo) : -1

  // Lateral (ancho del contenedor empacado; si no, el del modelo) y altura del CG.
  const anchoModelo = modelo ? fin(modelo.ancho_m) * 100 : 0
  const anchoEf = fin(anchoCm) > 0 ? fin(anchoCm) : anchoModelo > 0 ? anchoModelo : null
  const lateralCm = cg && anchoEf != null && Number.isFinite(cg.z) ? cg.z - anchoEf / 2 : null
  const alturaM = cg && Number.isFinite(cg.y) ? cg.y / 100 : null

  // Reparto estimado eje delantero / trasero (palanca simple sobre la carga acomodada; DEMO).
  const carroceria = modelo?.carroceria
  const clave: keyof typeof CONFIG.ejes =
    typeof carroceria === 'string' && Object.prototype.hasOwnProperty.call(CONFIG.ejes, carroceria) ? carroceria : 'cabina'
  const geo = CONFIG.ejes[clave]
  const ejesNum = fin(modelo?.ejes)
  const nEjes = ejesNum >= 2 ? Math.round(ejesNum) : 2
  const xf = geo.delantero_m
  const xr = (geo.trasero_frac[nEjes] ?? geo.trasero_frac[2]) * largoM
  // Solo cuenta lo que quedó dentro de la caja (nunca las cajas sin lugar).
  const cargaParaEjes = totalDist > 0 ? totalDist : pesoColocadas
  let reparto: { del: number; tras: number; delKg: number; trasKg: number; trasEje: boolean } | null = null
  if (cgX != null && cargaParaEjes > 0 && xr > xf) {
    const bruto = (cgX / 100 - xf) / (xr - xf)
    const tras = Math.min(1, Math.max(0, bruto))
    reparto = { del: 1 - tras, tras, delKg: (1 - tras) * cargaParaEjes, trasKg: tras * cargaParaEjes, trasEje: bruto > 1 }
  }
  const ejeTrasPct = largoM > 0 ? Math.min(100, Math.max(0, (xr / largoM) * 100)) : null
  const conEje = ejeTrasPct != null && ejeTrasPct > 0 && ejeTrasPct < 100

  const sinCarga = totalDist <= 0 && cgX == null
  const textoVacio =
    peso > 0
      ? sinLugar > 0
        ? 'Ninguna caja pudo acomodarse dentro de la caja de carga: revisa las medidas de los productos y de la unidad.'
        : 'El acomodo no devolvió cómo se reparte el peso dentro de la caja.'
      : 'Sin carga acomodada: agrega producto para ver la distribución.'

  return (
    <div className="p1d-dist">
      <div className="p1d-dist__cab">
        <h4 id={`${idBase}-d`}>Distribución a lo largo de la caja</h4>
        {largoM > 0 ? <span className="p1d-dist__largo">Largo interior {fmtM(largoM)}</span> : null}
      </div>

      {sinCarga ? (
        <p className="p1d-vacio">
          {peso > 0 ? <PackageX aria-hidden /> : null} {textoVacio}
        </p>
      ) : (
        <>
          <div className="p1d-tira-marco">
            <div className="p1d-tira__ext p1d-tira__ext--ini" aria-hidden>
              <Truck /> <span>Cabina</span>
            </div>
            <div
              className="p1d-tira"
              role="img"
              aria-labelledby={`${idBase}-d`}
              aria-describedby={`${idBase}-dt`}
              style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}
            >
              {dist.map((v, i) => {
                const h = maxTramo > 0 ? (v / maxTramo) * 100 : 0
                return (
                  <div key={i} className={`p1d-tramo${i === idxMax ? ' p1d-tramo--max' : ''}`}>
                    <span className="p1d-tramo__kg">{v > 0 ? fmtNum(r(v)) : ''}</span>
                    <span className="p1d-tramo__barra" style={{ height: `${h}%` }} />
                    <span className="p1d-tramo__n">{i + 1}</span>
                  </div>
                )
              })}
              {cgPct != null ? (
                <div className={`p1d-cg${cgLado}`} style={{ left: `${cgPct}%` }} aria-hidden>
                  <span className="p1d-cg__etq">
                    <Crosshair /> CG
                  </span>
                </div>
              ) : null}
              {conEje ? (
                <div className="p1d-eje" style={{ left: `${ejeTrasPct}%` }} aria-hidden>
                  <span className="p1d-eje__rueda" />
                </div>
              ) : null}
            </div>
            <div className="p1d-tira__ext p1d-tira__ext--fin" aria-hidden>
              <DoorOpen /> <span>Puertas</span>
            </div>
          </div>
          <div className="p1d-tira__leyenda" aria-hidden>
            <span><i className="p1d-ley p1d-ley--barra" /> kg por tramo</span>
            <span><i className="p1d-ley p1d-ley--cg" /> centro de gravedad (CG)</span>
            {conEje ? <span><i className="p1d-ley p1d-ley--eje" /> eje trasero (posición aprox.)</span> : null}
          </div>

          <ul className="p1d-datos">
            {cgX != null ? (
              <li>
                <span>Centro de gravedad</span>
                <strong>
                  {fmtM(cgX / 100)} desde la pared frontal
                  {alturaM != null ? ` · ${fmtM(alturaM)} sobre el piso` : ''}
                  {lateralCm != null
                    ? Math.abs(lateralCm) < 1
                      ? ' · centrado'
                      : ` · ${fmtNum(r(Math.abs(lateralCm)))} cm a la ${lateralCm > 0 ? 'derecha' : 'izquierda'}`
                    : ''}
                </strong>
              </li>
            ) : null}
            {idxMax >= 0 ? (
              <li>
                <span>Tramo más cargado</span>
                <strong>
                  {idxMax + 1} ({fmtM(idxMax * tramoM)}–{fmtM((idxMax + 1) * tramoM)}) · {kg(maxTramo)}
                </strong>
              </li>
            ) : null}
          </ul>

          {/* Visible y operable con teclado/táctil (no depende de title ni de hover). */}
          <details className="p1d-tabla">
            <summary>Ver kilos por tramo</summary>
            <table id={`${idBase}-dt`}>
              <caption>Kilos por tramo, de la cabina (tramo 1) a las puertas (tramo {n})</caption>
              <thead>
                <tr><th scope="col">Tramo</th><th scope="col">Desde la pared frontal</th><th scope="col">Peso</th></tr>
              </thead>
              <tbody>
                {dist.map((v, i) => (
                  <tr key={i} className={i === idxMax ? 'p1d-tabla__max' : undefined}>
                    <th scope="row">{i + 1}</th>
                    <td>{fmtM(i * tramoM)} a {fmtM((i + 1) * tramoM)}</td>
                    <td>{kg(v)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>

          {reparto ? (
            <div className="p1d-ejes">
              <div className="p1d-ejes__cab">
                <h4 id={`${idBase}-e`}>Reparto de la carga entre ejes</h4>
                <EtiquetaDemo>Estimación (demo)</EtiquetaDemo>
              </div>
              <div
                className="p1d-ejes__barra"
                role="img"
                aria-labelledby={`${idBase}-e`}
                aria-describedby={`${idBase}-et`}
              >
                <span className="p1d-ejes__del" style={{ width: `${reparto.del * 100}%` }} />
                <span className="p1d-ejes__tras" style={{ width: `${reparto.tras * 100}%` }} />
              </div>
              <div className="p1d-ejes__val" id={`${idBase}-et`}>
                <span>
                  <strong>Eje delantero:</strong> {kg(reparto.delKg)} ({pct(reparto.del * 100)})
                </span>
                <span>
                  <strong>Eje{nEjes >= 3 ? 's' : ''} trasero{nEjes >= 3 ? 's (tándem)' : ''}:</strong> {kg(reparto.trasKg)} ({pct(reparto.tras * 100)})
                </span>
              </div>
              {reparto.trasEje ? (
                <p className="p1d-aviso">
                  <AlertTriangle aria-hidden /> El centro de gravedad queda detrás del eje trasero: el eje delantero se aligera. Recorre carga hacia la cabina.
                </p>
              ) : null}
              <p className="p1d-nota">
                Cálculo aproximado con la posición típica de los ejes para este tipo de unidad; solo considera la carga
                acomodada, no el peso del vehículo. No sustituye una báscula.
              </p>
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
