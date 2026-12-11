// Panel de detalle del traspaso seleccionado.
import { useId, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ArrowRight, Boxes, CalendarClock, ChartColumn, CheckCircle2, Clock, Package, School, Send, Smartphone, Truck,
  User, Weight,
} from 'lucide-react'
import { api, type Traspaso } from '../../lib/api'
import { fmtFechaHora, fmtKg, fmtMin, fmtNum } from '../../lib/format'
import { useSesion } from '../../lib/session'
import DesgloseEta from '../DesgloseEta'
import { Boton, ErrorCaja, EstadoChip, Modal, PuntualidadChip } from '../ui'
import { fmtCuando, plural } from './utilTraspasos'

export interface DetalleTraspasoProps {
  traspaso: Traspaso
  /** se llama tras una escritura (para volver a consultar) */
  onActualizado: () => void | Promise<void>
}

export default function DetalleTraspaso({ traspaso: t, onActualizado }: DetalleTraspasoProps) {
  const navigate = useNavigate()
  const { cambiarRol } = useSesion()
  const [confirmando, setConfirmando] = useState(false)
  const [despachando, setDespachando] = useState(false)
  const [abriendoChofer, setAbriendoChofer] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const idEntrega = useId()
  const est = t.estimacion ?? null
  const etaIso = est?.eta ?? t.eta_estimada
  const entregado = t.estado === 'entregado'

  const sinAsignar = !t.unidad_id || !t.chofer_id

  async function despachar() {
    setDespachando(true)
    setError(null)
    try {
      await api.despacharTraspaso(t.id)
      setConfirmando(false)
      await onActualizado()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setConfirmando(false)
    } finally {
      setDespachando(false)
    }
  }

  async function abrirChofer() {
    if (!t.chofer_id) return
    setAbriendoChofer(true)
    setError(null)
    try {
      await cambiarRol('chofer', t.chofer_id)
      // Abre directo este folio en la vista del chofer (si ya se entregó, la lista lo muestra igual).
      navigate(`/chofer?folio=${encodeURIComponent(t.folio)}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setAbriendoChofer(false)
    }
  }

  return (
    <div className="trp-detalle">
      <div className="trp-detalle-cab">
        <div>
          <span className="trp-detalle-sub">Folio</span>
          <div className="trp-detalle-folio rc-folio">{t.folio}</div>
        </div>
        <div className="trp-detalle-chips">
          <EstadoChip estado={t.estado} />
        </div>
      </div>

      {/* Resumen: lo primero que se lee es cuándo llega y si cumple el compromiso. */}
      <div className="trp-resumen" role="group" aria-label={entregado ? 'Resumen de la entrega' : 'Resumen de la llegada estimada'}>
        <div className="trp-resumen-eta">
          <small>{entregado ? 'Llegó (hora real)' : 'Llega aprox.'}</small>
          <strong className="rc-num">{fmtCuando(entregado ? t.hora_entrega : etaIso)}</strong>
        </div>
        <div className="trp-resumen-datos">
          <span>
            <Clock size={14} aria-hidden /> Compromiso{' '}
            <strong>{t.compromiso ? fmtCuando(t.compromiso) : 'sin compromiso'}</strong>
          </span>
          {est && (
            <span>
              <i className="trp-ley-semaforo" aria-hidden /> {plural(est.n_semaforos, 'semáforo', 'semáforos')}
              {' · '}
              <School size={14} aria-hidden /> {plural(est.n_escuelas_en_horario, 'zona escolar', 'zonas escolares')} en horario
              {' · '}
              {fmtMin(est.min_total)} de trayecto
            </span>
          )}
          {!entregado && t.compromiso && (
            <span className="trp-resumen-chip">
              <PuntualidadChip puntualidad={t.puntualidad} />
            </span>
          )}
        </div>
      </div>

      <div className="trp-ruta" role="group" aria-label={`De ${t.origen} a ${t.destino}`}>
        <span className="trp-ruta-punto">
          <small>Origen</small>
          <strong>{t.origen}</strong>
        </span>
        <ArrowRight size={18} aria-hidden className="trp-ruta-flecha" />
        <span className="trp-ruta-punto">
          <small>Destino</small>
          <strong>{t.destino}</strong>
          {t.destino_direccion && <span className="rc-muted">{t.destino_direccion}</span>}
        </span>
      </div>

      <dl className="trp-datos">
        <div>
          <dt><Package size={14} aria-hidden /> Mercancía</dt>
          <dd>{t.mercancia}</dd>
        </div>
        <div>
          <dt><Package size={14} aria-hidden /> Cantidad</dt>
          <dd>{fmtNum(t.cantidad)} {t.presentacion}</dd>
        </div>
        <div>
          <dt><Weight size={14} aria-hidden /> Peso</dt>
          <dd>{fmtKg(t.peso_kg)}</dd>
        </div>
        <div>
          <dt><Truck size={14} aria-hidden /> Unidad</dt>
          <dd>
            {t.unidad ? (
              <Link to={`/flota/${encodeURIComponent(t.unidad)}`} aria-label={`Ver unidad ${t.unidad}`}>
                {t.unidad_tipo === 'camioneta' ? 'Camioneta' : 'Camión'} {t.unidad}
              </Link>
            ) : (
              <span className="rc-muted">Sin asignar</span>
            )}
          </dd>
        </div>
        <div>
          <dt><User size={14} aria-hidden /> Chofer</dt>
          <dd>{t.chofer ?? <span className="rc-muted">Sin asignar</span>}</dd>
        </div>
        <div>
          <dt><CalendarClock size={14} aria-hidden /> Programado</dt>
          <dd>{fmtFechaHora(t.programado_para)}</dd>
        </div>
        <div>
          <dt><Clock size={14} aria-hidden /> Compromiso</dt>
          <dd>{t.compromiso ? fmtFechaHora(t.compromiso) : <span className="rc-muted">Sin compromiso</span>}</dd>
        </div>
        <div>
          <dt><Send size={14} aria-hidden /> Salida</dt>
          <dd>{t.salida_en ? fmtFechaHora(t.salida_en) : <span className="rc-muted">Aún no sale</span>}</dd>
        </div>
      </dl>

      <div className="trp-eta">
        <DesgloseEta estimacion={t.estimacion} titulo={entregado ? 'Llegada estimada (al salir)' : 'Llegada estimada'} />
      </div>

      {t.entrega_id && (
        <section className="trp-entrega" aria-labelledby={idEntrega}>
          <div className="trp-entrega-cab">
            <CheckCircle2 size={18} aria-hidden />
            <h3 id={idEntrega}>Entrega confirmada por el chofer</h3>
            <PuntualidadChip puntualidad={t.puntualidad} />
          </div>
          <dl className="trp-datos trp-datos--entrega">
            <div>
              <dt>Hora real (servidor)</dt>
              <dd>{fmtFechaHora(t.hora_entrega)}</dd>
            </div>
            {t.desfase_min != null && (
              <div>
                <dt>Contra compromiso</dt>
                <dd>
                  {t.desfase_min > 0
                    ? `${Math.round(t.desfase_min)} min tarde`
                    : t.desfase_min < 0
                      ? `${Math.abs(Math.round(t.desfase_min))} min antes`
                      : 'Justo a tiempo'}
                </dd>
              </div>
            )}
            <div className="trp-datos-ancho">
              <dt>Nota</dt>
              <dd>{t.nota_entrega || <span className="rc-muted">Sin nota</span>}</dd>
            </div>
          </dl>
          <p className="trp-entrega-pie">
            <ChartColumn size={14} aria-hidden /> El mismo registro alimenta el <Link to="/reportes">reporte</Link>.
          </p>
        </section>
      )}

      {error && <ErrorCaja mensaje={error} />}

      <div className="trp-detalle-acciones">
        {t.estado === 'programado' && (
          <Boton
            icono={<Send size={16} />}
            onClick={() => setConfirmando(true)}
            disabled={sinAsignar}
            title={sinAsignar ? 'Asigna unidad y chofer antes de marcar la salida' : undefined}
          >
            Marcar salida
          </Boton>
        )}
        <Boton
          variante="secundario"
          icono={<Truck size={16} />}
          disabled={!t.unidad}
          onClick={() => t.unidad && navigate(`/flota/${encodeURIComponent(t.unidad)}`)}
        >
          Ver unidad
        </Boton>
        <Boton
          variante="secundario"
          icono={<Boxes size={16} />}
          disabled={!t.unidad}
          onClick={() => t.unidad && navigate(`/carga/${encodeURIComponent(t.unidad)}`)}
        >
          Ver carga
        </Boton>
        <Boton
          variante="secundario"
          icono={<Smartphone size={16} />}
          disabled={!t.chofer_id}
          cargando={abriendoChofer}
          onClick={abrirChofer}
        >
          Abrir vista del chofer
        </Boton>
      </div>
      {t.estado === 'programado' && sinAsignar && (
        <p className="rc-muted trp-nota">Para marcar la salida, el folio necesita unidad y chofer asignados.</p>
      )}
      {t.chofer && (
        <p className="rc-muted trp-nota">
          La vista del chofer entra a la demo como {t.chofer}; ahí se confirma la entrega.
        </p>
      )}

      <Modal
        abierto={confirmando}
        titulo={`¿Marcar salida de ${t.folio}?`}
        onCerrar={() => !despachando && setConfirmando(false)}
        pie={
          <>
            <Boton variante="secundario" onClick={() => setConfirmando(false)} disabled={despachando}>
              Cancelar
            </Boton>
            <Boton icono={<Send size={16} />} cargando={despachando} onClick={despachar}>
              Sí, marcar salida
            </Boton>
          </>
        }
      >
        <div className="rc-pila">
          <p style={{ margin: 0 }}>
            El folio pasa a <strong>En tránsito</strong> con la hora del servidor como salida. La unidad{' '}
            <strong>{t.unidad}</strong> queda en ruta y la llegada estimada se recalcula con semáforos y zonas escolares.
          </p>
          <p className="rc-muted" style={{ margin: 0 }}>
            {t.origen} → {t.destino} · {fmtNum(t.cantidad)} {t.presentacion} · {t.chofer}
          </p>
        </div>
      </Modal>
    </div>
  )
}
