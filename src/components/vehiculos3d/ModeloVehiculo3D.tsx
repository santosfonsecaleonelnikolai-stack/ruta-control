// CONTRATO: vehículo 3D paramétrico (React Three Fiber) a partir de un ModeloVehiculo del catálogo.
// Convención en METROS: el interior de la caja de carga va de x=0 (pared frontal, junto a la cabina) a x=largo_m (puertas),
// de y=0 (piso de carga) a y=alto_m, y de z=-ancho_m/2 a z=+ancho_m/2. La cabina queda en x<0 y el suelo en y=-alturaPiso(modelo).
import type {} from '@react-three/fiber' // tipos JSX de three (mesh, group…)
import type { ModeloVehiculo } from '../../lib/api'

export interface ModeloVehiculo3DProps {
  modelo: ModeloVehiculo
  codigo: string
  /** paredes de la caja translúcidas para ver la carga */
  transparente?: boolean
  /** puertas traseras abiertas */
  puertasAbiertas?: boolean
  seleccionado?: boolean
  onClick?: () => void
}

/** Altura del piso de carga sobre el suelo (m). */
export function alturaPiso(m: ModeloVehiculo): number {
  return m.carroceria === 'van' ? 0.55 : m.tipo === 'camion' ? 1.05 : 0.8
}

export default function ModeloVehiculo3D(props: ModeloVehiculo3DProps) {
  const m = props.modelo
  return (
    <mesh position={[m.largo_m / 2, m.alto_m / 2, 0]} onClick={props.onClick}>
      <boxGeometry args={[m.largo_m, m.alto_m, m.ancho_m]} />
      <meshStandardMaterial color="#ffffff" transparent opacity={props.transparente ? 0.2 : 1} />
    </mesh>
  )
}
