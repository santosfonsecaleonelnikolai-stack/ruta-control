// Lista compacta de folios con filtro por estado.
import { useState } from 'react'
import type { EstadoTraspaso, Traspaso } from '../../lib/api'
import { EstadoChip, Vacio } from '../ui'
import { fmtCuando } from './utilTraspasos'

type Filtro = 'todos' | EstadoTraspaso
const FILTROS: { id: Filtro; texto: string }[] = [
  { id: 'todos', texto: 'Todos' },
  { id: 'en_transito', texto: 'En tránsito' },
  { id: 'programado', texto: 'Programados' },
  { id: 'entregado', texto: 'Entregados' },
]

export interface ListaFoliosProps {
  traspasos: Traspaso[]
  seleccionId: string | null
  onSeleccionar: (id: string) => void
}

export default function ListaFolios({ traspasos, seleccionId, onSeleccionar }: ListaFoliosProps) {
  const [filtro, setFiltro] = useState<Filtro>('todos')
  const filas = filtro === 'todos' ? traspasos : traspasos.filter((t) => t.estado === filtro)
  const cuenta = (f: Filtro) => (f === 'todos' ? traspasos.length : traspasos.filter((t) => t.estado === f).length)

  return (
    <div className="rc-pila">
      <div className="trp-filtros" role="group" aria-label="Filtrar folios por estado">
        {FILTROS.map((f) => (
          <button
            key={f.id}
            type="button"
            className={`trp-filtro ${filtro === f.id ? 'trp-filtro--activo' : ''}`}
            aria-pressed={filtro === f.id}
            onClick={() => setFiltro(f.id)}
          >
            {f.texto} <span className="trp-filtro-num">{cuenta(f.id)}</span>
          </button>
        ))}
      </div>
      {filas.length === 0 ? (
        <Vacio titulo="Sin folios en este estado" />
      ) : (
        <div className="rc-tabla-envoltura">
          <table className="rc-tabla trp-tabla">
            <caption className="sr-only">Folios de traspaso; elige uno para ver su detalle</caption>
            <thead>
              <tr>
                <th scope="col">Folio</th>
                <th scope="col">Estado</th>
                <th scope="col">Origen → destino</th>
                <th scope="col" className="trp-col-opc">Unidad</th>
                <th scope="col">Llegada</th>
                <th scope="col" className="trp-col-opc">Compromiso</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((t) => {
                const sel = t.id === seleccionId
                return (
                  <tr key={t.id} className={sel ? 'trp-fila--sel' : ''} aria-current={sel ? 'true' : undefined}>
                    <td>
                      <button
                        type="button"
                        className="trp-folio-btn rc-folio"
                        aria-pressed={sel}
                        aria-label={`Ver ${t.folio}`}
                        onClick={() => onSeleccionar(t.id)}
                      >
                        {t.folio}
                      </button>
                    </td>
                    <td>
                      <EstadoChip estado={t.estado} />
                    </td>
                    <td className="trp-celda-ruta">
                      {t.origen} → {t.destino}
                      <span className="rc-muted">
                        {' '}
                        · {t.cantidad.toLocaleString('es-MX')} {t.presentacion}
                      </span>
                    </td>
                    <td className="trp-col-opc">{t.unidad ?? <span className="rc-muted">—</span>}</td>
                    <td className="rc-num">
                      {t.estado === 'entregado' ? (
                        <span title="Hora real de entrega (servidor)">{fmtCuando(t.hora_entrega)} (real)</span>
                      ) : (
                        <span title="Llegada estimada con semáforos y zonas escolares">
                          {fmtCuando(t.eta_estimada ?? t.estimacion?.eta)} (est.)
                        </span>
                      )}
                    </td>
                    <td className="rc-num trp-col-opc">{t.compromiso ? fmtCuando(t.compromiso) : <span className="rc-muted">—</span>}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
