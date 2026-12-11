// CONTRATO: patio 3D con todas las unidades de la flota lado a lado, cada una con su modelo y nivel de carga.
import type { ModeloVehiculo, UnidadPatio } from '../../lib/api'

export interface PatioFlota3DProps {
  unidades: UnidadPatio[]
  modelos: ModeloVehiculo[]
  seleccion?: string | null
  onSeleccionar?: (codigo: string) => void
  alto?: number | string
}

export default function PatioFlota3D(props: PatioFlota3DProps) {
  return <div style={{ height: props.alto ?? 380 }}>Patio 3D · {props.unidades.length} unidades</div>
}
