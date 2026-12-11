// CONTRATO: escena 3D interactiva de la carga dentro del vehículo (React Three Fiber). Se carga con React.lazy.
import type { ModeloVehiculo } from '../../lib/api'
import type { PruebaCaja, ResultadoEmpaque } from '../../lib/empaque'

export interface EscenaCarga3DProps {
  modelo: ModeloVehiculo
  codigo: string
  empaque: ResultadoEmpaque
  /** caja de prueba «¿cabe una más?»: verde si cabe, roja si no */
  prueba?: PruebaCaja | null
  /** color de las cajas: por producto o mapa de calor por peso */
  colorPor?: 'producto' | 'peso'
  alto?: number | string
}

export default function EscenaCarga3D(props: EscenaCarga3DProps) {
  return <div style={{ height: props.alto ?? 460 }}>{props.codigo} · {props.modelo.nombre} · {props.empaque.colocadas.length} cajas</div>
}
