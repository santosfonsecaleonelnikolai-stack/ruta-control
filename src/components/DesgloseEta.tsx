// CONTRATO: desglose de la llegada estimada (base + semáforos + zonas escolares).
// Las props NO deben cambiar.
import { AlertTriangle, CheckCircle2, ChevronDown, Clock, Database, HardDrive, Route, School, TrafficCone } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import type { Estimacion, EscuelaEnRuta, SemaforoEnRuta } from '../lib/api'
import { modo } from '../lib/backend'
import { TZ, fmtFecha, fmtFechaHora, fmtHora, fmtMin, hoyMX } from '../lib/format'
import { Chip, EtiquetaDemo } from './ui'
import './DesgloseEta.css'

export interface DesgloseEtaProps {
  estimacion: Estimacion | null | undefined
  /** una sola línea con chips (para listas y tarjetas pequeñas) */
  compacto?: boolean
  titulo?: string
}

const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const dec = (v: number, max = 1) => v.toLocaleString('es-MX', { maximumFractionDigits: max })
/** Minutos con un decimal (para sumandos pequeños como semáforos). */
const minDec = (m: number) => `${dec(m)} min`
const masMin = (m: number) => `+${minDec(m)}`
const seg = (s: number) => `${dec(s)} s`
const metros = (m: number) => (m >= 1000 ? `${dec(m / 1000, 2)} km` : `${Math.round(m).toLocaleString('es-MX')} m`)
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

const NIVELES: Record<string, string> = {
  preescolar: 'Preescolar',
  primaria: 'Primaria',
  secundaria: 'Secundaria',
  bachillerato: 'Bachillerato',
  preparatoria: 'Preparatoria',
  universidad: 'Universidad',
}
const etiquetaNivel = (nivel: string) => NIVELES[String(nivel ?? '').toLowerCase()] ?? nivel

/** YYYY-MM-DD en Ciudad de México de un ISO (para saber si la hora cae hoy). */
const fDiaMX = new Intl.DateTimeFormat('en-CA', { timeZone: TZ })
const diaMX = (iso?: string | null) => {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : fDiaMX.format(d)
}
const esHoy = (iso?: string | null) => {
  const d = diaMX(iso)
  return d == null || d === hoyMX()
}
/** Hora sola si es hoy; con fecha si es otro día (viajes de días anteriores o después de medianoche). */
const horaConFecha = (iso?: string | null) => (esHoy(iso) ? fmtHora(iso) : fmtFechaHora(iso))

const TEXTO_GUARDADO =
  modo === 'supabase'
    ? 'Cálculo guardado en Supabase.'
    : 'Cálculo guardado en Postgres local del navegador (demo, mismo SQL que Supabase).'

export default function DesgloseEta({ estimacion, compacto = false, titulo }: DesgloseEtaProps) {
  if (!estimacion) return <span className="rc-muted dse-sin">Sin estimación</span>
  const t = titulo?.trim()
  return compacto
    ? <Compacto e={estimacion} titulo={t || 'Llegada estimada'} />
    : <Completo e={estimacion} titulo={t || 'Llegada estimada'} />
}

function Compacto({ e, titulo }: { e: Estimacion; titulo: string }) {
  const nSem = num(e.n_semaforos)
  const minSem = num(e.min_semaforos)
  const nEsc = num(e.n_escuelas_en_horario)
  const minEsc = num(e.min_escuelas)
  const total = num(e.min_total)
  const hora = horaConFecha(e.eta)
  return (
    <span className="dse-compacto" title={`${titulo}: ${hora} (${fmtMin(total)} de trayecto)`}>
      <span className="dse-compacto-eta">
        <Clock size={14} aria-hidden />
        <span aria-hidden="true">ETA</span>
        <span className="sr-only">{titulo}:</span>
        <strong>{hora}</strong>
      </span>
      <Chip
        tono="neutro"
        icono={<TrafficCone aria-hidden />}
        title={`Semáforos: ${plural(nSem, 'cruce', 'cruces')}, ${masMin(minSem)}`}
      >
        Semáforos {nSem} · {masMin(minSem)}
      </Chip>
      <Chip
        tono={nEsc > 0 ? 'alerta' : 'neutro'}
        icono={<School aria-hidden />}
        title={`Zonas escolares en horario: ${nEsc}, ${masMin(minEsc)}`}
      >
        Escuelas<span className="sr-only"> en horario</span> {nEsc} · {masMin(minEsc)}
      </Chip>
    </span>
  )
}

