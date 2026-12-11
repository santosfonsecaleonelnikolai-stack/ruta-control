// CONTRATO: silueta lateral en SVG de un modelo (para galerías, sin WebGL), proporcional a sus dimensiones.
import type { ModeloVehiculo } from '../../lib/api'

export interface SiluetaVehiculoProps { modelo: ModeloVehiculo; ancho?: number; alto?: number; destacado?: boolean }

export default function SiluetaVehiculo(props: SiluetaVehiculoProps) {
  const w = props.ancho ?? 200
  const h = props.alto ?? 80
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={props.modelo.nombre}>
      <rect x={4} y={8} width={w - 8} height={h - 24} rx={6} fill="#fff" stroke={props.destacado ? '#c41230' : '#737373'} />
    </svg>
  )
}
