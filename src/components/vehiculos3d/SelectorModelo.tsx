// CONTRATO: galería del catálogo de modelos ya modelados para elegir el de una unidad.
import type { ModeloVehiculo } from '../../lib/api'

export interface SelectorModeloProps {
  modelos: ModeloVehiculo[]
  actualId: string | null
  /** carga actual a bordo: para advertir si un modelo no la aguanta */
  cargaKg: number
  volumenM3: number
  onElegir: (modeloId: string) => void | Promise<void>
  ocupado?: boolean
}

export default function SelectorModelo(props: SelectorModeloProps) {
  return (
    <ul>
      {props.modelos.map((m) => (
        <li key={m.id}>
          <button type="button" disabled={props.ocupado} onClick={() => void props.onElegir(m.id)}>
            {m.nombre}{m.id === props.actualId ? ' (actual)' : ''}
          </button>
        </li>
      ))}
    </ul>
  )
}
