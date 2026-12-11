// Detalle de unidad (/flota/:codigo): modelo 3D con carga, ruta actual con llegada estimada
// (semáforos + zonas escolares), mercancía a bordo y traspasos de la unidad.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft, ArrowLeftRight, Box, Boxes, CircleCheck, Clock, Flag, IdCard, Layers, MapPinned, Package, Phone,
  Route as RouteIcon, School, Smartphone, Timer, TrafficCone, TriangleExclamationPoint, Truck, User, UserX, Weight,
} from 'lucide-react'
import { api, type DetalleUnidad, type Estimacion, type Parada, type Punto, type Ruta, type Sucursal, type Traspaso } from '../lib/api'
import { TZ, fmtFechaHora, fmtHora, fmtKg, fmtMin, fmtNum, fmtPct, hoyMX } from '../lib/format'
import { useCarga } from '../lib/useCarga'
import { useSesion } from '../lib/session'
import {
  Boton, Cargando, Chip, EncabezadoPagina, ErrorCaja, EstadoChip, EtiquetaDemo, PuntualidadChip, Tarjeta, UnidadChip, Vacio,
} from '../components/ui'
import { RequiereDemo, RequiereRol } from '../components/Guardas'
import MapaEsquematico, { type CapaEscuela, type CapaSemaforo, type LineaMapa, type MarcadorMapa } from '../components/MapaEsquematico'
import DesgloseEta from '../components/DesgloseEta'
import Camion3D from '../components/Camion3D'
import './Camion.css'

const nombreTipo = (tipo: string) => (tipo === 'camioneta' ? 'Camioneta' : 'Camión')

const fDiaMX = new Intl.DateTimeFormat('en-CA', { timeZone: TZ })
/** Hora (CDMX) si el instante es de hoy; si es de otro día, fecha y hora. */
function fmtHoraDia(iso?: string | null) {
  if (!iso) return '—'
  const t = new Date(iso)
  if (Number.isNaN(t.getTime())) return '—'
  return fDiaMX.format(t) === hoyMX() ? fmtHora(iso) : fmtFechaHora(iso)
}
const msDe = (iso?: string | null) => {
  const n = Date.parse(iso ?? '')
  return Number.isFinite(n) ? n : NaN
}

export default function Camion() {
  const { codigo = '' } = useParams<{ codigo: string }>()
  return (
    <div className="cam-pagina">
      <RequiereDemo>
        <RequiereRol rol="operador">
          <DetalleCamion key={codigo} codigo={codigo} />
        </RequiereRol>
      </RequiereDemo>
    </div>
  )
}

function DetalleCamion({ codigo }: { codigo: string }) {
  // alFoco: si el chofer confirma en otra pestaña, al volver se ve el estado actualizado.
  const { data, error, cargando, recargar } = useCarga(() => api.detalleUnidad(codigo), [codigo], { alFoco: true })

  if (cargando && !data) return <Cargando texto={`Cargando unidad ${codigo}…`} />
  if (error && !data) {
    if (/Unidad .* no encontrada/i.test(error)) return <NoEncontrada codigo={codigo} />
    return <ErrorCaja mensaje={error} onReintentar={() => void recargar()} />
  }
  if (!data) return <NoEncontrada codigo={codigo} />
  return <Contenido d={data} error={error} onRecargar={() => void recargar()} />
}

function Migas({ actual }: { actual: string }) {
  return (
    <nav className="cam-migas" aria-label="Migas de pan">
      <ol>
        <li>
          <Link to="/flota">Flota</Link>
        </li>
        <li aria-current="page">{actual}</li>
      </ol>
    </nav>
  )
}

function NoEncontrada({ codigo }: { codigo: string }) {
  return (
    <>
      <Migas actual={`Unidad ${codigo}`} />
      <Tarjeta>
        <Vacio
          icono={<Truck size={32} aria-hidden />}
          titulo={`No encontramos la unidad «${codigo}»`}
          texto="Puede que el código esté mal escrito o que la unidad no pertenezca a tu espacio demo."
          accion={
            <Link className="rc-btn rc-btn--primario" to="/flota">
              <ArrowLeft size={16} aria-hidden /> Ir a Flota
            </Link>
          }
        />
      </Tarjeta>
    </>
  )
}

/* ---------------- Viaje que se muestra en «Ruta actual» ---------------- */

interface Viaje {
  /** primer traspaso no entregado de la unidad (en tránsito antes que programado) */
  activo: Traspaso | null
  /** ruta vigente: null si no hay o si es una ruta completada y hay un traspaso pendiente que no es suyo */
  ruta: Ruta | null
  /** traspaso pendiente que corresponde a lo que dibuja el mapa (de la ruta, o el activo si no hay ruta) */
  traspaso: Traspaso | null
  /** último traspaso entregado de la ruta completada (o de la unidad, si no hay ruta ni pendientes) */
  cerrado: Traspaso | null
  completada: boolean
  /** el pie muestra la entrega registrada en lugar de la llegada estimada */
  mostrarCerrado: boolean
  estimacion: Estimacion | null
  llegada: string | null
  enMovimiento: boolean
}

