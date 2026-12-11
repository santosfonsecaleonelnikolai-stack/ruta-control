// Vista móvil del chofer: sus entregas asignadas (RLS) y confirmación explícita de entrega.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft, ChartColumn, ChevronRight, CircleCheck, Clock, Info, MapPin, Package, RefreshCw, RotateCcw, Smartphone,
  Truck, UserRound, Users, Warehouse,
} from 'lucide-react'
import { api, type ChoferSesion, type Estimacion, type ResultadoEntrega, type Traspaso } from '../lib/api'
import { fmtFecha, fmtHora, fmtKg, hoyMX } from '../lib/format'
import { useCarga } from '../lib/useCarga'
import { useSesion } from '../lib/session'
import { RequiereDemo } from '../components/Guardas'
import {
  Boton, Cargando, EstadoChip, ErrorCaja, EtiquetaDemo, Modal, PuntualidadChip, Vacio,
} from '../components/ui'
import DesgloseEta from '../components/DesgloseEta'
import './Chofer.css'

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))
/** Quita el punto final de un mensaje del servidor para insertarlo dentro de otra frase. */
const sinPunto = (s: string) => s.replace(/[.\s]+$/, '')
const primerNombre = (n?: string | null) => (n ?? '').trim().split(/\s+/)[0] || 'chofer'
const ordenEstado = { en_transito: 0, programado: 1, entregado: 2 } as const
const fechaIso = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date(iso))
const msDe = (iso?: string | null) => {
  const n = iso ? Date.parse(iso) : NaN
  return Number.isFinite(n) ? n : Number.POSITIVE_INFINITY
}

/** Hora en CDMX; si no es de hoy, antepone la fecha. */
function horaConFecha(iso?: string | null) {
  if (!iso) return '—'
  return fechaIso(iso) === hoyMX() ? fmtHora(iso) : `${fmtFecha(iso)} · ${fmtHora(iso)}`
}

const bultos = (t: Traspaso) => `${t.cantidad.toLocaleString('es-MX')} ${t.presentacion}`

export default function Chofer() {
  return (
    <RequiereDemo>
      <ChoferMarco />
    </RequiereDemo>
  )
}