function Completo({ e, titulo }: { e: Estimacion; titulo: string }) {
  const idTitulo = useId()
  const base = Math.max(0, num(e.min_base))
  const minSem = Math.max(0, num(e.min_semaforos))
  const minEsc = Math.max(0, num(e.min_escuelas))
  const total = num(e.min_total) || base + minSem + minEsc
  const nSem = num(e.n_semaforos)
  const nEsc = num(e.n_escuelas)
  const nEscHor = num(e.n_escuelas_en_horario)
  const semaforos = e.semaforos ?? []
  const escuelas = e.escuelas ?? []
  const etaHoy = esHoy(e.eta)
  const salidaMismoDia = diaMX(e.salida) === diaMX(e.eta)
  const etiquetaBarra =
    `Composición del trayecto: recorrido base ${minDec(base)}, semáforos ${minDec(minSem)}, ` +
    `zonas escolares ${minDec(minEsc)}; total ${minDec(total)}.`

  return (
    <section className="dse" aria-labelledby={idTitulo}>
      <div className="dse-cab">
        <div>
          <h3 className="dse-titulo" id={idTitulo}>{titulo}</h3>
          <p className="dse-hora">{fmtHora(e.eta)}</p>
          {!etaHoy && <p className="dse-fecha">{fmtFecha(e.eta)}</p>}
        </div>
        <div className="dse-total">
          <span className="dse-total-valor">{fmtMin(total)}</span>
          <span className="rc-muted">
            de trayecto · salida {etaHoy && salidaMismoDia ? fmtHora(e.salida) : fmtFechaHora(e.salida)}
          </span>
        </div>
      </div>

      <div className="dse-barra" role="img" aria-label={etiquetaBarra}>
        {base > 0 && <span className="dse-seg dse-seg--base" style={{ flex: `${base} 1 0` }} />}
        {minSem > 0 && <span className="dse-seg dse-seg--sem" style={{ flex: `${minSem} 1 0` }} />}
        {minEsc > 0 && <span className="dse-seg dse-seg--esc" style={{ flex: `${minEsc} 1 0` }} />}
      </div>
      <ul className="dse-leyenda" aria-hidden="true">
        <li><i className="dse-muestra dse-seg--base" />Recorrido {minDec(base)}</li>
        <li><i className="dse-muestra dse-seg--sem" />Semáforos {minDec(minSem)}</li>
        <li><i className="dse-muestra dse-seg--esc" />Zonas escolares {minDec(minEsc)}</li>
      </ul>

      <div className="dse-filas">
        <div className="dse-fila">
          <div className="dse-fila-cab">
            <Route size={16} aria-hidden className="dse-ico" />
            <span>
              <strong>Recorrido:</strong> {dec(num(e.distancia_km), 2)} km a {dec(num(e.velocidad_base_kmh))} km/h →{' '}
              <strong>{minDec(base)}</strong>
            </span>
          </div>
          {e.linea_recta && (
            <p className="dse-nota">
              <AlertTriangle size={14} aria-hidden className="dse-nota-ico" />
              <span>Sin geometría de ruta: línea recta × factor de rodeo {dec(num(e.factor_rodeo), 2)}</span>
            </p>
          )}
        </div>

        <FilaDesplegable
          icono={<TrafficCone size={16} aria-hidden className="dse-ico" />}
          resumen={
            <>
              <strong>Semáforos:</strong> {plural(nSem, 'cruce', 'cruces')} → <strong>{masMin(minSem)}</strong>
            </>
          }
          vacio={semaforos.length === 0}
        >
          <ul className="dse-lista">
            {semaforos.map((s) => <ItemSemaforo key={s.id} s={s} />)}
          </ul>
        </FilaDesplegable>

        <FilaDesplegable
          icono={<School size={16} aria-hidden className="dse-ico" />}
          resumen={
            <>
              <strong>Zonas escolares:</strong> {nEsc} en el trayecto, {nEscHor} en horario →{' '}
              <strong>{masMin(minEsc)}</strong>
            </>
          }
          vacio={escuelas.length === 0}
        >
          <ul className="dse-lista">
            {escuelas.map((z) => <ItemEscuela key={z.id} z={z} />)}
          </ul>
        </FilaDesplegable>
      </div>

      <footer className="dse-pie">
        <p>
          {modo === 'supabase'
            ? <Database size={14} aria-hidden className="dse-ico" />
            : <HardDrive size={14} aria-hidden className="dse-ico" />}
          <span>
            Modelo: espera promedio en semáforo = rojo² ÷ (2·ciclo) + frenado; en zona escolar en horario baja a la
            velocidad límite y suma congestión. {TEXTO_GUARDADO}
          </span>
        </p>
        <EtiquetaDemo>Datos viales de ejemplo</EtiquetaDemo>
      </footer>
    </section>
  )
}

