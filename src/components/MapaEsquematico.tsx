// CONTRATO del mapa esquemático (SVG dibujado con coordenadas de ejemplo, rotulado como demo).
// La implementación final la escribe el agente del mapa; las props NO deben cambiar.
import type { ReactNode } from 'react'
import type { Punto } from '../lib/api'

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
  etiqueta?: string
  /** dibuja flecha de dirección al final */
  flecha?: boolean
}

export interface CapaSemaforo { id: string; lat: number; lng: number; cruce: string; activo?: boolean; destacado?: boolean }
export interface CapaEscuela { id: string; lat: number; lng: number; nombre: string; radio_m: number; activo?: boolean; destacado?: boolean }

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
}

export default function MapaEsquematico({ alto = 420, ariaLabel = 'Mapa esquemático (demo)', className = '' }: MapaEsquematicoProps) {
  return (
    <div className={className} role="img" aria-label={ariaLabel}
      style={{ height: alto, display: 'grid', placeItems: 'center', background: '#f5f5f5', borderRadius: 12, color: '#737373' }}>
      Mapa esquemático · demo
    </div>
  )
}
