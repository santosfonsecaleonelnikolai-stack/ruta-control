// Reporte general del operador: filtros en la URL, KPIs del servidor (RPC reporte), tabla y exportación CSV.
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowRight, CalendarRange, CircleCheck, ClipboardList, Database, Download, Filter, FunnelX, HardDrive, Hourglass, Info, Percent, Printer,
  RefreshCw, School, Smartphone, Target, Timer, TrafficCone, TriangleAlert, Truck,
} from 'lucide-react'
import { RequiereDemo, RequiereRol } from '../components/Guardas'
import {
  Boton, Campo, Cargando, Chip, EncabezadoPagina, ErrorCaja, EstadoChip, EtiquetaDemo, Kpi, PuntualidadChip, Tarjeta, Vacio,
} from '../components/ui'
import { api, type EstadoTraspaso, type Kpis, type Reporte, type Traspaso } from '../lib/api'
import {
  TZ, etiquetaEstado, etiquetaPuntualidad, fmtFecha, fmtFechaHora, fmtHora, fmtMin, fmtNum, fmtPct, haceDiasMX, hoyMX,
} from '../lib/format'
import { useSesion } from '../lib/session'
import { useCarga } from '../lib/useCarga'
import './Reportes.css'

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ESTADOS: EstadoTraspaso[] = ['programado', 'en_transito', 'entregado']
const FOLIO_DEMO = 'TR-024'