function resolverViaje(d: DetalleUnidad): Viaje {
  const { traspasos } = d
  const activo = traspasos.find((t) => t.estado !== 'entregado') ?? null
  const ruta = d.ruta && !(d.ruta.estado === 'completada' && activo && activo.ruta_id !== d.ruta.id) ? d.ruta : null
  const traspaso = ruta ? traspasos.find((t) => t.ruta_id === ruta.id && t.estado !== 'entregado') ?? null : activo
  const completada = ruta?.estado === 'completada'
  const entregados = traspasos
    .filter((t) => t.estado === 'entregado' && (ruta ? t.ruta_id === ruta.id : true))
    .sort((a, b) => (msDe(b.hora_entrega) || 0) - (msDe(a.hora_entrega) || 0))
  const cerrado = completada || (!ruta && !traspaso) ? entregados[0] ?? null : null
  // d.estimacion es la de d.ruta: solo vale si esa ruta es la vigente.
  const estimacion = ruta ? d.estimacion ?? traspaso?.estimacion ?? null : traspaso?.estimacion ?? null
  const llegada = estimacion?.eta ?? (ruta ? ruta.eta : null) ?? traspaso?.eta_estimada ?? null
  const enMovimiento = traspaso ? traspaso.estado === 'en_transito' : ruta?.estado === 'en_ruta'
  return {
    activo, ruta, traspaso, cerrado, completada,
    mostrarCerrado: completada || (!ruta && !traspaso && !!cerrado),
    estimacion, llegada, enMovimiento,
  }
}

