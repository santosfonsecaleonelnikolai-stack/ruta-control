// Utilidades de la pantalla de traspasos (solo cálculo, sin UI).
import type { EstadoTraspaso, Sucursal, Traspaso } from '../../lib/api'
import { fmtFechaHora, fmtHora, hoyMX, TZ } from '../../lib/format'

const fDiaMX = new Intl.DateTimeFormat('en-CA', { timeZone: TZ })

/** Hora sola si la fecha es hoy (CDMX); fecha y hora si es otro día. */
export function fmtCuando(iso?: string | null) {
  if (!iso) return '—'
  return fDiaMX.format(new Date(iso)) === hoyMX() ? fmtHora(iso) : fmtFechaHora(iso)
}

/** «1 semáforo» / «3 semáforos». */
export const plural = (n: number, uno: string, varios: string) => `${n.toLocaleString('es-MX')} ${n === 1 ? uno : varios}`

export const etiquetaTipoSucursal = (tipo: Sucursal['tipo']) => (tipo === 'cedis' ? 'Centro de distribución' : 'Sucursal')

/** Tamaño aproximado de un nodo en el lienzo (px de lienzo). */
export const NODO_ANCHO = 240
export const NODO_ALTO = 96

/** Busca una posición libre en el lienzo para una sucursal nueva (sin encimarse con las existentes). */
export function posicionLibre(sucursales: Sucursal[]): { x: number; y: number } {
  const ocupado = (x: number, y: number) =>
    sucursales.some((s) => Math.abs(s.nodo_x - x) < NODO_ANCHO + 30 && Math.abs(s.nodo_y - y) < NODO_ALTO + 30)
  const columnas = [420, 840, 0, 1260]
  for (const x of columnas) {
    for (let y = -200; y <= 920; y += 120) {
      if (!ocupado(x, y)) return { x, y }
    }
  }
  const maxX = sucursales.reduce((m, s) => Math.max(m, s.nodo_x), 0)
  return { x: maxX + NODO_ANCHO + 120, y: 0 }
}

/** Valle de México aproximado: valida coordenadas de demo. */
export const LIMITES_VALLE = { latMin: 19.0, latMax: 19.9, lngMin: -99.5, lngMax: -98.8 }
export function dentroDelValle(lat: number, lng: number) {
  return (
    lat >= LIMITES_VALLE.latMin && lat <= LIMITES_VALLE.latMax && lng >= LIMITES_VALLE.lngMin && lng <= LIMITES_VALLE.lngMax
  )
}

/** Estado más relevante de los traspasos que llegan a una sucursal (para la insignia del nodo). */
export function estadoEntrante(sucursalId: string, traspasos: Traspaso[]): EstadoTraspaso | null {
  const entrantes = traspasos.filter((t) => t.destino_id === sucursalId)
  if (entrantes.some((t) => t.estado === 'en_transito')) return 'en_transito'
  if (entrantes.some((t) => t.estado === 'programado')) return 'programado'
  return null
}

/** Lee un token de color --rc-* ya resuelto (para APIs que no aceptan var(), como los marcadores SVG de React Flow). */
export function leerToken(nombre: string, respaldo: string) {
  if (typeof window === 'undefined') return respaldo
  return getComputedStyle(document.documentElement).getPropertyValue(nombre).trim() || respaldo
}

/** Texto de la etiqueta de la arista: «TR-024 · 24 cajas». */
export const etiquetaArista = (t: Traspaso) => `${t.folio} · ${t.cantidad.toLocaleString('es-MX')} ${t.presentacion || 'piezas'}`

/** Fecha/hora actual redondeada a los siguientes 5 minutos (ISO). */
export function ahoraRedondeado(minutosExtra = 0) {
  const ms = 5 * 60 * 1000
  return new Date(Math.ceil((Date.now() + minutosExtra * 60000) / ms) * ms).toISOString()
}