function FilaDesplegable({
  icono, resumen, vacio, children,
}: { icono: ReactNode; resumen: ReactNode; vacio: boolean; children: ReactNode }) {
  if (vacio) {
    return (
      <div className="dse-fila">
        <div className="dse-fila-cab">
          {icono}
          <span>{resumen}</span>
        </div>
      </div>
    )
  }
  return (
    <details className="dse-fila dse-det">
      <summary className="dse-fila-cab">
        {icono}
        <span className="dse-det-texto">{resumen}</span>
        <ChevronDown size={16} aria-hidden className="dse-chevron" />
        <span className="sr-only">(ver detalle)</span>
      </summary>
      {children}
    </details>
  )
}

function ItemSemaforo({ s }: { s: SemaforoEnRuta }) {
  return (
    <li className="dse-item">
      <div className="dse-item-nombre">{s.cruce}</div>
      <div className="dse-item-datos rc-muted">
        <span>Ciclo {seg(num(s.ciclo_seg))} / rojo {seg(num(s.rojo_seg))}</span>
        <span>Espera promedio <strong className="dse-fuerte">{seg(num(s.espera_seg))}</strong></span>
        <span>A {metros(num(s.distancia_m))} del trayecto</span>
      </div>
    </li>
  )
}

function ItemEscuela({ z }: { z: EscuelaEnRuta }) {
  const extraMin = num(z.extra_seg) / 60
  return (
    <li className="dse-item">
      <div className="dse-item-cab">
        <span className="dse-item-nombre">
          {z.nombre} <span className="rc-muted">· {etiquetaNivel(z.nivel)}</span>
        </span>
        {z.en_horario ? (
          <Chip tono="alerta" icono={<AlertTriangle aria-hidden />}>En horario</Chip>
        ) : (
          <Chip tono="neutro" icono={<CheckCircle2 aria-hidden />}>Fuera de horario</Chip>
        )}
      </div>
      <div className="dse-item-datos rc-muted">
        <span>Paso aprox. {horaConFecha(z.hora_paso)}</span>
        <span>{metros(num(z.metros_en_zona))} en zona</span>
        <span>
          {z.en_horario ? <>Extra <strong className="dse-fuerte">{masMin(extraMin)}</strong></> : 'Sin retraso'}
        </span>
      </div>
    </li>
  )
}
