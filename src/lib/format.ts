// Formatos en hora de Ciudad de México (UTC-6 todo el año desde 2022). Las fechas se guardan como timestamptz.
import type { EstadoTraspaso, EstadoUnidad, Puntualidad } from './api'

export const TZ = 'America/Mexico_City'

const fHora = new Intl.DateTimeFormat('es-MX', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false })
const fFecha = new Intl.DateTimeFormat('es-MX', { timeZone: TZ, day: '2-digit', month: 'short' })
const fFechaHora = new Intl.DateTimeFormat('es-MX', {
  timeZone: TZ, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
})
const fIso = new Intl.DateTimeFormat('en-CA', { timeZone: TZ })

export const fmtHora = (iso?: string | null) => (iso ? fHora.format(new Date(iso)) : '—')
export const fmtFecha = (iso?: string | null) => (iso ? fFecha.format(new Date(iso)) : '—')
export const fmtFechaHora = (iso?: string | null) => (iso ? fFechaHora.format(new Date(iso)) : '—')
export const fmtMin = (m?: number | null) => (m == null ? '—' : `${Math.round(Number(m))} min`)
export const fmtPct = (v?: number | null) =>
  v == null ? '—' : `${Number(v).toLocaleString('es-MX', { maximumFractionDigits: 1 })}%`
export const fmtKg = (v?: number | null) => (v == null ? '—' : `${Number(v).toLocaleString('es-MX')} kg`)
export const fmtNum = (v?: number | null) => (v == null ? '—' : Number(v).toLocaleString('es-MX'))

/** YYYY-MM-DD de hoy en Ciudad de México. */
export const hoyMX = () => fIso.format(new Date())
/** YYYY-MM-DD de hace n días en Ciudad de México. */
export const haceDiasMX = (n: number) => fIso.format(new Date(Date.now() - n * 864e5))

/** ISO → valor para <input type="datetime-local"> en hora de CDMX. */
export function aInputLocal(iso?: string | null) {
  if (!iso) return ''
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date(iso))
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '00'
  const h = g('hour') === '24' ? '00' : g('hour')
  return `${g('year')}-${g('month')}-${g('day')}T${h}:${g('minute')}`
}
/** Valor de <input type="datetime-local"> (hora CDMX) → ISO UTC. */
export const deInputLocal = (v: string) => (v ? new Date(`${v}:00-06:00`).toISOString() : null)

export const etiquetaEstado: Record<EstadoTraspaso, string> = {
  programado: 'Programado',
  en_transito: 'En tránsito',
  entregado: 'Entregado',
}
export const etiquetaPuntualidad: Record<Puntualidad, string> = {
  a_tiempo: 'A tiempo',
  demorada: 'Demorada',
  vencida: 'Pendiente vencida',
  en_plazo: 'En plazo',
  sin_compromiso: 'Sin compromiso',
}
export const etiquetaUnidad: Record<EstadoUnidad, string> = {
  disponible: 'Disponible',
  en_ruta: 'En ruta',
  programada: 'Programada',
  mantenimiento: 'Mantenimiento',
}
