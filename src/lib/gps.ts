// GPS (Wialon por token). El token es secreto: se envía una sola vez a la RPC guardar_token_gps
// y nunca vuelve al navegador; aquí solo se conoce `token_final` (últimos 4 caracteres).
import { backend, modo } from './backend'
import type { TipoUnidad } from './api'

export type FuenteGps = 'wialon' | 'demo'
export interface PosicionGps {
  unidad_id: string
  unidad: string
  unidad_tipo: TipoUnidad
  lat: number
  lng: number
  velocidad_kmh: number
  rumbo: number | null
  registrado_en: string
  fuente: FuenteGps
  externo_nombre: string | null
}
export interface EstadoGps {
  conectado: boolean
  proveedor: 'wialon'
  host: string | null
  token_final: string | null
  actualizado_en: string | null
  ultimo_sync: string | null
  ultimo_error: string | null
  posiciones: PosicionGps[]
}
export interface ResultadoSync {
  ok: boolean
  unidades_wialon?: number
  guardadas?: number
  sin_empate?: string[]
  error?: string
}

export const HOST_WIALON = 'https://hst-api.wialon.com'
/** La sincronización real corre en una Edge Function: solo existe con Supabase. */
export const syncDisponible = modo === 'supabase'

const rpc = async <T,>(fn: string, args?: Record<string, unknown>) => (await backend()).rpc<T>(fn, args)

export const gps = {
  estado: () => rpc<EstadoGps>('estado_gps'),
  guardarToken: (token: string, host?: string) =>
    rpc<EstadoGps>('guardar_token_gps', { p_token: token, p_host: host?.trim() || undefined }),
  quitar: () => rpc<EstadoGps>('quitar_token_gps'),
  simular: () => rpc<EstadoGps>('simular_gps'),
  ultimasPosiciones: () => rpc<PosicionGps[]>('ultimas_posiciones'),
  async sincronizar(): Promise<ResultadoSync> {
    if (!syncDisponible) throw new Error('La sincronización real con Wialon requiere conectar Supabase. Usa «Simular posiciones».')
    const r = await (await backend()).invocar<ResultadoSync>('wialon-sync')
    if (!r?.ok) throw new Error(r?.error ?? 'No se pudo sincronizar con Wialon.')
    return r
  },
}