/** YYYY-MM-DD que existe en el calendario y cae en un rango razonable (evita errores de Postgres con 2026-02-31). */
function fechaValida(v: string | null | undefined): v is string {
  if (!v || !FECHA_RE.test(v) || v < '2000-01-01' || v > '2100-12-31') return false
  const d = new Date(`${v}T12:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}
const leerFecha = (v: string | null, def: string) => (fechaValida(v) ? v : def)
/** Los filtros destino/unidad/chofer son uuid en la RPC: un valor manipulado se trata como «Todas/Todos». */
const leerId = (v: string | null) => (v && UUID_RE.test(v) ? v : '')
/** YYYY-MM-DD (día en CDMX) → texto corto, anclado a mediodía para no cruzar de día. */
const diaCorto = (d: string) => fmtFecha(`${d}T12:00:00-06:00`)

/** Minutos → «45 min», «2 h 10 min», «1 d 3 h». */
function fmtAtraso(minutos: number) {
  const t = Math.max(0, Math.round(minutos))
  if (t < 60) return fmtMin(t)
  const d = Math.floor(t / 1440)
  const h = Math.floor((t % 1440) / 60)
  const m = t % 60
  if (d > 0) return h ? `${d} d ${h} h` : `${d} d`
  return m ? `${h} h ${m} min` : `${h} h`
}

// ---------- CSV ----------
const fCsv = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
})
function fechaCsv(iso: string | null) {
  if (!iso) return ''
  const p = fCsv.formatToParts(new Date(iso))
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '00'
  const h = g('hour') === '24' ? '00' : g('hour')
  return `${g('year')}-${g('month')}-${g('day')} ${h}:${g('minute')}`
}
function celdaCsv(v: string | number | null) {
  if (v == null) return ''
  let s = String(v)
  // Evita que hojas de cálculo interpreten texto capturado como fórmula.
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",;\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
function descargarCsv(filas: Traspaso[], nombre: string) {
  const cab = [
    'Folio', 'Origen', 'Destino', 'Unidad', 'Chofer', 'Mercancía', 'Cantidad', 'Presentación',
    'Programado (CDMX)', 'Compromiso (CDMX)', 'Llegada estimada (CDMX)', 'Hora real (CDMX)', 'Puntualidad', 'Desfase (min)',
    'Estado',
  ]
  const lineas: (string | number | null)[][] = [
    cab,
    ...filas.map((f) => [
      f.folio, f.origen, f.destino, f.unidad, f.chofer, f.mercancia, f.cantidad, f.presentacion,
      fechaCsv(f.programado_para), fechaCsv(f.compromiso), f.estado === 'entregado' ? '' : fechaCsv(f.eta_estimada),
      fechaCsv(f.hora_entrega), etiquetaPuntualidad[f.puntualidad], f.desfase_min, etiquetaEstado[f.estado],
    ]),
  ]
  const texto = '﻿' + lineas.map((l) => l.map(celdaCsv).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob([texto], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = nombre
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

export default function Reportes() {
  return (
    <RequiereDemo>
      <RequiereRol rol="operador">
        <ReporteGeneral />
      </RequiereRol>
    </RequiereDemo>
  )
}

interface FiltrosUrl {
  desde: string; hasta: string; destino: string; unidad: string; chofer: string; estado: EstadoTraspaso | ''
}
/** Respuesta del servidor junto con los filtros que la produjeron (para no mezclar datos de otra consulta). */
interface Consulta { reporte: Reporte; clave: string; filtros: FiltrosUrl }

const claveDe = (f: FiltrosUrl) => [f.desde, f.hasta, f.destino, f.unidad, f.chofer, f.estado].join('|')

function ReporteGeneral() {
  const { modo, sesion, cambiarRol } = useSesion()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const hoy = hoyMX()
  const desdeUrl = leerFecha(params.get('desde'), hoy)
  const hastaUrl = leerFecha(params.get('hasta'), hoy)
  const invertido = desdeUrl > hastaUrl
  const estadoUrl = params.get('estado')
  const f: FiltrosUrl = {
    desde: invertido ? hastaUrl : desdeUrl,
    hasta: invertido ? desdeUrl : hastaUrl,
    destino: leerId(params.get('destino')),
    unidad: leerId(params.get('unidad')),
    chofer: leerId(params.get('chofer')),
    estado: ESTADOS.includes(estadoUrl as EstadoTraspaso) ? (estadoUrl as EstadoTraspaso) : '',
  }
  const { desde, hasta, destino, unidad, chofer, estado } = f
  const clave = claveDe(f)

  const cambiar = (cambios: Record<string, string | null>) =>
    setParams(
      (prev) => {
        const n = new URLSearchParams(prev)
        for (const [k, v] of Object.entries(cambios)) {
          if (v) n.set(k, v)
          else n.delete(k)
        }
        return n
      },
      { replace: true },
    )
  const limpiar = () => setParams(new URLSearchParams(), { replace: true })

  const opciones = useCarga(() => api.tableroTraspasos(), [], { alFoco: true })
  const rep = useCarga<Consulta>(
    async () => {
      const reporte = await api.reporte({
        desde, hasta, destino: destino || null, unidad: unidad || null, chofer: chofer || null, estado: estado || null,
      })
      return { reporte, clave, filtros: f }
    },
    [clave],
    { alFoco: true },
  )

  // Datos vigentes = los que corresponden a los filtros actuales. Mientras llega la consulta nueva se muestran
  // los anteriores atenuados; si la consulta nueva falla, no se muestran datos de otros filtros.
  const vigente = rep.data?.clave === clave
  const mostrar = rep.data != null && (vigente || !rep.error)
  const atenuado = mostrar && (!vigente || Boolean(rep.error))
  const datos = mostrar ? rep.data!.reporte : null
  const filas = datos?.filas ?? []
  const ahoraMs = datos ? Date.parse(datos.generado_en) : 0

  // Anuncio accesible solo cuando el usuario pide «Actualizar» (no en cada regreso a la pestaña).
  const [anuncio, setAnuncio] = useState('')
  const esperaAnuncio = useRef(false)
  useEffect(() => {
    if (!esperaAnuncio.current || rep.cargando) return
    esperaAnuncio.current = false
    setAnuncio(
      rep.error
        ? 'No se pudo actualizar el reporte.'
        : `Reporte actualizado a las ${fmtHora(rep.data?.reporte.generado_en)}.`,
    )
  }, [rep.cargando, rep.error, rep.data])
  const actualizar = () => {
    esperaAnuncio.current = true
    setAnuncio('')
    void rep.recargar()
  }

  const atajos = [
    { id: 'hoy', texto: 'Hoy', desde: hoy, hasta: hoy },
    { id: '7', texto: '7 días', desde: haceDiasMX(6), hasta: hoy },
    { id: '30', texto: '30 días', desde: haceDiasMX(29), hasta: hoy },
  ]
  const aplicarAtajo = (id: string) => {
    const a = atajos.find((x) => x.id === id)
    if (!a) return
    // «Hoy» no fija la fecha en la URL: al recargar otro día sigue siendo «hoy».
    if (a.id === 'hoy') cambiar({ desde: null, hasta: null })
    else cambiar({ desde: a.desde, hasta: a.hasta })
  }
  const hayFiltros = [...params.keys()].length > 0
  const soloHoy = desde === hoy && hasta === hoy
  const casoAplicable = soloHoy && !destino && !unidad && !chofer
  const cubreHistorial = desde <= haceDiasMX(6)

  const sucursales = [...(opciones.data?.sucursales ?? [])].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
  const unidades = [...(opciones.data?.unidades ?? [])].sort((a, b) => a.codigo.localeCompare(b.codigo, 'es'))
  const choferes = [...(opciones.data?.choferes ?? [])].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))

  const tr024 =
    filas.find((x) => x.folio === FOLIO_DEMO) ?? opciones.data?.traspasos.find((x) => x.folio === FOLIO_DEMO) ?? null

  // «Probar como Carlos Méndez»: cambia al rol chofer del TR-024 y abre su vista móvil.
  const choferDemo =
    (tr024?.chofer_id && { id: tr024.chofer_id, nombre: tr024.chofer ?? 'Carlos Méndez' }) ||
    sesion?.choferes?.find((c) => c.nombre.startsWith('Carlos')) ||
    null
  const [probando, setProbando] = useState(false)
  const [errorChofer, setErrorChofer] = useState<string | null>(null)
  const probarChofer = async () => {
    if (!choferDemo) return
    setProbando(true)
    setErrorChofer(null)
    try {
      await cambiarRol('chofer', choferDemo.id)
      // Abre directo el detalle del folio demo para confirmar sin pasos extra.
      navigate(`/chofer?folio=${encodeURIComponent(FOLIO_DEMO)}`)
    } catch (e) {
      setErrorChofer(e instanceof Error ? e.message : String(e))
      setProbando(false)
    }
  }

  const exportar = () => {
    if (!vigente || !rep.data || !rep.data.reporte.filas.length) return
    const fd = rep.data.filtros
    const sufijo = fd.estado ? `_${fd.estado}` : ''
    descargarCsv(rep.data.reporte.filas, `reporte-ruta-control_${fd.desde}_a_${fd.hasta}${sufijo}.csv`)
  }
  const puedeExportar = vigente && filas.length > 0

  return (
    <div className="rep-pagina">
      <EncabezadoPagina
        titulo="Reporte general"
        subtitulo={
          <>
            Traspasos por fecha programada del <strong>{diaCorto(desde)}</strong> al <strong>{diaCorto(hasta)}</strong>{' '}
            (hora de Ciudad de México).
          </>
        }
        acciones={
          <>
            <span className="rep-actualizado">
              {vigente && datos ? `Actualizado ${fmtHora(datos.generado_en)}` : rep.cargando ? 'Consultando…' : ''}
            </span>
            <Boton
              variante="secundario"
              icono={<RefreshCw size={16} aria-hidden />}
              cargando={rep.cargando}
              onClick={actualizar}
            >
              Actualizar
            </Boton>
            <Boton
              icono={<Download size={16} aria-hidden />}
              disabled={!puedeExportar}
              title={!puedeExportar && rep.cargando ? 'Espera a que termine la consulta' : undefined}
              onClick={exportar}
            >
              Exportar CSV
            </Boton>
          </>
        }
      />
      <span className="sr-only" role="status" aria-live="polite">
        {anuncio}
      </span>

      <div className="rep-acciones" role="toolbar" aria-label="Acciones del reporte">
        <Boton tam="lg" icono={<RefreshCw size={20} aria-hidden />} cargando={rep.cargando} onClick={actualizar}>
          Actualizar
        </Boton>
        <Boton
          tam="lg"
          variante="secundario"
          icono={<Download size={20} aria-hidden />}
          disabled={!puedeExportar}
          title={!puedeExportar ? 'No hay traspasos que descargar con estos filtros' : undefined}
          onClick={exportar}
        >
          Descargar CSV
        </Boton>
        <Boton tam="lg" variante="secundario" icono={<Printer size={20} aria-hidden />} onClick={() => window.print()}>
          Imprimir / PDF
        </Boton>
        <span className="rep-acciones-sep" aria-hidden />
        <Boton
          tam="lg"
          variante="secundario"
          icono={<Filter size={20} aria-hidden />}
          title="Vuelve a consultar el reporte con los filtros elegidos"
          onClick={actualizar}
        >
          Aplicar filtros
        </Boton>
        <Boton
          tam="lg"
          variante="fantasma"
          icono={<FunnelX size={20} aria-hidden />}
          disabled={!hayFiltros}
          onClick={limpiar}
        >
          Limpiar filtros
        </Boton>
      </div>

      <div className="rep-fuente">
        {modo === 'supabase' ? (
          <Chip tono="neutro" icono={<Database aria-hidden />} title="Los datos se leen de la base de datos de Supabase">
            Fuente: Supabase
          </Chip>
        ) : (
          <>
            <Chip
              tono="neutro"
              icono={<HardDrive aria-hidden />}
              title="Sin llaves de Supabase: el mismo SQL corre en Postgres dentro del navegador"
            >
              Fuente: base local de demo (navegador)
            </Chip>
            <EtiquetaDemo>Demo</EtiquetaDemo>
          </>
        )}
      </div>

      <Tarjeta
        titulo="Filtros"
        icono={<CalendarRange size={18} aria-hidden />}
        subtitulo="Se guardan en la dirección de la página: sobreviven a la recarga y puedes compartir el enlace."
        acciones={
          hayFiltros && (
            <Boton variante="fantasma" tam="sm" icono={<FunnelX size={14} aria-hidden />} onClick={limpiar}>
              Limpiar filtros
            </Boton>
          )
        }
      >
        <div className="rc-pila">
          <div className="rep-atajos" role="group" aria-label="Atajos de periodo">
            {atajos.map((a) => {
              const activo = desde === a.desde && hasta === a.hasta
              return (
                <button
                  key={a.id}
                  type="button"
                  className="rep-atajo"
                  aria-pressed={activo}
                  onClick={() => aplicarAtajo(a.id)}
                >
                  {a.texto}
                </button>
              )
            })}
          </div>

          <div className="rc-form-grid">
            <CampoFecha etiqueta="Programado desde" valor={desde} max={hasta} onCambio={(v) => cambiar({ desde: v })} />
            <CampoFecha etiqueta="Programado hasta" valor={hasta} min={desde} onCambio={(v) => cambiar({ hasta: v })} />
            <Campo etiqueta="Sucursal destino">
              <select value={destino} onChange={(e) => cambiar({ destino: e.target.value })}>
                <option value="">Todas</option>
                {destino && opciones.data && !sucursales.some((s) => s.id === destino) && (
                  <option value={destino}>Sucursal no disponible</option>
                )}
                {sucursales.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nombre}
                  </option>
                ))}
              </select>
            </Campo>
            <Campo etiqueta="Unidad">
              <select value={unidad} onChange={(e) => cambiar({ unidad: e.target.value })}>
                <option value="">Todas</option>
                {unidad && opciones.data && !unidades.some((u) => u.id === unidad) && (
                  <option value={unidad}>Unidad no disponible</option>
                )}
                {unidades.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.codigo} · {u.tipo === 'camion' ? 'Camión' : 'Camioneta'}
                  </option>
                ))}
              </select>
            </Campo>
            <Campo etiqueta="Chofer">
              <select value={chofer} onChange={(e) => cambiar({ chofer: e.target.value })}>
                <option value="">Todos</option>
                {chofer && opciones.data && !choferes.some((c) => c.id === chofer) && (
                  <option value={chofer}>Chofer no disponible</option>
                )}
                {choferes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
              </select>
            </Campo>
            <Campo etiqueta="Estado" ayuda="Solo reduce la tabla.">
              <select value={estado} onChange={(e) => cambiar({ estado: e.target.value })}>
                <option value="">Todos</option>
                {ESTADOS.map((s) => (
                  <option key={s} value={s}>
                    {etiquetaEstado[s]}
                  </option>
                ))}
              </select>
            </Campo>
          </div>

          {invertido && (
            <div className="rc-aviso" role="status">
              <Info size={16} aria-hidden className="rep-icono-fijo" />
              <span>
                La fecha inicial era posterior a la final; se consultó del {diaCorto(desde)} al {diaCorto(hasta)}.
              </span>
            </div>
          )}
          {opciones.error && (
            <ErrorCaja
              mensaje={`No se pudieron cargar las opciones de filtro: ${opciones.error}`}
              onReintentar={() => void opciones.recargar()}
            />
          )}
        </div>
      </Tarjeta>

      {rep.error &&
        (vigente && datos ? (
          <ErrorCaja
            mensaje={`No se pudo actualizar; se muestran los datos de las ${fmtHora(datos.generado_en)}. Detalle: ${rep.error}`}
            onReintentar={actualizar}
          />
        ) : (
          <ErrorCaja mensaje={`No se pudo generar el reporte con estos filtros: ${rep.error}`} onReintentar={actualizar} />
        ))}

      {!datos ? (
        rep.cargando ? <Cargando texto="Generando reporte…" /> : null
      ) : (
        <div className={`rep-resultados${atenuado ? ' rep-recargando' : ''}`} aria-busy={rep.cargando || undefined}>
          {!vigente && rep.cargando && (
            <p className="rep-nota" role="status">
              <RefreshCw size={15} aria-hidden className="rep-icono-fijo rc-girar" />
              <span>Consultando con los filtros nuevos; lo que ves abajo es la consulta anterior.</span>
            </p>
          )}
          <section className="rep-seccion" aria-labelledby="rep-kpis-titulo">
            <h2 id="rep-kpis-titulo" className="rep-seccion-titulo">
              Indicadores del periodo
            </h2>
            <Indicadores k={datos.kpis} />
            <p className="rep-nota">
              <Info size={15} aria-hidden className="rep-icono-fijo" />
              <span>
                El filtro de estado reduce solo la tabla; los indicadores usan toda la población filtrada por fecha,
                destino, unidad y chofer.
              </span>
            </p>
            <div className="rep-extra">
              <Kpi
                titulo="Pendientes vencidas"
                valor={fmtNum(datos.kpis.vencidas)}
                icono={<TriangleAlert size={16} aria-hidden />}
                detalle={
                  datos.kpis.vencidas > 0 ? (
                    <>
                      <strong className="rep-atencion">Atención:</strong> sin entregar y con el compromiso ya vencido.
                    </>
                  ) : (
                    'Ningún traspaso pendiente ha pasado su compromiso.'
                  )
                }
                destacado={datos.kpis.vencidas > 0}
              />
              <AvisoDemo
                entregado={tr024?.estado === 'entregado'}
                kpis={datos.kpis}
                casoAplicable={casoAplicable}
                cubreHistorial={cubreHistorial}
                onVerCaso={limpiar}
                onVer7={() => aplicarAtajo('7')}
                chofer={choferDemo?.nombre ?? null}
                onProbarChofer={choferDemo ? () => void probarChofer() : null}
                probando={probando}
                errorChofer={errorChofer}
              />
            </div>
          </section>

          <Tarjeta
            titulo="Detalle de traspasos"
            icono={<ClipboardList size={18} aria-hidden />}
            subtitulo={
              <>
                {filas.length === 1 ? '1 traspaso' : `${fmtNum(filas.length)} traspasos`}
                {estado ? ` · solo «${etiquetaEstado[estado]}»` : ''} · «Hora real» es la hora registrada por el
                servidor al confirmar la entrega.
              </>
            }
            sinCuerpo
          >
            {filas.length ? (
              <>
                <p className="rep-nota rep-nota-eta">
                  <TrafficCone size={15} aria-hidden className="rep-icono-fijo" />
                  <School size={15} aria-hidden className="rep-icono-fijo" />
                  <span>
                    «Llegada estimada» considera semáforos y zonas escolares en horario sobre la ruta (datos demo).
                  </span>
                  <EtiquetaDemo>Demo</EtiquetaDemo>
                </p>
                <p className="rep-desliza" aria-hidden="true">
                  Desliza la tabla para ver más columnas <ArrowRight size={13} />
                </p>
                <TablaTraspasos filas={filas} ahoraMs={ahoraMs} />
              </>
            ) : (
              <Vacio
                icono={<CalendarRange size={28} aria-hidden />}
                titulo="No hay traspasos con estos filtros"
                texto="Prueba con un periodo más amplio o quita algún filtro."
                accion={
                  <div className="rc-fila rep-vacio-acciones">
                    <Boton variante="secundario" tam="sm" onClick={() => aplicarAtajo('30')}>
                      Ver últimos 30 días
                    </Boton>
                    {hayFiltros && (
                      <Boton variante="fantasma" tam="sm" onClick={limpiar}>
                        Limpiar filtros
                      </Boton>
                    )}
                  </div>
                }
              />
            )}
          </Tarjeta>
        </div>
      )}
    </div>
  )
}

/**
 * Input de fecha con estado local: mientras el usuario edita un segmento (valor vacío o año incompleto)
 * no se toca la URL ni se consulta; solo se confirma una fecha completa y válida.
 */
function CampoFecha({
  etiqueta, valor, min, max, onCambio,
}: { etiqueta: string; valor: string; min?: string; max?: string; onCambio: (v: string) => void }) {
  const [texto, setTexto] = useState(valor)
  const [previo, setPrevio] = useState(valor)
  if (previo !== valor) {
    setPrevio(valor)
    setTexto(valor)
  }
  return (
    <Campo etiqueta={etiqueta}>
      <input
        type="date"
        value={texto}
        min={min}
        max={max}
        onChange={(e) => {
          const v = e.target.value
          setTexto(v)
          if (fechaValida(v) && v !== valor) onCambio(v)
        }}
        onBlur={() => {
          if (!fechaValida(texto)) setTexto(valor)
        }}
      />
    </Campo>
  )
}

function Indicadores({ k }: { k: Kpis }) {
  const aTiempo = Math.max(0, k.con_compromiso - k.demoradas)
  return (
    <div className="rc-kpis">
      <Kpi
        titulo="Traspasos programados"
        valor={fmtNum(k.programados)}
        icono={<ClipboardList size={16} aria-hidden />}
        detalle="Con los filtros actuales"
      />
      <Kpi
        titulo="Entregados"
        valor={fmtNum(k.entregados)}
        icono={<CircleCheck size={16} aria-hidden />}
        detalle="Con entrega confirmada"
      />
      <Kpi
        titulo="Pendientes"
        valor={fmtNum(k.pendientes)}
        icono={<Hourglass size={16} aria-hidden />}
        detalle="Programados o en tránsito"
      />
      <Kpi
        titulo="% completado"
        valor={fmtPct(k.programados > 0 ? k.pct_completado : null)}
        icono={<Percent size={16} aria-hidden />}
        detalle={
          k.programados > 0 ? `${fmtNum(k.entregados)} de ${fmtNum(k.programados)} traspasos` : 'Sin traspasos en el periodo'
        }
      />
      <Kpi
        titulo="% puntual"
        valor={fmtPct(k.con_compromiso > 0 ? k.pct_puntual : null)}
        icono={<Target size={16} aria-hidden />}
        detalle={
          k.con_compromiso > 0
            ? `${fmtNum(aTiempo)} de ${fmtNum(k.con_compromiso)} ${k.con_compromiso === 1 ? 'entrega' : 'entregas'} a tiempo`
            : 'Aún no hay entregas con compromiso'
        }
      />
      <Kpi
        titulo="Entregas demoradas"
        valor={fmtNum(k.demoradas)}
        icono={<Timer size={16} aria-hidden />}
        detalle="Entregadas después del compromiso"
      />
    </div>
  )
}

/** Valores del caso de aceptación con la población de prueba original de hoy (TR-024 y TR-025). */
function pasosDemo(k: Kpis) {
  return [
    { id: 'prog', etiqueta: 'Traspasos programados', antes: '2', despues: '2', ahora: fmtNum(k.programados) },
    { id: 'entr', etiqueta: 'Entregados', antes: '0', despues: '1', ahora: fmtNum(k.entregados) },
    { id: 'pend', etiqueta: 'Pendientes', antes: '2', despues: '1', ahora: fmtNum(k.pendientes) },
    {
      id: 'comp', etiqueta: '% completado', antes: fmtPct(0), despues: fmtPct(50),
      ahora: fmtPct(k.programados > 0 ? k.pct_completado : null),
    },
    {
      id: 'punt', etiqueta: '% puntual', antes: fmtPct(null), despues: fmtPct(100),
      ahora: fmtPct(k.con_compromiso > 0 ? k.pct_puntual : null),
    },
  ]
}

function Flecha() {
  return (
    <>
      <ArrowRight size={13} aria-hidden />
      <span className="sr-only"> pasa a </span>
    </>
  )
}

function AvisoDemo({
  entregado, kpis, casoAplicable, cubreHistorial, onVerCaso, onVer7, chofer, onProbarChofer, probando, errorChofer,
}: {
  entregado: boolean
  kpis: Kpis
  casoAplicable: boolean
  cubreHistorial: boolean
  onVerCaso: () => void
  onVer7: () => void
  chofer: string | null
  onProbarChofer: (() => void) | null
  probando: boolean
  errorChofer: string | null
}) {
  const pasos = pasosDemo(kpis)
  const difiere = casoAplicable && pasos.some((p) => p.ahora !== (entregado ? p.despues : p.antes))
  const motivos: string[] = []
  if (difiere) {
    if (kpis.programados !== 2)
      motivos.push(
        `Hoy hay ${fmtNum(kpis.programados)} traspasos en lugar de los 2 de la población de prueba original (se crearon o movieron otros en la demo, o tu espacio demo se creó otro día). Para volver al caso de prueba de hoy usa «Reiniciar demo» en el menú.`,
      )
    if (kpis.demoradas > 0) motivos.push('Hay entregas confirmadas después del compromiso (demoradas), por eso el % puntual baja.')
    if (!motivos.length)
      motivos.push('Ya cambió el estado de otros traspasos de hoy (por ejemplo TR-025); las tarjetas muestran el dato real.')
  }

  return (
    <aside className="rep-demo" aria-labelledby="rep-demo-titulo">
      <div className="rep-demo-cab">
        <EtiquetaDemo>Caso demo</EtiquetaDemo>
        <h3 id="rep-demo-titulo">Cómo leer el cambio al confirmar {FOLIO_DEMO}</h3>
      </div>
      {entregado ? (
        <p className="rep-demo-texto">
          <CircleCheck size={15} aria-hidden className="rep-icono-fijo" />
          <span>
            {FOLIO_DEMO} ya está entregado. Su fila muestra la «Hora real» registrada por el servidor. Con el periodo «Hoy» y
            sin otros filtros, el reporte pasa de:
          </span>
        </p>
      ) : (
        <div className="rep-demo-texto rep-demo-accion">
          <Info size={15} aria-hidden className="rep-icono-fijo" />
          <span>
            Hoy hay dos traspasos de prueba: {FOLIO_DEMO} (en tránsito) y TR-025 (programado). Confirma {FOLIO_DEMO} como
            chofer{chofer ? ` (${chofer})` : ''}; al regresar a esta página, el reporte se vuelve a consultar solo y la fila{' '}
            {FOLIO_DEMO} mostrará la «Hora real» registrada por el servidor. Con «Hoy» y sin otros filtros debe leerse:
          </span>
        </div>
      )}
      <dl className="rep-demo-pasos">
        {pasos.map((p) => {
          const esperado = entregado ? p.despues : p.antes
          const coincide = p.ahora === esperado
          return (
            <div key={p.id}>
              <dt>{p.etiqueta}</dt>
              <dd className="rep-demo-cambio">
                {p.antes === p.despues ? (
                  <>
                    <strong>{p.despues}</strong> <span className="rep-demo-igual">(no cambia)</span>
                  </>
                ) : (
                  <>
                    {p.antes} <Flecha /> <strong>{p.despues}</strong>
                  </>
                )}
              </dd>
              {casoAplicable && (
                <dd className={`rep-demo-ahora${coincide ? '' : ' rep-demo-ahora--difiere'}`}>
                  {coincide ? <CircleCheck size={12} aria-hidden /> : <Info size={12} aria-hidden />}
                  Ahora: {p.ahora}
                  {!coincide && <span> · difiere</span>}
                </dd>
              )}
            </div>
          )
        })}
      </dl>
      {difiere && (
        <p className="rep-demo-texto">
          <Info size={15} aria-hidden className="rep-icono-fijo" />
          <span>{motivos.join(' ')}</span>
        </p>
      )}
      {!casoAplicable && (
        <p className="rep-demo-texto">
          <Info size={15} aria-hidden className="rep-icono-fijo" />
          <span>Estos valores aplican al periodo «Hoy» sin filtros de destino, unidad ni chofer.</span>
        </p>
      )}
      <p className="rep-demo-texto">
        <Timer size={15} aria-hidden className="rep-icono-fijo" />
        <span>
          Para distinguir una entrega demorada (TR-022) de una pendiente vencida (TR-023), de días anteriores, consulta «7
          días».
        </span>
      </p>
      <div className="rep-demo-botones">
        {!entregado && onProbarChofer && (
          <Boton
            variante="secundario"
            tam="sm"
            icono={<Smartphone size={14} aria-hidden />}
            cargando={probando}
            onClick={onProbarChofer}
          >
            Probar como {chofer ?? 'chofer'}
          </Boton>
        )}
        {!casoAplicable && (
          <Boton variante="secundario" tam="sm" icono={<FunnelX size={14} aria-hidden />} onClick={onVerCaso}>
            Ver el caso de hoy
          </Boton>
        )}
        {!cubreHistorial && (
          <Boton variante="fantasma" tam="sm" icono={<CalendarRange size={14} aria-hidden />} onClick={onVer7}>
            Ver 7 días
          </Boton>
        )}
      </div>
      {errorChofer && <ErrorCaja mensaje={`No se pudo cambiar al rol de chofer: ${errorChofer}`} />}
    </aside>
  )
}

function TablaTraspasos({ filas, ahoraMs }: { filas: Traspaso[]; ahoraMs: number }) {
  return (
    <div className="rc-tabla-envoltura" tabIndex={0} role="region" aria-label="Tabla de traspasos del reporte">
      <table className="rc-tabla rep-tabla">
        <caption className="sr-only">Traspasos del reporte con su llegada estimada, puntualidad y estado</caption>
        <thead>
          <tr>
            <th scope="col">Folio</th>
            <th scope="col">Origen</th>
            <th scope="col">Destino</th>
            <th scope="col">Unidad</th>
            <th scope="col">Chofer</th>
            <th scope="col">Programado</th>
            <th scope="col">Compromiso</th>
            <th scope="col">Llegada estimada</th>
            <th scope="col">Hora real</th>
            <th scope="col">Puntualidad</th>
            <th scope="col">Estado</th>
            <th scope="col" className="rep-col-accion">Acciones</th>
          </tr>
        </thead>
        <tbody>
          {filas.map((f) => {
            const demo = f.folio === FOLIO_DEMO
            const rebasa =
              f.estado !== 'entregado' && f.eta_estimada && f.compromiso
                ? Date.parse(f.eta_estimada) > Date.parse(f.compromiso)
                : false
            const vencidaMin =
              f.puntualidad === 'vencida' && f.compromiso ? (ahoraMs - Date.parse(f.compromiso)) / 60000 : null
            return (
              <tr key={f.id} className={demo ? 'rep-fila-demo' : undefined}>
                <th scope="row">
                  <Link
                    className="rc-folio"
                    to={{ pathname: '/traspasos', search: `?folio=${encodeURIComponent(f.folio)}` }}
                    title={`Abrir ${f.folio} en Traspasos`}
                  >
                    {f.folio}
                  </Link>
                  {demo && <span className="sr-only"> (caso de demo)</span>}
                </th>
                <td>{f.origen}</td>
                <td>{f.destino}</td>
                <td>{f.unidad ?? <span className="rc-muted">Sin unidad</span>}</td>
                <td>{f.chofer ?? <span className="rc-muted">Sin chofer</span>}</td>
                <td className="rep-fecha">
                  <time dateTime={f.programado_para}>{fmtFechaHora(f.programado_para)}</time>
                </td>
                <td className="rep-fecha">
                  {f.compromiso ? (
                    <time dateTime={f.compromiso}>{fmtFechaHora(f.compromiso)}</time>
                  ) : (
                    <span className="rc-muted">Sin compromiso</span>
                  )}
                </td>
                <td className="rep-fecha">
                  {f.estado === 'entregado' ? (
                    <span className="rc-muted">Ya entregado</span>
                  ) : f.eta_estimada ? (
                    <span className="rep-eta">
                      <time dateTime={f.eta_estimada}>{fmtFechaHora(f.eta_estimada)}</time>
                      {rebasa && (
                        <span className="rep-eta-alerta">
                          <TriangleAlert size={13} aria-hidden />
                          Después del compromiso
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="rc-muted">Sin estimación</span>
                  )}
                </td>
                <td className="rep-fecha">
                  {f.hora_entrega ? (
                    <time dateTime={f.hora_entrega}>{fmtFechaHora(f.hora_entrega)}</time>
                  ) : (
                    <span className="rc-muted">Sin entregar</span>
                  )}
                </td>
                <td>
                  <span className="rep-puntualidad">
                    <PuntualidadChip puntualidad={f.puntualidad} />
                    {f.puntualidad === 'demorada' && f.desfase_min != null && (
                      <span className="rep-desfase" title="Retraso respecto al compromiso">
                        +{fmtAtraso(f.desfase_min)}
                        <span className="sr-only"> de retraso</span>
                      </span>
                    )}
                    {vencidaMin != null && vencidaMin > 0 && (
                      <span className="rep-desfase rep-desfase--vencida" title="Tiempo desde que venció el compromiso">
                        vencida hace {fmtAtraso(vencidaMin)}
                      </span>
                    )}
                  </span>
                </td>
                <td>
                  <EstadoChip estado={f.estado} />
                </td>
                <td className="rep-col-accion">
                  {f.unidad ? (
                    <Link
                      className="rc-btn rc-btn--secundario rc-btn--sm rep-ver-unidad"
                      to={`/flota/${encodeURIComponent(f.unidad)}`}
                      aria-label={`Ver unidad ${f.unidad} del traspaso ${f.folio}`}
                    >
                      <Truck size={14} aria-hidden />
                      Ver unidad
                    </Link>
                  ) : (
                    <span className="rc-muted">Sin unidad</span>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