function ChoferMarco() {
  const { sesion, cambiarRol } = useSesion()
  const navigate = useNavigate()
  const [saliendo, setSaliendo] = useState(false)
  const esChofer = sesion?.rol === 'chofer' && !!sesion.chofer

  // Cambia a operador y abre el reporte sin pasar por «¿Quién maneja?» durante la transición.
  const irAlReporte = useCallback(async () => {
    setSaliendo(true)
    try {
      await cambiarRol('operador')
      navigate('/reportes')
    } catch (e) {
      setSaliendo(false)
      throw e
    }
  }, [cambiarRol, navigate])

  return (
    <div className="chf-raiz">
      <div className="chf-intro">
        <EtiquetaDemo>Vista móvil</EtiquetaDemo>
        <span className="rc-muted">Así ve el chofer sus entregas en el teléfono.</span>
      </div>
      <div className="chf-telefono">
        <div className="chf-bocina" aria-hidden />
        {esChofer ? (
          <PanelChofer key={sesion!.chofer!.id} irAlReporte={irAlReporte} />
        ) : saliendo ? (
          <div className="chf-pantalla chf-cuerpo">
            <Cargando texto="Abriendo el reporte…" />
          </div>
        ) : (
          <QuienManeja />
        )}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Selección de chofer (en la demo; en producción sería su propia cuenta) */
/* ------------------------------------------------------------------ */

function BotonChofer({
  c, eligiendo, onElegir,
}: {
  c: ChoferSesion
  eligiendo: string | null
  onElegir: (id: string) => void
}) {
  const esEste = eligiendo === c.id
  return (
    <button
      type="button"
      className="chf-chofer-btn"
      onClick={() => onElegir(c.id)}
      // aria-disabled (no disabled) para que el botón tocado conserve el foco; el aviso va en un role=status aparte.
      aria-disabled={!!eligiendo || undefined}
      aria-busy={esEste || undefined}
    >
      <span className="chf-avatar" aria-hidden>
        <UserRound size={22} />
      </span>
      <span className="chf-chofer-txt">
        <strong>{c.nombre}</strong>
        <span className="rc-muted">
          {c.unidad ? (
            <>
              <Truck size={14} aria-hidden /> Unidad {c.unidad}
            </>
          ) : (
            'Sin unidad asignada'
          )}
        </span>
      </span>
      {esEste ? (
        <span className="chf-mini-spinner rc-girar" aria-hidden />
      ) : (
        <ChevronRight size={20} aria-hidden />
      )}
    </button>
  )
}

function QuienManeja() {
  const { sesion, cambiarRol } = useSesion()
  const [eligiendo, setEligiendo] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const choferes = sesion?.choferes ?? []

  const elegir = async (id: string) => {
    if (eligiendo) return
    setEligiendo(id)
    setError(null)
    try {
      await cambiarRol('chofer', id)
    } catch (e) {
      setError(msg(e))
      setEligiendo(null)
    }
  }

  const activo = choferes.find((c) => c.id === eligiendo)

  return (
    <div className="chf-pantalla">
      <header className="chf-appbar">
        <Smartphone size={22} aria-hidden />
        <div>
          <h1 className="chf-appbar-titulo">¿Quién maneja?</h1>
          <p className="chf-appbar-sub">Ruta Control · Chofer</p>
        </div>
      </header>
      <div className="chf-cuerpo">
        <div className="rc-aviso">
          <Info size={18} aria-hidden style={{ flex: 'none', marginTop: 1 }} />
          <span>
            En la demo eliges qué chofer eres. En producción cada chofer entra con su propia cuenta y solo ve sus
            asignaciones.
          </span>
        </div>
        {error && <ErrorCaja mensaje={error} />}
        <span className="chf-sr" role="status">
          {activo ? `Entrando como ${activo.nombre}…` : ''}
        </span>
        {choferes.length === 0 ? (
          <Vacio icono={<Users aria-hidden />} titulo="No hay choferes en tu espacio demo" />
        ) : (
          <ul className="chf-lista-choferes" aria-label="Choferes del espacio demo">
            {choferes.map((c) => (
              <li key={c.id}>
                <BotonChofer c={c} eligiendo={eligiendo} onElegir={(id) => void elegir(id)} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Panel del chofer                                                    */
/* ------------------------------------------------------------------ */

function PanelChofer({ irAlReporte }: { irAlReporte: () => Promise<void> }) {
  const { sesion } = useSesion()
  const choferId = sesion?.chofer?.id ?? ''
  // alFoco: si el operador marcó la salida en otra pestaña, al volver se ve «En tránsito» sin recargar a mano.
  const { data, error, cargando, recargar } = useCarga(() => api.misEntregas(), [choferId], { alFoco: true })
  const [seleccion, setSeleccion] = useState<string | null>(null)
  const [resultados, setResultados] = useState<Record<string, ResultadoEntrega>>({})
  const [estims, setEstims] = useState<{ clave: string; mapa: Record<string, Estimacion> }>({ clave: '', mapa: {} })
  const [params, setParams] = useSearchParams()
  const folioParam = params.get('folio')
  const volverA = useRef<string | null>(null)

  // mis_entregas ya trae el desglose; si una base sin actualizar no lo trae, se completa con el detalle de la unidad (mismas reglas RLS).
  // Clave estable: solo se vuelve a consultar si cambian las entregas pendientes o su llegada estimada.
  const faltantes = useMemo(
    () => (data?.entregas ?? []).filter((e) => !e.estimacion && e.estado !== 'entregado' && e.unidad),
    [data],
  )
  const claveEstim = faltantes.map((e) => `${e.id}:${e.unidad}:${e.eta_estimada ?? ''}`).sort().join('|')

  useEffect(() => {
    if (!claveEstim) return
    const codigos = [...new Set(claveEstim.split('|').map((p) => p.split(':')[1]))]
    let vivo = true
    void Promise.allSettled(codigos.map((c) => api.detalleUnidad(c))).then((rs) => {
      if (!vivo) return
      const m: Record<string, Estimacion> = {}
      for (const r of rs) {
        if (r.status !== 'fulfilled') continue
        for (const t of r.value.traspasos) if (t.estimacion) m[t.id] = t.estimacion
      }
      setEstims({ clave: claveEstim, mapa: m }) // reemplaza: nada de estimaciones viejas si una llamada falla
    })
    return () => {
      vivo = false
    }
  }, [claveEstim])
  const estimPendiente = !!claveEstim && estims.clave !== claveEstim

  const entregas = useMemo(() => {
    const l = [...(data?.entregas ?? [])]
    l.sort(
      (a, b) =>
        ordenEstado[a.estado] - ordenEstado[b.estado] ||
        msDe(a.compromiso) - msDe(b.compromiso) ||
        a.folio.localeCompare(b.folio),
    )
    return l
  }, [data])

  // /chofer?folio=TR-024 abre directo esa entrega (recorrido operador → unidad → chofer).
  useEffect(() => {
    if (!folioParam || !data) return
    const t = data.entregas.find((e) => e.folio.toUpperCase() === folioParam.toUpperCase())
    if (t) setSeleccion(t.id)
    setParams(
      (p) => {
        const n = new URLSearchParams(p)
        n.delete('folio')
        return n
      },
      { replace: true },
    )
  }, [folioParam, data, setParams])

  const nombre = data?.chofer.nombre ?? sesion?.chofer?.nombre ?? ''
  const unidad =
    entregas.find((e) => e.estado === 'en_transito')?.unidad ??
    entregas.find((e) => e.estado !== 'entregado')?.unidad ??
    sesion?.choferes?.find((c) => c.id === choferId)?.unidad ??
    null
  const estimDe = (t: Traspaso) => t.estimacion ?? estims.mapa[t.id] ?? null
  const actual = seleccion ? entregas.find((e) => e.id === seleccion) ?? null : null

  const abrir = (id: string) => {
    volverA.current = id
    setSeleccion(id)
  }
  const volver = () => {
    setSeleccion(null)
    const id = volverA.current
    if (id) requestAnimationFrame(() => document.getElementById(`chf-ver-${id}`)?.focus())
  }

  const alConfirmar = useCallback(
    async (r: ResultadoEntrega, id: string) => {
      setResultados((prev) => ({ ...prev, [id]: r }))
      await recargar()
    },
    [recargar],
  )

  return (
    <div className="chf-pantalla">
      <header className="chf-appbar">
        <span className="chf-avatar chf-avatar--claro" aria-hidden>
          <UserRound size={22} />
        </span>
        <div>
          <h1 className="chf-appbar-titulo">Hola, {primerNombre(nombre)}</h1>
          <p className="chf-appbar-sub">
            <Truck size={14} aria-hidden /> {unidad ? `Unidad ${unidad}` : 'Sin unidad asignada'}
          </p>
        </div>
      </header>

      <div className="chf-cuerpo">
        {error && <ErrorCaja mensaje={`No se pudieron cargar tus entregas: ${error}`} onReintentar={() => void recargar()} />}

        {!data && cargando ? (
          <Cargando texto="Cargando tus entregas…" />
        ) : !data ? null : actual ? (
          <DetalleEntrega
            t={actual}
            estimacion={estimDe(actual)}
            estimPendiente={estimPendiente}
            resultado={resultados[actual.id] ?? null}
            actualizando={cargando}
            onVolver={volver}
            onConfirmada={alConfirmar}
          />
        ) : (
          <ListaEntregas
            entregas={entregas}
            estimDe={estimDe}
            estimPendiente={estimPendiente}
            actualizando={cargando}
            onActualizar={() => void recargar()}
            onAbrir={abrir}
          />
        )}

        {data && <IrAlReporte irAlReporte={irAlReporte} />}

        <PieChofer nombre={primerNombre(nombre)} choferId={choferId} />
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Lista                                                               */
/* ------------------------------------------------------------------ */

function ListaEntregas({
  entregas, estimDe, estimPendiente, actualizando, onActualizar, onAbrir,
}: {
  entregas: Traspaso[]
  estimDe: (t: Traspaso) => Estimacion | null
  estimPendiente: boolean
  actualizando: boolean
  onActualizar: () => void
  onAbrir: (id: string) => void
}) {
  const pendientes = entregas.filter((e) => e.estado !== 'entregado').length
  return (
    <section aria-labelledby="chf-mis-entregas" className="chf-seccion">
      <div className="chf-seccion-cab">
        <h2 id="chf-mis-entregas">Mis entregas</h2>
        <button
          type="button"
          className="chf-actualizar"
          aria-disabled={actualizando || undefined}
          onClick={() => {
            if (!actualizando) onActualizar()
          }}
        >
          <RefreshCw size={18} aria-hidden className={actualizando ? 'rc-girar' : undefined} />
          Actualizar
        </button>
      </div>
      <div className="chf-seccion-meta">
        <span className="rc-muted" aria-live="polite">
          {actualizando ? 'Actualizando…' : `${pendientes} pendiente${pendientes === 1 ? '' : 's'}`}
        </span>
        {pendientes > 0 && <EtiquetaDemo>Semáforos y escuelas de ejemplo</EtiquetaDemo>}
      </div>
      {entregas.length === 0 ? (
        <Vacio icono={<Package aria-hidden />} titulo="Sin entregas asignadas" texto="Cuando el operador te asigne un traspaso aparecerá aquí." />
      ) : (
        <ul className="chf-lista">
          {entregas.map((t) => (
            <li key={t.id}>
              <article className={`chf-tarjeta chf-tarjeta--${t.estado}`} aria-labelledby={`chf-f-${t.id}`}>
                <div className="chf-tarjeta-cab">
                  <span id={`chf-f-${t.id}`} className="rc-folio chf-folio">{t.folio}</span>
                  <EstadoChip estado={t.estado} />
                </div>
                <div className="chf-destino">
                  <MapPin size={18} aria-hidden />
                  <div>
                    <strong>{t.destino}</strong>
                    {t.destino_direccion && <div className="rc-muted chf-dir">{t.destino_direccion}</div>}
                  </div>
                </div>
                <dl className="chf-datos">
                  <div>
                    <dt>Bultos</dt>
                    <dd>{bultos(t)}</dd>
                  </div>
                  <div>
                    <dt>Compromiso</dt>
                    <dd>{horaConFecha(t.compromiso)}</dd>
                  </div>
                </dl>
                {t.estado === 'entregado' ? (
                  <div className="chf-entregado-linea">
                    <CircleCheck size={16} aria-hidden />
                    <span>Entregado: {horaConFecha(t.hora_entrega)}</span>
                    <PuntualidadChip puntualidad={t.puntualidad} />
                  </div>
                ) : (
                  <div className="chf-eta">
                    <EtaEntrega t={t} estimacion={estimDe(t)} pendiente={estimPendiente} compacto />
                  </div>
                )}
                <button
                  type="button"
                  id={`chf-ver-${t.id}`}
                  className="chf-ver"
                  aria-label={`${t.estado === 'en_transito' ? 'Ver detalle y confirmar' : 'Ver detalle de'} ${t.folio}`}
                  onClick={() => onAbrir(t.id)}
                >
                  {t.estado === 'en_transito' ? 'Ver detalle y confirmar' : 'Ver detalle'}
                  <ChevronRight size={18} aria-hidden />
                </button>
              </article>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function EtaEntrega({
  t, estimacion, pendiente, compacto,
}: { t: Traspaso; estimacion: Estimacion | null; pendiente: boolean; compacto?: boolean }) {
  if (estimacion) return <DesgloseEta estimacion={estimacion} compacto={compacto} titulo="Llegada estimada" />
  const aviso = pendiente ? 'Calculando semáforos y escuelas…' : 'Desglose de semáforos y escuelas no disponible.'
  if (t.eta_estimada)
    return (
      <span className="chf-eta-respaldo">
        <span>
          <Clock size={14} aria-hidden /> Llegada estimada: <strong>{fmtHora(t.eta_estimada)}</strong>
        </span>
        <span className="rc-muted chf-eta-aviso">{aviso}</span>
      </span>
    )
  return <DesgloseEta estimacion={null} compacto={compacto} />
}

/* ------------------------------------------------------------------ */
/* Detalle + confirmación                                              */
/* ------------------------------------------------------------------ */

function DetalleEntrega({
  t, estimacion, estimPendiente, resultado, actualizando, onVolver, onConfirmada,
}: {
  t: Traspaso
  estimacion: Estimacion | null
  estimPendiente: boolean
  resultado: ResultadoEntrega | null
  actualizando: boolean
  onVolver: () => void
  onConfirmada: (r: ResultadoEntrega, id: string) => Promise<void>
}) {
  const [abierto, setAbierto] = useState(false)
  const [nota, setNota] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [errorConf, setErrorConf] = useState<string | null>(null)
  const enCurso = useRef(false)
  const ctaRef = useRef<HTMLDivElement>(null)
  const tituloRef = useRef<HTMLHeadingElement>(null)
  const preguntaRef = useRef<HTMLParagraphElement>(null)
  const exitoRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    tituloRef.current?.focus()
  }, [t.id])

  // Al abrir la confirmación el foco va a la pregunta (no a la nota: así no se abre el teclado del teléfono).
  useEffect(() => {
    if (abierto) requestAnimationFrame(() => preguntaRef.current?.focus())
  }, [abierto])

  // Tras confirmar, el CTA desaparece: el foco pasa al aviso de éxito para no perderse en <body>.
  useEffect(() => {
    if (resultado) requestAnimationFrame(() => exitoRef.current?.focus())
  }, [resultado])

  // El estado mostrado solo cambia cuando el servidor confirmó (resultado) o tras recargar.
  const estado = resultado ? 'entregado' : t.estado
  const horaEntrega = resultado?.entrega.hora_entrega ?? t.hora_entrega

  const cerrar = useCallback(() => {
    if (enCurso.current) return
    setAbierto(false)
    setErrorConf(null)
    requestAnimationFrame(() => ctaRef.current?.querySelector('button')?.focus())
  }, [])

  const confirmar = async () => {
    if (enCurso.current) return // evita doble clic / reintentos simultáneos
    enCurso.current = true
    setGuardando(true)
    setErrorConf(null)
    let r: ResultadoEntrega
    try {
      r = await api.confirmarEntrega(t.id, nota.trim() || null)
    } catch (e) {
      setErrorConf(msg(e)) // se conserva el estado previo: nada cambia hasta que el servidor confirme
      return
    } finally {
      enCurso.current = false
      setGuardando(false)
    }
    setAbierto(false)
    setNota('')
    await onConfirmada(r, t.id)
  }

  return (
    <section className="chf-seccion chf-detalle" aria-labelledby="chf-detalle-titulo">
      <button type="button" className="chf-volver" onClick={onVolver}>
        <ArrowLeft size={18} aria-hidden /> Mis entregas
      </button>

      <div className="chf-detalle-cab">
        <h2 id="chf-detalle-titulo" ref={tituloRef} tabIndex={-1} className="rc-folio chf-folio-grande">
          {t.folio}
        </h2>
        <EstadoChip estado={estado} />
      </div>

      {resultado && (
        <div className="chf-exito" role="status" aria-live="polite" ref={exitoRef} tabIndex={-1}>
          <CircleCheck size={28} aria-hidden />
          <div className="rc-pila chf-exito-txt">
            {resultado.ya_existia ? (
              <strong>Esta entrega ya estaba confirmada a las {fmtHora(resultado.entrega.hora_entrega)}</strong>
            ) : (
              <strong>Entrega confirmada · {fmtHora(resultado.entrega.hora_entrega)} (hora del servidor)</strong>
            )}
            <div className="chf-exito-fila">
              <EstadoChip estado="entregado" />
              {(resultado.ya_existia || actualizando) && (
                <span className="chf-exito-sub">
                  {resultado.ya_existia && 'Es el mismo registro; no se duplicó.'}
                  {resultado.ya_existia && actualizando && ' · '}
                  {actualizando && 'Actualizando tus entregas…'}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="chf-bloque">
        <div className="chf-destino">
          <MapPin size={20} aria-hidden />
          <div>
            <div className="chf-etq">Destino</div>
            <strong className="chf-destino-nombre">{t.destino}</strong>
            {t.destino_direccion && <div className="rc-muted chf-dir">{t.destino_direccion}</div>}
          </div>
        </div>
        <div className="chf-destino chf-origen">
          <Warehouse size={18} aria-hidden />
          <div>
            <div className="chf-etq">Sale de</div>
            <span>{t.origen}</span>
          </div>
        </div>
      </div>

      <dl className="chf-datos chf-datos--detalle">
        <div>
          <dt>Bultos</dt>
          <dd className="chf-grande">{bultos(t)}</dd>
        </div>
        <div>
          <dt>Compromiso</dt>
          <dd className="chf-grande">{horaConFecha(t.compromiso)}</dd>
        </div>
        <div className="chf-ancho">
          <dt>Mercancía</dt>
          <dd>{t.mercancia}</dd>
        </div>
        {t.peso_kg != null && (
          <div>
            <dt>Peso</dt>
            <dd>{fmtKg(t.peso_kg)}</dd>
          </div>
        )}
        <div>
          <dt>Unidad</dt>
          <dd>{t.unidad ?? '—'}</dd>
        </div>
        {t.salida_en && (
          <div>
            <dt>Salió del CEDIS</dt>
            <dd>{horaConFecha(t.salida_en)}</dd>
          </div>
        )}
        {estado === 'entregado' && (
          <div>
            <dt>Entregado</dt>
            <dd>{horaConFecha(horaEntrega)}</dd>
          </div>
        )}
      </dl>

      {estado !== 'entregado' && (
        <div className="chf-bloque">
          {estimacion ? (
            // DesgloseEta completo ya trae su título y el rótulo «Datos viales de ejemplo».
            <DesgloseEta estimacion={estimacion} titulo="Llegada estimada" />
          ) : (
            <>
              <div className="chf-bloque-cab">
                <h3>Llegada estimada</h3>
                <EtiquetaDemo>Semáforos y escuelas de ejemplo</EtiquetaDemo>
              </div>
              <EtaEntrega t={t} estimacion={null} pendiente={estimPendiente} />
            </>
          )}
          <p className="chf-nota-eta rc-muted">
            Considera la distancia, los semáforos del trayecto y las zonas escolares en horario de entrada o salida.
          </p>
        </div>
      )}

      {estado === 'entregado' && !resultado && t.nota_entrega && (
        <div className="rc-aviso">
          <Info size={18} aria-hidden style={{ flex: 'none', marginTop: 1 }} />
          <span>Nota registrada: {t.nota_entrega}</span>
        </div>
      )}
      {resultado?.entrega.nota && (
        <div className="rc-aviso">
          <Info size={18} aria-hidden style={{ flex: 'none', marginTop: 1 }} />
          <span>Nota registrada: {resultado.entrega.nota}</span>
        </div>
      )}

      {estado === 'en_transito' && (
        <div ref={ctaRef} className="chf-cta-envoltura">
          <Boton
            tam="lg"
            className="chf-cta"
            icono={<CircleCheck size={22} aria-hidden />}
            onClick={() => {
              setErrorConf(null)
              setAbierto(true)
            }}
          >
            Marcar como entregado
          </Boton>
        </div>
      )}
      {estado === 'programado' && (
        <div className="chf-espera" role="note">
          <Clock size={20} aria-hidden />
          <span>Aún no sale del CEDIS: el operador debe marcar la salida.</span>
        </div>
      )}

      <Modal abierto={abierto} titulo="Confirmar entrega" onCerrar={cerrar}
        pie={
          <>
            <Boton variante="secundario" className="chf-btn-tactil" onClick={cerrar} disabled={guardando}>
              Cancelar
            </Boton>
            <Boton
              className="chf-btn-tactil"
              cargando={guardando}
              icono={errorConf ? <RotateCcw size={18} aria-hidden /> : <CircleCheck size={18} aria-hidden />}
              onClick={() => void confirmar()}
            >
              {guardando ? 'Guardando…' : errorConf ? 'Intentar de nuevo' : 'Sí, entregado'}
            </Boton>
          </>
        }
      >
        <div className="rc-pila">
          <p className="chf-pregunta" ref={preguntaRef} tabIndex={-1}>
            ¿Confirmas la entrega de <span className="rc-folio">{t.folio}</span> en <strong>{t.destino}</strong>?
          </p>
          <p className="chf-bultos-conf">
            <Package size={18} aria-hidden /> {bultos(t)} · {t.mercancia}
          </p>
          <label className="rc-campo">
            <span>Nota (opcional)</span>
            <textarea
              value={nota}
              onChange={(e) => setNota(e.target.value)}
              maxLength={500}
              disabled={guardando}
              placeholder="Ej. Recibió el encargado de almacén"
            />
            <small>Se guarda junto con la hora del servidor.</small>
          </label>
          {errorConf && (
            <ErrorCaja
              mensaje={`No se pudo confirmar: ${sinPunto(errorConf)}. El traspaso sigue «En tránsito»; puedes intentar de nuevo.`}
            />
          )}
        </div>
      </Modal>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* Acciones al pie                                                     */
/* ------------------------------------------------------------------ */

function IrAlReporte({ irAlReporte }: { irAlReporte: () => Promise<void> }) {
  const [yendo, setYendo] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <div className="rc-pila">
      <Boton
        variante="secundario"
        className="chf-btn-tactil chf-ancho-total"
        cargando={yendo}
        icono={<ChartColumn size={18} aria-hidden />}
        onClick={async () => {
          setYendo(true)
          setError(null)
          try {
            await irAlReporte()
          } catch (e) {
            setError(msg(e))
            setYendo(false)
          }
        }}
      >
        Ver en el reporte (operador)
      </Boton>
      {error && <ErrorCaja mensaje={error} />}
    </div>
  )
}

function PieChofer({ nombre, choferId }: { nombre: string; choferId: string }) {
  const { sesion, cambiarRol } = useSesion()
  const [abierto, setAbierto] = useState(false)
  const [eligiendo, setEligiendo] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const otros = (sesion?.choferes ?? []).filter((c) => c.id !== choferId)
  const activo = otros.find((c) => c.id === eligiendo)

  const elegir = async (id: string) => {
    if (eligiendo) return
    setEligiendo(id)
    setError(null)
    try {
      await cambiarRol('chofer', id)
    } catch (e) {
      setError(msg(e))
      setEligiendo(null)
    }
  }

  return (
    <footer className="chf-pie">
      <button
        type="button"
        className="chf-no-soy"
        aria-expanded={abierto}
        aria-controls="chf-otros-choferes"
        onClick={() => setAbierto((v) => !v)}
      >
        <Users size={18} aria-hidden /> No soy {nombre}
      </button>
      {abierto && (
        <div id="chf-otros-choferes" className="rc-pila">
          <p className="rc-muted chf-pie-ayuda">Elige otro chofer de la demo:</p>
          {error && <ErrorCaja mensaje={error} />}
          <span className="chf-sr" role="status">
            {activo ? `Cambiando a ${activo.nombre}…` : ''}
          </span>
          {otros.length === 0 ? (
            <p className="rc-muted">No hay otros choferes en tu espacio demo.</p>
          ) : (
            <ul className="chf-lista-choferes">
              {otros.map((c) => (
                <li key={c.id}>
                  <BotonChofer c={c} eligiendo={eligiendo} onElegir={(id) => void elegir(id)} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </footer>
  )
}