function Contenido({ d, error, onRecargar }: { d: DetalleUnidad; error: string | null; onRecargar: () => void }) {
  const { unidad, chofer, carga, traspasos } = d
  const { cambiarRol } = useSesion()
  const navigate = useNavigate()
  const [verCarga, setVerCarga] = useState(false)
  const [abriendoChofer, setAbriendoChofer] = useState(false)
  const [errorChofer, setErrorChofer] = useState<string | null>(null)
  const idSinChofer = useId()
  const montado = useRef(true)
  useEffect(() => {
    montado.current = true
    return () => {
      montado.current = false
    }
  }, [])

  const titulo = `${nombreTipo(unidad.tipo)} ${unidad.codigo}`

  // Totales de carga
  const cajas = carga.reduce((s, c) => s + Number(c.cantidad || 0), 0)
  const pallets = new Set(carga.filter((c) => c.pallet).map((c) => `${c.traspaso_id}|${c.pallet}`)).size
  const cargaKg = carga.reduce((s, c) => s + Number(c.peso_kg || 0), 0)
  const capacidadKg = Number(unidad.capacidad_kg || 0)
  const pctCarga = capacidadKg > 0 ? (cargaKg / capacidadKg) * 100 : 0

  const viaje = useMemo(() => resolverViaje(d), [d])

  // La vista del chofer se abre con quien tiene asignado el traspaso pendiente (si no, el chofer de la unidad).
  const choferDestino = viaje.activo?.chofer_id
    ? { id: viaje.activo.chofer_id, nombre: viaje.activo.chofer ?? chofer?.nombre ?? 'chofer asignado' }
    : chofer
      ? { id: chofer.id, nombre: chofer.nombre }
      : null

  async function abrirChofer() {
    if (!choferDestino) return
    setAbriendoChofer(true)
    setErrorChofer(null)
    try {
      await cambiarRol('chofer', choferDestino.id)
      // Con traspaso pendiente, la vista del chofer abre directo ese folio.
      const folio = viaje.activo?.chofer_id === choferDestino.id ? viaje.activo.folio : null
      navigate(folio ? `/chofer?folio=${encodeURIComponent(folio)}` : '/chofer')
    } catch (e) {
      if (montado.current) setErrorChofer(e instanceof Error ? e.message : String(e))
    } finally {
      if (montado.current) setAbriendoChofer(false)
    }
  }

  return (
    <div className="cam-contenido">
      <div className="cam-cabecera">
        <Migas actual={titulo} />
        <EncabezadoPagina
          titulo={
            <span className="cam-titulo">
              {titulo}
              <UnidadChip estado={unidad.estado} />
            </span>
          }
          acciones={
            <>
              <Link className="rc-btn rc-btn--secundario" to="/flota">
                <ArrowLeft size={16} aria-hidden /> Flota
              </Link>
              {!choferDestino && (
                <span id={idSinChofer} className="cam-sin-chofer">
                  <UserX size={16} aria-hidden /> Sin chofer asignado
                </span>
              )}
              <Boton
                icono={<Smartphone size={18} aria-hidden />}
                cargando={abriendoChofer}
                disabled={!choferDestino}
                aria-describedby={choferDestino ? undefined : idSinChofer}
                title={choferDestino ? `Cambiar al rol de ${choferDestino.nombre} y abrir su vista móvil` : undefined}
                onClick={() => void abrirChofer()}
              >
                Abrir vista del chofer
                {choferDestino && <span className="cam-btn-sub">· {choferDestino.nombre}</span>}
              </Boton>
            </>
          }
        />
        <dl className="cam-datos">
          <div>
            <dt><Truck size={16} aria-hidden /> Tipo:</dt>
            <dd>{unidad.descripcion || nombreTipo(unidad.tipo)}</dd>
          </div>
          <div>
            <dt><IdCard size={16} aria-hidden /> Placa:</dt>
            <dd className="rc-mono">{unidad.placa || '—'}</dd>
          </div>
          <div>
            <dt><User size={16} aria-hidden /> Chofer:</dt>
            <dd>{chofer?.nombre ?? 'Sin asignar'}</dd>
          </div>
          <div>
            <dt><Phone size={16} aria-hidden /> Tel:</dt>
            <dd>
              {chofer?.telefono ? (
                <a href={`tel:${chofer.telefono.replace(/\s+/g, '')}`}>{chofer.telefono}</a>
              ) : (
                '—'
              )}
            </dd>
          </div>
          {viaje.mostrarCerrado ? (
            viaje.cerrado && (
              <div className="cam-datos-llegada">
                <dt><CircleCheck size={16} aria-hidden /> Entregado:</dt>
                <dd>{fmtHoraDia(viaje.cerrado.hora_entrega)} · <span className="rc-mono">{viaje.cerrado.folio}</span></dd>
              </div>
            )
          ) : viaje.llegada ? (
            <div className="cam-datos-llegada">
              <dt><Clock size={16} aria-hidden /> Llegada estimada:</dt>
              <dd>{fmtHoraDia(viaje.llegada)}</dd>
            </div>
          ) : null}
        </dl>
        {errorChofer && <ErrorCaja mensaje={`No se pudo abrir la vista del chofer: ${errorChofer}`} />}
        {error && <ErrorCaja mensaje={`No se pudo actualizar: ${error}`} onReintentar={onRecargar} />}
      </div>

      <div className="cam-rejilla">
        <TarjetaModelo
          codigo={unidad.codigo}
          tipo={unidad.tipo}
          cajas={cajas}
          pallets={pallets}
          cargaKg={cargaKg}
          capacidadKg={capacidadKg}
          pctCarga={pctCarga}
          verCarga={verCarga}
          setVerCarga={setVerCarga}
        />
        <TarjetaRuta d={d} viaje={viaje} />
      </div>

      <Tarjeta
        className="cam-mercancia"
        icono={<Box size={18} aria-hidden />}
        titulo="Mercancía a bordo"
        acciones={
          <div className="cam-chips">
            <Chip icono={<Package aria-hidden />}>{fmtNum(cajas)} {cajas === 1 ? 'caja' : 'cajas'}</Chip>
            <Chip icono={<Layers aria-hidden />}>{fmtNum(pallets)} {pallets === 1 ? 'pallet' : 'pallets'}</Chip>
          </div>
        }
        sinCuerpo
      >
        {carga.length === 0 ? (
          <Vacio
            icono={<Package size={28} aria-hidden />}
            titulo="Sin mercancía a bordo"
            texto="La unidad no tiene traspasos pendientes con carga registrada."
          />
        ) : (
          <div className="rc-tabla-envoltura" tabIndex={0} role="region" aria-label={`Mercancía a bordo de ${titulo}`}>
            <table className="rc-tabla cam-tabla">
              <caption className="sr-only">Mercancía a bordo de {titulo}</caption>
              <thead>
                <tr>
                  <th scope="col">SKU</th>
                  <th scope="col">Descripción</th>
                  <th scope="col" className="cam-der">Cantidad</th>
                  <th scope="col">Presentación</th>
                  <th scope="col" className="cam-der">Peso (kg)</th>
                  <th scope="col">Pallet</th>
                  <th scope="col">Folio</th>
                </tr>
              </thead>
              <tbody>
                {carga.map((c) => (
                  <tr key={c.id}>
                    <td className="rc-mono">{c.sku}</td>
                    <td>{c.descripcion}</td>
                    <td className="rc-num cam-der">{fmtNum(c.cantidad)}</td>
                    <td>{c.presentacion || '—'}</td>
                    <td className="rc-num cam-der">{c.peso_kg == null ? '—' : fmtNum(c.peso_kg)}</td>
                    <td>{c.pallet || '—'}</td>
                    <td>
                      <Link className="rc-folio cam-enlace-folio" to={`/traspasos?folio=${encodeURIComponent(c.folio)}`}>
                        {c.folio}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={2}>Total</th>
                  <td className="rc-num cam-der"><strong>{fmtNum(cajas)}</strong></td>
                  <td />
                  <td className="rc-num cam-der"><strong>{fmtNum(cargaKg)}</strong></td>
                  <td colSpan={2} className="rc-muted">{fmtNum(pallets)} {pallets === 1 ? 'pallet' : 'pallets'}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Tarjeta>

      <Tarjeta
        icono={<ArrowLeftRight size={18} aria-hidden />}
        titulo="Traspasos de la unidad"
        subtitulo={`${traspasos.length} ${traspasos.length === 1 ? 'traspaso' : 'traspasos'} asignados a ${unidad.codigo}`}
        sinCuerpo
      >
        {traspasos.length === 0 ? (
          <Vacio
            icono={<ArrowLeftRight size={28} aria-hidden />}
            titulo="Sin traspasos asignados"
            texto={<Link to="/traspasos">Ir a Traspasos para asignar uno</Link>}
          />
        ) : (
          <ul className="cam-traspasos">
            {traspasos.map((t) => (
              <FilaTraspaso key={t.id} t={t} />
            ))}
          </ul>
        )}
      </Tarjeta>
    </div>
  )
}

/* ---------------- Modelo 3D / Ver carga ---------------- */

function TarjetaModelo({
  codigo, tipo, cajas, pallets, cargaKg, capacidadKg, pctCarga, verCarga, setVerCarga,
}: {
  codigo: string; tipo: DetalleUnidad['unidad']['tipo']; cajas: number; pallets: number; cargaKg: number
  capacidadKg: number; pctCarga: number; verCarga: boolean; setVerCarga: (v: boolean) => void
}) {
  const tabModelo = useRef<HTMLButtonElement>(null)
  const tabCarga = useRef<HTMLButtonElement>(null)
  const idBase = `cam-pestanas-${codigo}`
  const pctBarra = Math.min(100, Math.max(0, pctCarga))
  const sobrepesoKg = capacidadKg > 0 && cargaKg > capacidadKg ? cargaKg - capacidadKg : 0

  function teclas(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      const siguiente = e.key === 'Home' ? false : e.key === 'End' ? true : !verCarga
      setVerCarga(siguiente)
      ;(siguiente ? tabCarga : tabModelo).current?.focus()
    }
  }

  return (
    <section className="rc-tarjeta cam-modelo" aria-label={`Modelo de la unidad ${codigo}`}>
      <div className="cam-modelo-cab">
        <div className="cam-pestanas" role="tablist" aria-label="Vista de la unidad" onKeyDown={teclas}>
          <button
            ref={tabModelo}
            type="button"
            role="tab"
            id={`${idBase}-modelo`}
            aria-selected={!verCarga}
            aria-controls={`${idBase}-panel`}
            tabIndex={verCarga ? -1 : 0}
            className={!verCarga ? 'is-activa' : ''}
            onClick={() => setVerCarga(false)}
          >
            <Box size={18} aria-hidden /> Modelo 3D
          </button>
          <button
            ref={tabCarga}
            type="button"
            role="tab"
            id={`${idBase}-carga`}
            aria-selected={verCarga}
            aria-controls={`${idBase}-panel`}
            tabIndex={verCarga ? 0 : -1}
            className={verCarga ? 'is-activa' : ''}
            onClick={() => setVerCarga(true)}
          >
            <Boxes size={18} aria-hidden /> Ver carga
          </button>
        </div>
      </div>
      <div
        className="cam-modelo-lienzo"
        role="tabpanel"
        id={`${idBase}-panel`}
        aria-labelledby={`${idBase}-${verCarga ? 'carga' : 'modelo'}`}
      >
        <Camion3D
          codigo={codigo}
          tipo={tipo}
          cajas={cajas}
          pallets={pallets}
          cargaKg={cargaKg}
          capacidadKg={capacidadKg}
          verCarga={verCarga}
          onVerCargaChange={setVerCarga}
        />
      </div>
      <div className="cam-modelo-pie">
        <div className="cam-dato">
          <Weight size={22} aria-hidden />
          <div>
            <span>Carga</span>
            <strong>{fmtKg(cargaKg)}</strong>
          </div>
        </div>
        <div className="cam-dato">
          <Layers size={22} aria-hidden />
          <div>
            <span>Capacidad</span>
            <strong>{fmtKg(capacidadKg)}</strong>
          </div>
        </div>
        <div className={`cam-ocupacion${sobrepesoKg > 0 ? ' cam-ocupacion--exceso' : ''}`}>
          <div className="cam-ocupacion-txt">
            <span>Ocupación</span>
            <strong>{fmtPct(pctCarga)}</strong>
          </div>
          <div
            className="cam-barra"
            role="progressbar"
            aria-label="Ocupación de la capacidad"
            aria-valuemin={0}
            aria-valuemax={Math.max(100, Math.ceil(pctCarga))}
            aria-valuenow={Math.round(pctCarga)}
            aria-valuetext={`${fmtKg(cargaKg)} de ${fmtKg(capacidadKg)} (${fmtPct(pctCarga)})${
              sobrepesoKg > 0 ? `, sobrepeso de ${fmtKg(Math.round(sobrepesoKg))}` : ''
            }`}
          >
            <span style={{ width: `${pctBarra}%` }} />
          </div>
          {sobrepesoKg > 0 && (
            <p className="cam-sobrepeso">
              <TriangleExclamationPoint size={16} aria-hidden /> Sobrepeso: +{fmtKg(Math.round(sobrepesoKg))}
            </p>
          )}
        </div>
      </div>
    </section>
  )
}

/* ---------------- Ruta actual ---------------- */

const R_TIERRA = 6371000
/** Proyección equirectangular local en metros (suficiente para distancias urbanas). */
function aMetros([lat, lng]: Punto, lat0: number): [number, number] {
  const r = Math.PI / 180
  return [lng * r * R_TIERRA * Math.cos(lat0 * r), lat * r * R_TIERRA]
}
function distancia(a: Punto, b: Punto) {
  const lat0 = (a[0] + b[0]) / 2
  const [ax, ay] = aMetros(a, lat0)
  const [bx, by] = aMetros(b, lat0)
  return Math.hypot(ax - bx, ay - by)
}
/**
 * Distancia mínima (m) de un punto a la polilínea y fracción recorrida (0–1) de su proyección.
 * `desde`: solo considera la parte de la línea a partir de esa fracción (para paradas en orden).
 */
function proyectar(geom: Punto[], p: Punto, desde = 0): { dist: number; frac: number } {
  if (geom.length === 0) return { dist: Infinity, frac: 0 }
  if (geom.length === 1) return { dist: distancia(geom[0], p), frac: 0 }
  const lat0 = geom[0][0]
  const [px, py] = aMetros(p, lat0)
  const largos = geom.slice(0, -1).map((a, i) => distancia(a, geom[i + 1]))
  const total = largos.reduce((s, l) => s + l, 0)
  const fracMin = Math.max(0, Math.min(1, desde))
  const minimo = fracMin * total
  let mejor = { dist: Infinity, frac: fracMin }
  let acumulado = 0
  for (let i = 0; i < largos.length; i++) {
    const largo = largos[i]
    if (acumulado + largo < minimo - 1e-6) {
      acumulado += largo
      continue
    }
    const [ax, ay] = aMetros(geom[i], lat0)
    const [bx, by] = aMetros(geom[i + 1], lat0)
    const dx = bx - ax
    const dy = by - ay
    const l2 = dx * dx + dy * dy
    const tMin = largo > 0 ? Math.min(1, Math.max(0, (minimo - acumulado) / largo)) : 0
    const tProy = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0
    const t = Math.max(tMin, Math.min(1, tProy))
    const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
    if (d < mejor.dist) mejor = { dist: d, frac: total > 0 ? (acumulado + t * largo) / total : 0 }
    acumulado += largo
  }
  return mejor
}
/** Fracción de cada parada sobre la geometría, buscando cada una después de la anterior (rutas que regresan al origen). */
function fraccionesParadas(geom: Punto[], paradas: Parada[]): number[] {
  let desde = 0
  return paradas.map((p) => {
    const f = proyectar(geom, [p.lat, p.lng], desde).frac
    desde = f
    return f
  })
}
/** Punto de la polilínea a una fracción dada de su longitud. */
function puntoEnLinea(geom: Punto[], frac: number): Punto | null {
  if (geom.length === 0) return null
  if (geom.length === 1) return geom[0]
  const largos = geom.slice(0, -1).map((p, i) => distancia(p, geom[i + 1]))
  const total = largos.reduce((s, l) => s + l, 0)
  if (total === 0) return geom[0]
  let objetivo = Math.max(0, Math.min(1, frac)) * total
  for (let i = 0; i < largos.length; i++) {
    if (objetivo <= largos[i] || i === largos.length - 1) {
      const t = largos[i] > 0 ? Math.min(1, objetivo / largos[i]) : 0
      const [a, b] = [geom[i], geom[i + 1]]
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
    }
    objetivo -= largos[i]
  }
  return geom[geom.length - 1]
}

/** Reloj que avanza cada `ms` para mover la posición simulada; con null no corre. */
function useAhora(ms: number | null) {
  const [ahora, setAhora] = useState(() => Date.now())
  useEffect(() => {
    if (ms == null) return
    const id = window.setInterval(() => setAhora(Date.now()), ms)
    return () => window.clearInterval(id)
  }, [ms])
  return ahora
}

/** Solo contexto visual: los semáforos/escuelas que cuenta la llegada vienen de la estimación guardada (privado.estimar). */
const UMBRAL_CONTEXTO_M = 120
const HOLGURA_ESCUELA_M = 120

function TarjetaRuta({ d, viaje }: { d: DetalleUnidad; viaje: Viaje }) {
  const { unidad, sucursales, semaforos, escuelas } = d
  const { ruta, traspaso, cerrado, completada, mostrarCerrado, estimacion, llegada, enMovimiento } = viaje

  // Geometría, marcadores fijos y capas viales (no dependen del reloj).
  const base = useMemo(() => {
    const sucPorId = new Map<string, Sucursal>(sucursales.map((s) => [s.id, s]))
    const paradas: Parada[] = ruta?.paradas ?? []
    const geomRuta: Punto[] = ruta?.geometria?.length
      ? ruta.geometria
      : paradas.map((p) => [p.lat, p.lng] as Punto)

    // Origen/destino solo del traspaso que pertenece a lo dibujado (el de la ruta, o el activo si no hay ruta).
    const tMapa = traspaso ?? (ruta && cerrado?.ruta_id === ruta.id ? cerrado : null)
    const origen = tMapa ? sucPorId.get(tMapa.origen_id) : undefined
    const destino = tMapa ? sucPorId.get(tMapa.destino_id) : undefined
    const directo = geomRuta.length < 2
    const geom: Punto[] = !directo
      ? geomRuta
      : origen && destino
        ? [[origen.lat, origen.lng], [destino.lat, destino.lng]]
        : geomRuta

    const completadas = ruta?.paradas_completadas ?? paradas.filter((p) => p.completada).length
    const total = ruta?.paradas_total ?? paradas.length
    const idxSiguiente = completada ? -1 : paradas.findIndex((p) => !p.completada)

    // Marcadores: sucursales origen/destino + paradas (las que son sucursal se fusionan).
    const marcadores: MarcadorMapa[] = []
    const porSucursal = new Map<string, MarcadorMapa>()
    const agregarSucursal = (s: Sucursal | undefined) => {
      if (!s || porSucursal.has(s.id)) return
      const m: MarcadorMapa = {
        id: `suc-${s.id}`, lat: s.lat, lng: s.lng,
        etiqueta: `${s.nombre}${s.tipo === 'cedis' ? ' (CEDIS)' : ' (Sucursal)'}`,
        tipo: s.tipo,
      }
      porSucursal.set(s.id, m)
      marcadores.push(m)
    }
    agregarSucursal(origen)
    agregarSucursal(destino)
    paradas.forEach((p, i) => {
      const siguiente = i === idxSiguiente
      const suc = p.sucursal_id ? sucPorId.get(p.sucursal_id) : undefined
      if (suc) {
        agregarSucursal(suc)
        const m = porSucursal.get(suc.id)!
        // Una sucursal que aparece varias veces (ruta que regresa) solo queda «hecha» si todas sus visitas lo están.
        m.completado = (m.completado ?? true) && p.completada
        if (siguiente) {
          m.destacado = true
          m.etiqueta = `${m.etiqueta} · siguiente`
        }
        return
      }
      marcadores.push({
        id: `parada-${i}`, lat: p.lat, lng: p.lng, tipo: 'parada',
        etiqueta: `${i + 1}. ${p.nombre}${siguiente ? ' · siguiente' : ''}`,
        completado: p.completada, destacado: siguiente,
      })
    })

    // Tramo entre la última parada hecha y la siguiente (para acotar la posición simulada).
    const fracs = fraccionesParadas(geom, paradas)
    const hechas = fracs.filter((_, i) => paradas[i].completada)
    const bajo = hechas.length ? Math.max(...hechas) : 0
    const pend = fracs.filter((f, i) => !paradas[i].completada && f > bajo)
    const alto = pend.length ? Math.min(...pend) : 1

    const estilo: LineaMapa['estilo'] = ruta && !directo && ruta.estado !== 'programada' ? 'activa' : 'programada'
    const textoLinea = !ruta || directo
      ? 'Trayecto directo (sin ruta)'
      : ruta.estado === 'programada'
        ? 'Ruta programada'
        : ruta.estado === 'completada'
          ? 'Ruta completada'
          : 'Ruta en curso'
    const lineas: LineaMapa[] = geom.length >= 2
      ? [{
          id: ruta?.id ?? 'ruta-directa',
          puntos: geom,
          estilo,
          seleccionada: true,
          flecha: true,
          etiqueta: ruta && !directo ? ruta.nombre : 'Trayecto directo (sin ruta)',
        }]
      : []

    // Destacados = lo que tomó en cuenta la llegada estimada. Escuelas: solo las que estaban EN HORARIO y suman tiempo.
    const semEst = new Set((estimacion?.semaforos ?? []).map((s) => s.id))
    const escEst = new Set((estimacion?.escuelas ?? []).map((e) => e.id))
    const escHorario = new Set(
      (estimacion?.escuelas ?? []).filter((e) => e.en_horario && Number(e.extra_seg) > 0).map((e) => e.id),
    )
    const cerca = (lat: number, lng: number, m: number) => geom.length > 0 && proyectar(geom, [lat, lng]).dist <= m
    const capaSem: CapaSemaforo[] = semaforos
      .filter((s) => semEst.has(s.id) || cerca(s.lat, s.lng, UMBRAL_CONTEXTO_M))
      .map((s) => ({ id: s.id, lat: s.lat, lng: s.lng, cruce: s.cruce, activo: s.activo, destacado: semEst.has(s.id) }))
    const capaEsc: CapaEscuela[] = escuelas
      .filter((e) => escEst.has(e.id) || cerca(e.lat, e.lng, Number(e.radio_m) + HOLGURA_ESCUELA_M))
      .map((e) => ({
        id: e.id, lat: e.lat, lng: e.lng, nombre: e.nombre, radio_m: Number(e.radio_m), activo: e.activo,
        destacado: escHorario.has(e.id),
      }))
    const semFuera = capaSem.filter((s) => !semEst.has(s.id)).length
    const escFuera = capaEsc.filter((e) => !escEst.has(e.id)).length

    return {
      geom, marcadores, lineas, capaSem, capaEsc, semFuera, escFuera, total, completadas, bajo, alto, estilo, textoLinea,
      hayTrazo: geom.length >= 2, seleccion: lineas[0]?.id ?? null,
    }
  }, [ruta, traspaso, cerrado, completada, sucursales, semaforos, escuelas, estimacion])

  // Posición SIMULADA de la unidad: solo avanza si el viaje está en movimiento.
  const ahora = useAhora(enMovimiento ? 30000 : null)
  const posicion = useMemo(() => {
    const { geom, bajo, alto } = base
    let avance = bajo
    let estado: string
    if (completada) {
      avance = 1
      estado = 'en destino'
    } else if (enMovimiento) {
      const salida = msDe(estimacion?.salida ?? ruta?.salida ?? traspaso?.salida_en)
      const fin = msDe(llegada)
      const porTiempo = Number.isFinite(salida) && Number.isFinite(fin) && fin > salida ? (ahora - salida) / (fin - salida) : bajo
      const tope = bajo + (alto - bajo) * 0.97
      avance = Math.max(bajo, Math.min(tope, porTiempo))
      estado = 'posición simulada'
    } else {
      estado = bajo > 0 ? 'detenida en la última parada' : traspaso?.estado === 'programado' || ruta?.estado === 'programada'
        ? 'sin salir (programado)'
        : 'sin movimiento'
    }
    const pos = puntoEnLinea(geom, avance)
    const marcador: MarcadorMapa | null = pos
      ? {
          id: `unidad-${unidad.codigo}`, lat: pos[0], lng: pos[1], tipo: 'unidad', destacado: true,
          etiqueta: `${unidad.codigo} · ${estado} (demo)`,
        }
      : null
    return { marcador, estado }
  }, [base, completada, enMovimiento, estimacion, ruta, traspaso, llegada, ahora, unidad.codigo])

  const marcadores = useMemo(
    () => (posicion.marcador ? [...base.marcadores, posicion.marcador] : base.marcadores),
    [base.marcadores, posicion.marcador],
  )

  const { total, completadas } = base
  const todasHechas = total > 0 && completadas >= total
  const siguiente = total > 0 ? Math.min(completadas + 1, total) : 0

  const nSem = estimacion ? Number(estimacion.n_semaforos) : 0
  const nEsc = estimacion ? Number(estimacion.n_escuelas) : 0
  const nEscHorario = estimacion ? Number(estimacion.n_escuelas_en_horario) : 0

  // Compromiso del traspaso vs. llegada estimada.
  const compromiso = traspaso?.compromiso ?? null
  const desfaseMin = llegada && compromiso && Number.isFinite(msDe(llegada)) && Number.isFinite(msDe(compromiso))
    ? Math.round((msDe(llegada) - msDe(compromiso)) / 60000)
    : null

  const ariaMapa = [
    `Mapa esquemático (demo): ${base.textoLinea.toLowerCase()} de ${unidad.codigo}, ${marcadores.length} puntos`,
    `unidad ${posicion.estado}`,
    estimacion
      ? `${nSem} semáforos y ${nEscHorario} de ${nEsc} zonas escolares en horario considerados en la llegada estimada`
      : `${base.capaSem.length} semáforos y ${base.capaEsc.length} escuelas cerca del trayecto, sin estimación guardada`,
  ].join('; ')

  const subtitulo = ruta
    ? `${ruta.nombre}${traspaso ? ` · ${traspaso.folio}` : ''}`
    : traspaso
      ? `${traspaso.folio} · ${traspaso.origen} → ${traspaso.destino}`
      : 'Sin ruta asignada'

  return (
    <Tarjeta
      className="cam-ruta"
      icono={<RouteIcon size={18} aria-hidden />}
      titulo="Ruta actual"
      subtitulo={subtitulo}
      acciones={<EtiquetaDemo>Mapa, posición y datos viales demo</EtiquetaDemo>}
      sinCuerpo
    >
      {base.hayTrazo ? (
        <MapaEsquematico
          className="cam-mapa"
          alto={340}
          marcadores={marcadores}
          lineas={base.lineas}
          semaforos={base.capaSem}
          escuelas={base.capaEsc}
          seleccion={base.seleccion}
          ariaLabel={ariaMapa}
          leyenda={
            <div className="cam-leyenda">
              <span>
                <i className={`cam-ley-linea${base.estilo === 'programada' ? ' cam-ley-linea--punteada' : ''}`} aria-hidden />
                {base.textoLinea}
              </span>
              <span><Truck size={13} aria-hidden /> Unidad: {posicion.estado} (demo)</span>
              {estimacion ? (
                <>
                  <span>
                    <TrafficCone size={13} aria-hidden /> {nSem} {nSem === 1 ? 'semáforo considerado' : 'semáforos considerados'} en
                    la llegada (demo){base.semFuera ? ` · ${base.semFuera} cerca, fuera del cálculo` : ''}
                  </span>
                  <span>
                    <School size={13} aria-hidden /> {nEsc} {nEsc === 1 ? 'escuela' : 'escuelas'} en el trayecto · {nEscHorario} en
                    horario (+{fmtMin(estimacion.min_escuelas)}) (demo){base.escFuera ? ` · ${base.escFuera} cerca, fuera del cálculo` : ''}
                  </span>
                </>
              ) : (
                <>
                  <span><TrafficCone size={13} aria-hidden /> {base.capaSem.length} semáforos cerca del trayecto (demo)</span>
                  <span><School size={13} aria-hidden /> {base.capaEsc.length} escuelas cerca del trayecto (demo) · sin estimación guardada</span>
                </>
              )}
            </div>
          }
        />
      ) : (
        <Vacio
          icono={<MapPinned size={28} aria-hidden />}
          titulo="Sin ruta asignada"
          texto="Esta unidad no tiene ruta ni traspaso pendiente con origen y destino."
          accion={<Link to="/rutas">Ver rutas</Link>}
        />
      )}
      <div className="cam-ruta-pie">
        {mostrarCerrado ? (
          <>
            <div className="cam-dato cam-dato--hecho">
              <CircleCheck size={22} aria-hidden />
              <div>
                <span>{completada ? 'Entregado' : 'Última entrega'}{cerrado ? ` · ${cerrado.folio}` : ''}</span>
                <strong className="cam-hora">{cerrado ? fmtHoraDia(cerrado.hora_entrega) : '—'}</strong>
              </div>
            </div>
            {completada && (
              <div className="cam-dato cam-dato--hecho">
                <CircleCheck size={22} aria-hidden />
                <div>
                  <span>Avance</span>
                  <strong>Ruta completada{total > 0 ? ` (${completadas} de ${total})` : ''}</strong>
                </div>
              </div>
            )}
            {cerrado && (
              <div className="cam-ruta-chips">
                <EstadoChip estado={cerrado.estado} />
                <PuntualidadChip puntualidad={cerrado.puntualidad} />
              </div>
            )}
          </>
        ) : (
          <>
            <div className="cam-dato">
              <Clock size={22} aria-hidden />
              <div>
                <span>Llegada estimada</span>
                <strong className="cam-hora">{fmtHoraDia(llegada)}</strong>
              </div>
            </div>
            {compromiso && (
              <div className="cam-dato">
                <Timer size={22} aria-hidden />
                <div>
                  <span>Compromiso</span>
                  <strong>{fmtHoraDia(compromiso)}</strong>
                </div>
              </div>
            )}
            <div className={`cam-dato ${todasHechas ? 'cam-dato--hecho' : 'cam-dato--parada'}`}>
              {todasHechas ? <CircleCheck size={22} aria-hidden /> : <Flag size={22} aria-hidden />}
              <div>
                <span>Avance</span>
                <strong>
                  {total === 0
                    ? 'Sin paradas'
                    : todasHechas
                      ? `Paradas completadas ${completadas} de ${total}`
                      : <>Parada <em>{siguiente}</em> de {total}</>}
                </strong>
              </div>
            </div>
            {desfaseMin != null && (
              <div className="cam-ruta-chips">
                {desfaseMin <= 0 ? (
                  <Chip tono="ok" icono={<CircleCheck aria-hidden />}>A tiempo para el compromiso</Chip>
                ) : (
                  <Chip tono="alerta" icono={<TriangleExclamationPoint aria-hidden />}>
                    En riesgo de demora (+{fmtMin(desfaseMin)})
                  </Chip>
                )}
              </div>
            )}
          </>
        )}
      </div>
      {(estimacion || !mostrarCerrado) && (
        <div className="cam-desglose">
          <DesgloseEta
            estimacion={estimacion}
            titulo={
              mostrarCerrado
                ? 'Estimación previa: semáforos y zonas escolares'
                : 'Cómo se calculó la llegada: semáforos y zonas escolares'
            }
          />
        </div>
      )}
    </Tarjeta>
  )
}

/* ---------------- Traspasos ---------------- */

function FilaTraspaso({ t }: { t: Traspaso }) {
  const llegada = t.hora_entrega ?? t.eta_estimada ?? t.estimacion?.eta ?? null
  return (
    <li className="cam-tr">
      <div className="cam-tr-principal">
        <Link className="rc-folio cam-enlace-folio cam-tr-folio" to={`/traspasos?folio=${encodeURIComponent(t.folio)}`}>
          {t.folio}
        </Link>
        <span className="cam-tr-ruta">
          {t.origen} <span aria-hidden>→</span><span className="sr-only">a</span> {t.destino}
        </span>
      </div>
      <div className="cam-tr-detalle rc-muted">
        <span>{t.mercancia}</span>
        <span>{fmtNum(t.cantidad)} {t.presentacion}</span>
        {t.peso_kg != null && <span>{fmtKg(t.peso_kg)}</span>}
        <span>Programado {fmtFechaHora(t.programado_para)}</span>
        <span>
          {t.hora_entrega ? 'Entregado' : 'Llegada estimada'} {fmtHoraDia(llegada)}
        </span>
      </div>
      <div className="cam-tr-estado">
        <EstadoChip estado={t.estado} />
        <PuntualidadChip puntualidad={t.puntualidad} />
      </div>
    </li>
  )
}
