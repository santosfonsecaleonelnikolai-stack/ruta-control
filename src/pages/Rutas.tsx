// Rutas y capa vial: la llegada estimada considera SEMÁFOROS y ZONAS ESCOLARES en horario.
// Todo (semáforos, escuelas, parámetros y cada estimación) se guarda en Supabase vía RPC
// (sin llaves, el mismo SQL corre en la base local del navegador y la interfaz lo dice).
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle, CalendarClock, CheckCircle2, Clock, Crosshair, Database, Equal, FlaskConical, Loader2, MapPin, Pencil,
  Plus, RefreshCw, Route as RouteIcon, School, SlidersHorizontal, Trash2, TrafficCone, TrendingDown, TrendingUp, Truck, X,
} from 'lucide-react'
import {
  api, type CapaVial, type Escuela, type EstadoRuta, type Estimacion, type ParametrosEta, type RutaVial, type Semaforo,
} from '../lib/api'
import { aInputLocal, deInputLocal, fmtFechaHora, fmtHora, fmtMin, haceDiasMX } from '../lib/format'
import { useCarga } from '../lib/useCarga'
import { useSesion } from '../lib/session'
import {
  Boton, Campo, Cargando, Chip, EncabezadoPagina, ErrorCaja, EtiquetaDemo, Kpi, Modal, Tarjeta, Vacio, type TonoChip,
} from '../components/ui'
import { RequiereDemo, RequiereRol } from '../components/Guardas'
import MapaEsquematico from '../components/MapaEsquematico'
import DesgloseEta from '../components/DesgloseEta'
import './Rutas.css'

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

const PARAMETROS_DEFECTO: Omit<ParametrosEta, 'espacio_id'> = {
  velocidad_camion_kmh: 24, velocidad_camioneta_kmh: 30, radio_semaforo_m: 40, perdida_arranque_seg: 6, factor_rodeo: 1.3,
}
const NIVELES = ['preescolar', 'primaria', 'secundaria', 'preparatoria', 'universidad']
const DIAS = ['', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom']
const nada = () => {}

const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const dec = (v: number, max = 1) => v.toLocaleString('es-MX', { maximumFractionDigits: max })
const mensaje = (e: unknown) => (e instanceof Error ? e.message : String(e))
const capitalizar = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)
const hhmm = (s: string) => String(s ?? '').slice(0, 5)

/** Textos según dónde se guarda: Supabase (con llaves) o la base local del navegador (PGlite, mismo SQL). */
function useAlmacen() {
  const { modo } = useSesion()
  return useMemo(() => {
    const sb = modo === 'supabase'
    return {
      sb,
      /** «en Supabase» / «en la base local del navegador» */
      en: sb ? 'en Supabase' : 'en la base local del navegador',
      /** nombre corto para rótulos */
      corto: sb ? 'Supabase' : 'la base local',
      de: sb ? 'de Supabase' : 'de la base local del navegador',
      aviso: sb ? 'Guardado en Supabase y ETAs recalculadas' : 'Guardado en la base local (modo navegador) y ETAs recalculadas',
      boton: sb ? 'Guardar en Supabase' : 'Guardar',
    }
  }, [modo])
}

/** Espera promedio en un semáforo (s): rojo²/(2·ciclo) + (rojo/ciclo)·pérdida de arranque. */
function esperaPromedio(rojo: number, ciclo: number, perdida: number) {
  if (!(ciclo > 0)) return 0
  return (rojo * rojo) / (2 * ciclo) + (rojo / ciclo) * perdida
}

/** Día de la semana (0 = domingo) de una fecha YYYY-MM-DD en CDMX. */
const diaSemana = (fecha: string) => new Date(`${fecha}T12:00:00-06:00`).getUTCDay()
const esHabil = (fecha: string) => {
  const d = diaSemana(fecha)
  return d >= 1 && d <= 5
}

/** Próximo día hábil a la hora dada (hora CDMX), como valor de datetime-local. */
function proximoHabil(hora = '07:45') {
  const ahora = aInputLocal(new Date().toISOString())
  const hoy = ahora.slice(0, 10)
  if (esHabil(hoy) && ahora.slice(11, 16) < hora) return `${hoy}T${hora}`
  for (let n = 1; n <= 7; n++) {
    const f = haceDiasMX(-n)
    if (esHabil(f)) return `${f}T${hora}`
  }
  return `${hoy}T${hora}`
}
/** Conserva la fecha elegida y cambia solo la hora. */
const conHora = (valor: string, hora: string) =>
  /^\d{4}-\d{2}-\d{2}/.test(valor) ? `${valor.slice(0, 10)}T${hora}` : proximoHabil(hora)

function etiquetaDias(dias: number[] | null | undefined) {
  const d = [...(dias ?? [])].sort((a, b) => a - b)
  if (d.join(',') === '1,2,3,4,5') return 'Lun a vie'
  if (d.join(',') === '1,2,3,4,5,6,7') return 'Todos los días'
  return d.length ? capitalizar(d.map((x) => DIAS[x] ?? '?').join(', ')) : 'Sin días'
}

/** Texto de la diferencia simulada vs guardada (min de trayecto). */
function textoDiferencia(delta: number) {
  const r = Math.round(delta * 10) / 10
  if (Math.abs(r) < 0.1) return 'mismo tiempo de trayecto que la guardada'
  return `${dec(Math.abs(r))} min de trayecto ${r > 0 ? 'más' : 'menos'} que la guardada`
}

/** Desplaza el elemento a la vista solo si no está visible completo. */
function llevarAVista(el: Element | null) {
  if (!el) return
  const r = el.getBoundingClientRect()
  if (r.top >= 0 && r.bottom <= window.innerHeight) return
  const suave = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  el.scrollIntoView({ behavior: suave ? 'smooth' : 'auto', block: 'center' })
}

/** Enfoca el primer campo inválido del formulario (tras pintar los errores). */
function enfocarPrimerError(form: HTMLFormElement | null) {
  requestAnimationFrame(() => form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
}

const ESTADO_RUTA: Record<EstadoRuta, { texto: string; tono: TonoChip; icono: ReactNode }> = {
  en_ruta: { texto: 'En ruta', tono: 'suave', icono: <Truck aria-hidden /> },
  programada: { texto: 'Programada', tono: 'neutro', icono: <CalendarClock aria-hidden /> },
  completada: { texto: 'Completada', tono: 'oscuro', icono: <CheckCircle2 aria-hidden /> },
}

/* ------------------------------------------------------------------ */
/* Página                                                              */
/* ------------------------------------------------------------------ */

export default function Rutas() {
  return (
    <RequiereDemo>
      <RequiereRol rol="operador">
        <RutasVista />
      </RequiereRol>
    </RequiereDemo>
  )
}

type Alta = 'semaforo' | 'escuela' | null
type Borrado = { tipo: 'semaforo' | 'escuela'; id: string; nombre: string } | null
type Donde = 'general' | 'semaforos' | 'escuelas'
/** Ejecuta una RPC que devuelve la capa vial recalculada y la aplica si es la más reciente. */
type Ejecutar = (fn: () => Promise<CapaVial>) => Promise<void>

interface FormSemaforo {
  id: string | null; cruce: string; lat: string; lng: string; ciclo: string; rojo: string; activo: boolean
  /** coordenadas tomadas del centro del mapa (no de un clic) */
  aproximada: boolean
}
interface FormEscuela {
  id: string | null; nombre: string; nivel: string; lat: string; lng: string; radio: string; velocidad: string
  congestion: string; horarios: [string, string][]; activo: boolean; dias: number[]; aproximada: boolean
}

const coord = (v: number) => String(Number(v.toFixed(6)))

function RutasVista() {
  const { sesion } = useSesion()
  const alm = useAlmacen()
  const { data, setData, error, cargando, recargar } = useCarga(() => api.capaVial(), [sesion?.espacio_id, sesion?.rol])
  const [version, setVersion] = useState(0)
  const [aviso, setAviso] = useState<{ texto: string; n: number } | null>(null)
  const [errorAccion, setErrorAccion] = useState<{ donde: Donde; texto: string } | null>(null)
  const [recalculando, setRecalculando] = useState(false)
  const [alta, setAlta] = useState<Alta>(null)
  const [rutaSel, setRutaSel] = useState<string | null>(null)
  const [formSem, setFormSem] = useState<FormSemaforo | null>(null)
  const [formEsc, setFormEsc] = useState<FormEscuela | null>(null)
  const [borrado, setBorrado] = useState<Borrado>(null)
  const [conmutando, setConmutando] = useState<string[]>([])
  const mapaRef = useRef<HTMLDivElement>(null)
  // Orden de las mutaciones: cada RPC devuelve la capa COMPLETA; solo se aplica si es más nueva que la última aplicada.
  const secuencia = useRef(0)
  const aplicada = useRef(0)

  // Al cambiar de espacio demo no se muestran datos del espacio anterior y se descartan respuestas en vuelo.
  const espacio = sesion?.espacio_id ?? null
  useEffect(() => {
    aplicada.current = ++secuencia.current
    setData(null)
    setRutaSel(null)
  }, [espacio, setData])

  useEffect(() => {
    if (!aviso) return
    const t = window.setTimeout(() => setAviso(null), 6000)
    return () => window.clearTimeout(t)
  }, [aviso])

  useEffect(() => {
    if (!alta) return
    const f = (e: KeyboardEvent) => e.key === 'Escape' && setAlta(null)
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [alta])

  const ejecutar = useCallback<Ejecutar>(
    async (fn) => {
      const mio = ++secuencia.current
      const capa = await fn()
      if (mio > aplicada.current) {
        aplicada.current = mio
        setData(capa)
        setVersion((v) => v + 1)
      }
      setAviso({ texto: alm.aviso, n: Date.now() })
    },
    [setData, alm.aviso],
  )

  const centro = useMemo<[number, number]>(() => {
    const s = data?.sucursales ?? []
    if (!s.length) return [19.49, -99.2]
    return [s.reduce((a, x) => a + num(x.lat), 0) / s.length, s.reduce((a, x) => a + num(x.lng), 0) / s.length]
  }, [data?.sucursales])

  if (cargando && !data) return <Cargando texto="Cargando rutas y capa vial…" />
  if (error && !data) return <ErrorCaja mensaje={error} onReintentar={recargar} />
  if (!data) return null

  const parametros = data.parametros ?? null
  const perdida = num(parametros?.perdida_arranque_seg ?? PARAMETROS_DEFECTO.perdida_arranque_seg)
  const semActivos = data.semaforos.filter((s) => s.activo).length
  const escActivas = data.escuelas.filter((e) => e.activo).length
  const totalGuardadas = data.rutas.reduce((a, r) => a + num(r.estimaciones_guardadas), 0)

  const abrirSemaforo = (s: Semaforo | null, lat?: number, lng?: number) => {
    setAlta(null)
    setFormSem(
      s
        ? {
            id: s.id, cruce: s.cruce, lat: String(s.lat), lng: String(s.lng), ciclo: String(s.ciclo_seg), rojo: String(s.rojo_seg),
            activo: s.activo, aproximada: false,
          }
        : {
            id: null, cruce: '', lat: coord(lat ?? centro[0]), lng: coord(lng ?? centro[1]), ciclo: '90', rojo: '45', activo: true,
            aproximada: lat == null || lng == null,
          },
    )
  }
  const abrirEscuela = (e: Escuela | null, lat?: number, lng?: number) => {
    setAlta(null)
    setFormEsc(
      e
        ? {
            id: e.id, nombre: e.nombre, nivel: e.nivel, lat: String(e.lat), lng: String(e.lng), radio: String(e.radio_m),
            velocidad: String(e.velocidad_kmh), congestion: String(e.congestion_min),
            horarios: (e.horarios ?? []).map(([a, b]) => [hhmm(a), hhmm(b)] as [string, string]), activo: e.activo, dias: e.dias ?? [],
            aproximada: false,
          }
        : {
            id: null, nombre: '', nivel: 'primaria', lat: coord(lat ?? centro[0]), lng: coord(lng ?? centro[1]), radio: '150',
            velocidad: '20', congestion: '2', horarios: [['07:30', '08:30'], ['13:00', '14:00']], activo: true, dias: [1, 2, 3, 4, 5],
            aproximada: lat == null || lng == null,
          },
    )
  }

  async function recalcular() {
    setRecalculando(true)
    setErrorAccion(null)
    try {
      await ejecutar(() => api.recalcularEtas())
    } catch (e) {
      setErrorAccion({ donde: 'general', texto: `No se pudieron recalcular las ETAs: ${mensaje(e)}` })
    } finally {
      setRecalculando(false)
    }
  }

  async function conmutar(id: string, donde: 'semaforos' | 'escuelas', fn: () => Promise<CapaVial>) {
    setConmutando((c) => [...c, id])
    setErrorAccion(null)
    try {
      await ejecutar(fn)
    } catch (e) {
      setErrorAccion({ donde, texto: `No se pudo cambiar el estado: ${mensaje(e)}` })
    } finally {
      setConmutando((c) => c.filter((x) => x !== id))
    }
  }
  const conmutarSemaforo = (s: Semaforo) =>
    conmutar(s.id, 'semaforos', () =>
      api.guardarSemaforo({ id: s.id, cruce: s.cruce, lat: s.lat, lng: s.lng, ciclo_seg: s.ciclo_seg, rojo_seg: s.rojo_seg, activo: !s.activo }),
    )
  const conmutarEscuela = (e: Escuela) =>
    conmutar(e.id, 'escuelas', () =>
      api.guardarEscuela({
        id: e.id, nombre: e.nombre, lat: e.lat, lng: e.lng, nivel: e.nivel, radio_m: e.radio_m, velocidad_kmh: num(e.velocidad_kmh),
        horarios: e.horarios, congestion_min: num(e.congestion_min), activo: !e.activo,
      }),
    )

  /** Acción de un modal: limpia el error de página y, si sale bien, cierra el modal. */
  const desdeModal = (cerrar: () => void): Ejecutar => async (fn) => {
    setErrorAccion(null)
    await ejecutar(fn)
    cerrar()
  }

  const seleccionarRuta = (id: string, desde: 'tarjeta' | 'mapa') => {
    const nueva = id === rutaSel ? null : id
    setRutaSel(nueva)
    if (!nueva) return
    if (desde === 'tarjeta') llevarAVista(mapaRef.current)
    else llevarAVista(document.getElementById(`rts-ruta-${id}`))
  }

  const marcadores = data.sucursales.map((s) => ({ id: s.id, lat: num(s.lat), lng: num(s.lng), etiqueta: s.nombre, tipo: s.tipo }))
  const lineas = data.rutas
    .filter((r) => (r.geometria ?? []).length >= 2)
    .map((r) => ({
      id: r.id,
      puntos: r.geometria,
      estilo: (r.estado === 'en_ruta' ? 'activa' : 'programada') as 'activa' | 'programada',
      seleccionada: r.id === rutaSel,
      etiqueta: r.unidad ? `${r.nombre} · ${r.unidad}` : r.nombre,
      flecha: true,
    }))
  const capaSemaforos = data.semaforos.map((s) => ({
    id: s.id, lat: num(s.lat), lng: num(s.lng), cruce: s.cruce, activo: s.activo, destacado: formSem?.id === s.id,
  }))
  const capaEscuelas = data.escuelas.map((e) => ({
    id: e.id, lat: num(e.lat), lng: num(e.lng), nombre: e.nombre, radio_m: num(e.radio_m), activo: e.activo, destacado: formEsc?.id === e.id,
  }))

  return (
    <div className="rts">
      <EncabezadoPagina
        titulo="Rutas y capa vial"
        subtitulo={
          alm.sb
            ? 'La llegada estimada suma la espera en semáforos y la baja de velocidad en zonas escolares en horario; cada cálculo se guarda en Supabase.'
            : 'La llegada estimada suma la espera en semáforos y la baja de velocidad en zonas escolares en horario; cada cálculo se guarda en la base local del navegador (mismo SQL que Supabase).'
        }
        acciones={
          <Boton icono={<RefreshCw size={16} aria-hidden />} cargando={recalculando} onClick={recalcular}>
            Recalcular y guardar ETAs
          </Boton>
        }
      />

      {/* Aviso flotante: región viva siempre montada para que el lector de pantalla lo anuncie. */}
      <div className="rts-avisos" role="status" aria-live="polite">
        {aviso && (
          <div className="rts-ok" key={aviso.n}>
            <CheckCircle2 size={18} aria-hidden />
            <span>{aviso.texto}</span>
            <button type="button" className="rts-ok-cerrar" aria-label="Cerrar aviso" onClick={() => setAviso(null)}>
              <X size={16} aria-hidden />
            </button>
          </div>
        )}
      </div>

      {error && <ErrorCaja mensaje={`No se pudo actualizar la capa vial: ${error}`} onReintentar={recargar} />}
      {cargando && (
        <p className="rts-actualizando" role="status">
          <Loader2 size={16} className="rc-girar" aria-hidden /> Actualizando capa vial…
        </p>
      )}
      {errorAccion?.donde === 'general' && <ErrorCaja mensaje={errorAccion.texto} />}

      <div className="rc-kpis rts-kpis">
        <Kpi titulo="Rutas" valor={data.rutas.length} icono={<RouteIcon size={16} aria-hidden />} detalle={`${data.rutas.filter((r) => r.estado === 'en_ruta').length} en ruta`} />
        <Kpi titulo="Semáforos activos" valor={semActivos} icono={<TrafficCone size={16} aria-hidden />} detalle={`de ${data.semaforos.length} registrados`} />
        <Kpi titulo="Escuelas activas" valor={escActivas} icono={<School size={16} aria-hidden />} detalle={`de ${data.escuelas.length} registradas`} />
        <Kpi titulo="Estimaciones guardadas" valor={totalGuardadas} icono={<Database size={16} aria-hidden />} detalle={`historial ${alm.en}`} destacado />
      </div>

      {/* ---------------- Rutas ---------------- */}
      <section className="rts-seccion" aria-labelledby="rts-rutas-titulo">
        <div className="rts-seccion-cab">
          <h2 id="rts-rutas-titulo"><RouteIcon size={18} aria-hidden /> Rutas y llegada estimada</h2>
          <EtiquetaDemo>Ubicaciones de ejemplo, no oficiales</EtiquetaDemo>
        </div>
        {data.rutas.length === 0 ? (
          <Tarjeta><Vacio titulo="Sin rutas" texto="Despacha un traspaso para generar una ruta con su llegada estimada." icono={<RouteIcon aria-hidden />} /></Tarjeta>
        ) : (
          <div className="rts-rutas">
            {data.rutas.map((r) => (
              <TarjetaRuta
                key={r.id}
                ruta={r}
                version={version}
                seleccionada={r.id === rutaSel}
                onSeleccionar={() => seleccionarRuta(r.id, 'tarjeta')}
              />
            ))}
          </div>
        )}
      </section>

      {/* ---------------- Mapa + parámetros ---------------- */}
      <div className="rts-mapa-par">
        <Tarjeta
          titulo="Mapa de la capa vial"
          icono={<MapPin size={18} aria-hidden />}
          subtitulo="Clic en un semáforo o escuela para editarlo. Clic en una ruta para resaltarla."
          acciones={
            <>
              <Boton
                variante={alta === 'semaforo' ? 'primario' : 'secundario'}
                tam="sm"
                aria-pressed={alta === 'semaforo'}
                aria-label="Agregar semáforo con clic en el mapa"
                icono={<Plus size={14} aria-hidden />}
                onClick={() => setAlta(alta === 'semaforo' ? null : 'semaforo')}
              >
                Semáforo
              </Boton>
              <Boton
                variante={alta === 'escuela' ? 'primario' : 'secundario'}
                tam="sm"
                aria-pressed={alta === 'escuela'}
                aria-label="Agregar escuela con clic en el mapa"
                icono={<Plus size={14} aria-hidden />}
                onClick={() => setAlta(alta === 'escuela' ? null : 'escuela')}
              >
                Escuela
              </Boton>
            </>
          }
        >
          <div className="rc-pila">
            <div role="status" aria-live="polite">
              {alta && (
                <div className="rts-alta">
                  <Crosshair size={18} aria-hidden />
                  <span>
                    Haz clic en el mapa donde está {alta === 'semaforo' ? 'el semáforo' : 'la escuela'}.
                  </span>
                  <span className="rts-alta-acciones">
                    <Boton
                      variante="fantasma"
                      tam="sm"
                      icono={<Pencil size={14} aria-hidden />}
                      onClick={() => (alta === 'semaforo' ? abrirSemaforo(null) : abrirEscuela(null))}
                    >
                      Escribir coordenadas
                    </Boton>
                    <Boton variante="fantasma" tam="sm" icono={<X size={14} aria-hidden />} onClick={() => setAlta(null)}>
                      Cancelar
                    </Boton>
                  </span>
                </div>
              )}
            </div>
            <div ref={mapaRef} className={`rts-mapa ${alta ? 'rts-mapa--alta' : ''}`}>
              <MapaEsquematico
                alto="min(440px, 70vh)"
                marcadores={marcadores}
                lineas={lineas}
                semaforos={capaSemaforos}
                escuelas={capaEscuelas}
                seleccion={rutaSel}
                ariaLabel="Mapa esquemático de rutas, semáforos y zonas escolares (demo)"
                onSeleccionar={(id, tipo) => {
                  if (tipo === 'semaforo') {
                    const s = data.semaforos.find((x) => x.id === id)
                    if (s) abrirSemaforo(s)
                  } else if (tipo === 'escuela') {
                    const e = data.escuelas.find((x) => x.id === id)
                    if (e) abrirEscuela(e)
                  } else if (tipo === 'linea') {
                    seleccionarRuta(id, 'mapa')
                  }
                }}
                onClickMapa={
                  alta
                    ? (lat, lng) => (alta === 'semaforo' ? abrirSemaforo(null, lat, lng) : abrirEscuela(null, lat, lng))
                    : undefined
                }
              />
            </div>
            <div className="rts-leyenda" aria-label="Leyenda del mapa" role="group">
              <span><TrafficCone size={14} aria-hidden /> Semáforo</span>
              <span><School size={14} aria-hidden /> Zona escolar (radio)</span>
              <span><i className="rts-ley-linea rts-ley-linea--continua" aria-hidden /> Línea continua: en ruta</span>
              <span><i className="rts-ley-linea rts-ley-linea--punteada" aria-hidden /> Línea punteada: programada</span>
              <span><i className="rts-ley-linea rts-ley-linea--sel" aria-hidden /> Ruta seleccionada</span>
              <EtiquetaDemo>Ubicaciones de ejemplo, no oficiales</EtiquetaDemo>
            </div>
          </div>
        </Tarjeta>

        <ParametrosModelo key={JSON.stringify(parametros)} parametros={parametros} onGuardar={desdeModal(nada)} />
      </div>

      {/* ---------------- Semáforos ---------------- */}
      <Tarjeta
        titulo="Semáforos"
        icono={<TrafficCone size={18} aria-hidden />}
        subtitulo={<>Espera promedio = rojo² ÷ (2·ciclo) + (rojo ÷ ciclo) · pérdida de arranque ({dec(perdida)} s). <EtiquetaDemo>Datos de ejemplo</EtiquetaDemo></>}
        acciones={<Boton tam="sm" icono={<Plus size={14} aria-hidden />} onClick={() => abrirSemaforo(null)}>Agregar semáforo</Boton>}
        sinCuerpo
      >
        {errorAccion?.donde === 'semaforos' && <div className="rts-error-tabla"><ErrorCaja mensaje={errorAccion.texto} /></div>}
        {data.semaforos.length === 0 ? (
          <Vacio titulo="Sin semáforos" texto="Agrega uno con «+ Semáforo» en el mapa." icono={<TrafficCone aria-hidden />} />
        ) : (
          <div className="rc-tabla-envoltura">
            <table className="rc-tabla rts-tabla">
              <caption className="sr-only">Semáforos registrados {alm.en}</caption>
              <thead>
                <tr>
                  <th scope="col">Cruce</th>
                  <th scope="col" className="rc-num">Ciclo (s)</th>
                  <th scope="col" className="rc-num">Rojo (s)</th>
                  <th scope="col" className="rc-num">Espera prom.</th>
                  <th scope="col">Estado</th>
                  <th scope="col"><span className="sr-only">Acciones</span></th>
                </tr>
              </thead>
              <tbody>
                {data.semaforos.map((s) => (
                  <tr key={s.id} className={s.activo ? '' : 'rts-inactivo'}>
                    <td><strong>{s.cruce}</strong></td>
                    <td className="rc-num">{s.ciclo_seg}</td>
                    <td className="rc-num">{s.rojo_seg}</td>
                    <td className="rc-num">{dec(esperaPromedio(num(s.rojo_seg), num(s.ciclo_seg), perdida))} s</td>
                    <td>
                      <Interruptor
                        activo={s.activo}
                        etiqueta={`el semáforo ${s.cruce}`}
                        cargando={conmutando.includes(s.id)}
                        onCambiar={() => void conmutarSemaforo(s)}
                      />
                    </td>
                    <td>
                      <div className="rts-acciones-fila">
                        <Boton variante="fantasma" tam="sm" icono={<Pencil size={14} aria-hidden />} aria-label={`Editar semáforo ${s.cruce}`} onClick={() => abrirSemaforo(s)}>
                          <span className="rts-btn-texto">Editar</span>
                        </Boton>
                        <Boton variante="peligro" tam="sm" icono={<Trash2 size={14} aria-hidden />} aria-label={`Eliminar semáforo ${s.cruce}`} onClick={() => setBorrado({ tipo: 'semaforo', id: s.id, nombre: s.cruce })}>
                          <span className="rts-btn-texto">Eliminar</span>
                        </Boton>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Tarjeta>

      {/* ---------------- Escuelas ---------------- */}
      <Tarjeta
        titulo="Escuelas (zonas escolares)"
        icono={<School size={18} aria-hidden />}
        subtitulo={<>Dentro del radio y en horario de entrada/salida el camión baja a la velocidad de zona y suma congestión. <EtiquetaDemo>Datos de ejemplo</EtiquetaDemo></>}
        acciones={<Boton tam="sm" icono={<Plus size={14} aria-hidden />} onClick={() => abrirEscuela(null)}>Agregar escuela</Boton>}
        sinCuerpo
      >
        {errorAccion?.donde === 'escuelas' && <div className="rts-error-tabla"><ErrorCaja mensaje={errorAccion.texto} /></div>}
        {data.escuelas.length === 0 ? (
          <Vacio titulo="Sin escuelas" texto="Agrega una con «+ Escuela» en el mapa." icono={<School aria-hidden />} />
        ) : (
          <div className="rc-tabla-envoltura">
            <table className="rc-tabla rts-tabla">
              <caption className="sr-only">Escuelas registradas {alm.en}</caption>
              <thead>
                <tr>
                  <th scope="col">Nombre</th>
                  <th scope="col" className="rts-col-opc">Nivel</th>
                  <th scope="col" className="rc-num">Radio (m)</th>
                  <th scope="col" className="rc-num rts-col-opc">Velocidad (km/h)</th>
                  <th scope="col">Horarios</th>
                  <th scope="col" className="rc-num">Congestión</th>
                  <th scope="col">Estado</th>
                  <th scope="col"><span className="sr-only">Acciones</span></th>
                </tr>
              </thead>
              <tbody>
                {data.escuelas.map((e) => (
                  <tr key={e.id} className={e.activo ? '' : 'rts-inactivo'}>
                    <td><strong>{e.nombre}</strong></td>
                    <td className="rts-col-opc">{capitalizar(e.nivel)}</td>
                    <td className="rc-num">{e.radio_m}</td>
                    <td className="rc-num rts-col-opc">{dec(num(e.velocidad_kmh))}</td>
                    <td>
                      <div className="rts-horarios">
                        {(e.horarios ?? []).length === 0 && <span className="rc-muted">Sin horario</span>}
                        {(e.horarios ?? []).map(([a, b], i) => (
                          <Chip key={i} tono="neutro" icono={<Clock aria-hidden />}>{hhmm(a)}–{hhmm(b)}</Chip>
                        ))}
                        <small className="rc-muted">{etiquetaDias(e.dias)}</small>
                      </div>
                    </td>
                    <td className="rc-num">{fmtMin(num(e.congestion_min))}</td>
                    <td>
                      <Interruptor
                        activo={e.activo}
                        femenino
                        etiqueta={`la escuela ${e.nombre}`}
                        cargando={conmutando.includes(e.id)}
                        onCambiar={() => void conmutarEscuela(e)}
                      />
                    </td>
                    <td>
                      <div className="rts-acciones-fila">
                        <Boton variante="fantasma" tam="sm" icono={<Pencil size={14} aria-hidden />} aria-label={`Editar escuela ${e.nombre}`} onClick={() => abrirEscuela(e)}>
                          <span className="rts-btn-texto">Editar</span>
                        </Boton>
                        <Boton variante="peligro" tam="sm" icono={<Trash2 size={14} aria-hidden />} aria-label={`Eliminar escuela ${e.nombre}`} onClick={() => setBorrado({ tipo: 'escuela', id: e.id, nombre: e.nombre })}>
                          <span className="rts-btn-texto">Eliminar</span>
                        </Boton>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Tarjeta>

      {formSem && (
        <ModalSemaforo
          inicial={formSem}
          perdida={perdida}
          onCerrar={() => setFormSem(null)}
          onGuardar={desdeModal(() => setFormSem(null))}
          onEliminar={(id, nombre) => {
            setFormSem(null)
            setBorrado({ tipo: 'semaforo', id, nombre })
          }}
        />
      )}
      {formEsc && (
        <ModalEscuela
          inicial={formEsc}
          onCerrar={() => setFormEsc(null)}
          onGuardar={desdeModal(() => setFormEsc(null))}
          onEliminar={(id, nombre) => {
            setFormEsc(null)
            setBorrado({ tipo: 'escuela', id, nombre })
          }}
        />
      )}
      {borrado && (
        <ModalBorrado
          borrado={borrado}
          onCerrar={() => setBorrado(null)}
          onEliminar={desdeModal(() => setBorrado(null))}
        />
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Tarjeta de ruta + simulador                                         */
/* ------------------------------------------------------------------ */

function TarjetaRuta({
  ruta, version, seleccionada, onSeleccionar,
}: { ruta: RutaVial; version: number; seleccionada: boolean; onSeleccionar: () => void }) {
  const alm = useAlmacen()
  const est = ESTADO_RUTA[ruta.estado] ?? ESTADO_RUTA.programada
  const n = num(ruta.estimaciones_guardadas)
  return (
    <article id={`rts-ruta-${ruta.id}`} className={`rc-tarjeta rts-ruta ${seleccionada ? 'rts-ruta--sel' : ''}`} aria-label={`Ruta ${ruta.nombre}`}>
      <header className="rts-ruta-cab">
        <div className="rts-ruta-titulo">
          <h3>{ruta.nombre}</h3>
          <div className="rts-ruta-meta">
            <Chip tono={est.tono} icono={est.icono}>{est.texto}</Chip>
            <span className="rts-unidad">
              <Truck size={14} aria-hidden />
              {ruta.unidad ? (
                <>
                  <Link to={`/flota/${encodeURIComponent(ruta.unidad)}`} className="rc-folio rts-unidad-link" aria-label={`Ver unidad ${ruta.unidad} y su carga`}>
                    {ruta.unidad}
                  </Link>
                  {ruta.unidad_tipo && <span className="rc-muted"> · {ruta.unidad_tipo === 'camion' ? 'Camión' : 'Camioneta'}</span>}
                </>
              ) : (
                <span className="rc-muted">Sin unidad</span>
              )}
            </span>
          </div>
        </div>
        <Boton
          variante={seleccionada ? 'primario' : 'secundario'}
          tam="sm"
          aria-pressed={seleccionada}
          icono={<MapPin size={14} aria-hidden />}
          onClick={onSeleccionar}
        >
          {seleccionada ? 'Resaltada' : 'Ver en mapa'}
        </Boton>
      </header>
      <div className="rts-ruta-cuerpo">
        <DesgloseEta estimacion={ruta.estimacion} />
        <p className="rts-guardadas">
          <Database size={14} aria-hidden />
          <span><strong>{n}</strong> {n === 1 ? 'estimación guardada' : 'estimaciones guardadas'} {alm.en}</span>
        </p>
        <Simulador ruta={ruta} version={version} />
      </div>
    </article>
  )
}

function Simulador({ ruta, version }: { ruta: RutaVial; version: number }) {
  const alm = useAlmacen()
  const [valor, setValor] = useState(() => proximoHabil('07:45'))
  const [res, setRes] = useState<{ e: Estimacion; version: number; valor: string } | null>(null)
  const [anuncio, setAnuncio] = useState('')
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const turno = useRef(0)
  const idCampo = `rts-sim-${ruta.id}`

  async function simular(v = valor) {
    const iso = deInputLocal(v)
    if (!iso) {
      setError('Elige fecha y hora de salida.')
      return
    }
    const mio = ++turno.current
    const guardada = ruta.estimacion
    setCargando(true)
    setError(null)
    try {
      const e = await api.simularEstimacion(ruta.id, iso)
      if (mio !== turno.current) return
      setRes({ e, version, valor: v })
      const d = guardada ? num(e.min_total) - num(guardada.min_total) : null
      setAnuncio(`Llegada simulada ${fmtHora(e.eta)}${d == null ? '' : `, ${textoDiferencia(d)}`}. No se guarda.`)
    } catch (e) {
      if (mio === turno.current) setError(mensaje(e))
    } finally {
      if (mio === turno.current) setCargando(false)
    }
  }
  const atajo = (h: string) => {
    const v = conHora(valor, h)
    setValor(v)
    void simular(v)
  }
  const onSubmit = (ev: FormEvent) => {
    ev.preventDefault()
    void simular()
  }

  const g = ruta.estimacion
  const s = res?.e ?? null
  const capaCambio = res != null && res.version !== version
  const horaCambio = res != null && res.valor !== valor
  const delta = s && g ? num(s.min_total) - num(g.min_total) : null

  return (
    <div className="rts-sim">
      <form className="rts-sim-form" onSubmit={onSubmit}>
        <label htmlFor={idCampo} className="rts-sim-etiqueta">
          <FlaskConical size={15} aria-hidden /> ¿Y si sale a…?
        </label>
        <div className="rts-sim-fila">
          <input
            id={idCampo}
            type="datetime-local"
            className="rc-input"
            value={valor}
            onChange={(e) => setValor(e.target.value)}
            aria-describedby={`${idCampo}-nota`}
          />
          <Boton type="submit" variante="secundario" cargando={cargando}>Simular</Boton>
        </div>
        <div className="rts-sim-atajos" role="group" aria-label="Atajos de hora de salida">
          <Boton tam="sm" variante="fantasma" disabled={cargando} icono={<School size={14} aria-hidden />} onClick={() => atajo('07:45')}>07:45 (entrada escolar)</Boton>
          <Boton tam="sm" variante="fantasma" disabled={cargando} icono={<Clock size={14} aria-hidden />} onClick={() => atajo('10:30')}>10:30</Boton>
          <Boton tam="sm" variante="fantasma" disabled={cargando} icono={<School size={14} aria-hidden />} onClick={() => atajo('14:00')}>14:00 (salida)</Boton>
        </div>
        <p id={`${idCampo}-nota`} className="rts-sim-nota">
          Vista previa: la simulación no se guarda {alm.en}. Hora de Ciudad de México.
        </p>
      </form>

      {error && <ErrorCaja mensaje={error} />}

      <p className="sr-only" aria-live="polite">{anuncio}</p>

      {s && (
        <div className={`rts-sim-res ${capaCambio || horaCambio ? 'rts-sim-res--viejo' : ''}`}>
          {(capaCambio || horaCambio) && (
            <p className="rts-sim-aviso">
              <AlertTriangle size={14} aria-hidden />
              <span>
                {capaCambio
                  ? 'La capa vial cambió; vuelve a simular para ver el dato actualizado.'
                  : 'Cambiaste la hora de salida; pulsa «Simular» para actualizar.'}
              </span>
            </p>
          )}
          <dl className="rts-comp">
            <div>
              <dt>Simulada <span className="rts-comp-nota">(no guardada)</span></dt>
              <dd>
                <strong>{fmtHora(s.eta)}</strong>
                <span className="rc-muted"> · sale {fmtFechaHora(s.salida)} · {fmtMin(num(s.min_total))}</span>
              </dd>
            </div>
            <div>
              <dt>Guardada</dt>
              <dd>
                {g ? (
                  <>
                    <strong>{fmtHora(g.eta)}</strong>
                    <span className="rc-muted"> · sale {fmtFechaHora(g.salida)} · {fmtMin(num(g.min_total))}</span>
                  </>
                ) : (
                  <span className="rc-muted">Sin estimación guardada</span>
                )}
              </dd>
            </div>
          </dl>
          {delta != null && <Diferencia delta={delta} />}
          <div className="rts-sim-desglose">
            <DesgloseEta estimacion={s} compacto titulo="Simulada" />
          </div>
          {g && (
            <p className="rts-sim-detalle rc-muted">
              Escuelas en horario: {num(s.n_escuelas_en_horario)} (+{dec(num(s.min_escuelas))} min) vs {num(g.n_escuelas_en_horario)} (+{dec(num(g.min_escuelas))} min)
              {' · '}Semáforos: +{dec(num(s.min_semaforos))} vs +{dec(num(g.min_semaforos))} min
            </p>
          )}
        </div>
      )}
    </div>
  )
}

function Diferencia({ delta }: { delta: number }) {
  const r = Math.round(delta * 10) / 10
  if (Math.abs(r) < 0.1) {
    return <p className="rts-dif"><Equal size={16} aria-hidden /> Mismo tiempo de trayecto que la guardada</p>
  }
  const mas = r > 0
  return (
    <p className={`rts-dif ${mas ? 'rts-dif--mas' : 'rts-dif--menos'}`}>
      {mas ? <TrendingUp size={16} aria-hidden /> : <TrendingDown size={16} aria-hidden />}
      <strong>{mas ? '+' : '−'}{dec(Math.abs(r))} min</strong> de trayecto {mas ? 'más' : 'menos'} que la guardada
    </p>
  )
}

/* ------------------------------------------------------------------ */
/* Interruptor activo / inactivo                                       */
/* ------------------------------------------------------------------ */

function Interruptor({
  activo, etiqueta, cargando, onCambiar, femenino = false,
}: { activo: boolean; etiqueta: string; cargando?: boolean; onCambiar: () => void; femenino?: boolean }) {
  const texto = activo ? (femenino ? 'Activa' : 'Activo') : (femenino ? 'Inactiva' : 'Inactivo')
  return (
    <button
      type="button"
      role="switch"
      aria-checked={activo}
      aria-label={`Considerar ${etiqueta} en la llegada estimada`}
      aria-busy={cargando || undefined}
      disabled={cargando}
      className={`rts-switch ${activo ? 'rts-switch--on' : ''}`}
      onClick={onCambiar}
    >
      <span className="rts-switch-pista" aria-hidden><span className="rts-switch-bola" /></span>
      <span className="rts-switch-texto" aria-hidden>
        {cargando ? <Loader2 size={14} className="rc-girar" /> : activo ? <CheckCircle2 size={14} /> : <X size={14} />}
        {texto}
      </span>
    </button>
  )
}

/* ------------------------------------------------------------------ */
/* Modales                                                             */
/* ------------------------------------------------------------------ */

type Errores = Record<string, string>
/** Error del campo (sin role: el resumen del formulario es el único que se anuncia) o la ayuda normal. */
const ayudaO = (err: Errores, k: string, ayuda?: ReactNode) => (err[k] ? <span className="rts-err">{err[k]}</span> : ayuda)

function ResumenErrores({ err }: { err: Errores }) {
  const n = Object.keys(err).length
  if (!n) return null
  return (
    <p className="rts-resumen" role="alert">
      <AlertTriangle size={16} aria-hidden />
      <span>{n === 1 ? 'Revisa el campo marcado.' : `Revisa los ${n} campos marcados.`}</span>
    </p>
  )
}

function AvisoAproximada() {
  return (
    <p className="rc-aviso rts-aproximada">
      <Crosshair size={16} aria-hidden />
      <span>Coordenadas del centro del mapa; ajústalas antes de guardar (o cierra y haz clic en el mapa).</span>
    </p>
  )
}

function validarCoords(lat: string, lng: string, err: Errores) {
  const la = Number(lat)
  const ln = Number(lng)
  if (lat.trim() === '' || !Number.isFinite(la) || la < -90 || la > 90) err.lat = 'Latitud entre −90 y 90.'
  if (lng.trim() === '' || !Number.isFinite(ln) || ln < -180 || ln > 180) err.lng = 'Longitud entre −180 y 180.'
  return { lat: la, lng: ln }
}

function ModalSemaforo({
  inicial, perdida, onCerrar, onGuardar, onEliminar,
}: {
  inicial: FormSemaforo; perdida: number; onCerrar: () => void; onGuardar: Ejecutar
  onEliminar: (id: string, nombre: string) => void
}) {
  const alm = useAlmacen()
  const [f, setF] = useState(inicial)
  const [err, setErr] = useState<Errores>({})
  const [guardando, setGuardando] = useState(false)
  const [errorApi, setErrorApi] = useState<string | null>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const set = <K extends keyof FormSemaforo>(k: K, v: FormSemaforo[K]) => setF((x) => ({ ...x, [k]: v }))

  const ciclo = Number(f.ciclo)
  const rojo = Number(f.rojo)
  const espera = Number.isFinite(ciclo) && Number.isFinite(rojo) && ciclo > 0 && rojo >= 0 && rojo < ciclo ? esperaPromedio(rojo, ciclo, perdida) : null
  const aproximada = inicial.aproximada && f.lat === inicial.lat && f.lng === inicial.lng

  async function guardar(ev: FormEvent) {
    ev.preventDefault()
    if (guardando) return
    const e: Errores = {}
    if (!f.cruce.trim()) e.cruce = 'Escribe el nombre del cruce.'
    const { lat, lng } = validarCoords(f.lat, f.lng, e)
    if (!Number.isInteger(ciclo) || ciclo < 20 || ciclo > 300) e.ciclo = 'El ciclo debe ser un entero entre 20 y 300 s.'
    if (!Number.isInteger(rojo) || rojo < 0) e.rojo = 'El rojo debe ser un entero de 0 s o más.'
    else if (Number.isFinite(ciclo) && rojo >= ciclo) e.rojo = 'El rojo debe ser menor que el ciclo.'
    setErr(e)
    if (Object.keys(e).length) {
      enfocarPrimerError(formRef.current)
      return
    }
    setGuardando(true)
    setErrorApi(null)
    try {
      await onGuardar(() =>
        api.guardarSemaforo({ id: f.id, cruce: f.cruce.trim(), lat, lng, ciclo_seg: ciclo, rojo_seg: rojo, activo: f.activo }),
      )
    } catch (x) {
      setErrorApi(mensaje(x))
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Modal
      abierto
      titulo={f.id ? 'Editar semáforo' : 'Nuevo semáforo'}
      onCerrar={guardando ? nada : onCerrar}
      pie={
        <>
          {f.id && (
            <Boton variante="peligro" className="rts-pie-izq" disabled={guardando} icono={<Trash2 size={16} aria-hidden />} onClick={() => onEliminar(f.id!, f.cruce)}>
              Eliminar
            </Boton>
          )}
          <Boton variante="secundario" disabled={guardando} onClick={onCerrar}>Cancelar</Boton>
          <Boton type="submit" form="rts-form-semaforo" cargando={guardando}>{alm.boton}</Boton>
        </>
      }
    >
      <form id="rts-form-semaforo" ref={formRef} className="rc-pila" onSubmit={guardar} noValidate>
        {errorApi && <ErrorCaja mensaje={errorApi} />}
        <ResumenErrores err={err} />
        <Campo etiqueta="Cruce" ayuda={ayudaO(err, 'cruce', 'Ej. Av. Gustavo Baz y Mario Colín')}>
          <input value={f.cruce} onChange={(e) => set('cruce', e.target.value)} aria-invalid={!!err.cruce} autoFocus required maxLength={120} />
        </Campo>
        {aproximada && <AvisoAproximada />}
        <div className="rc-form-grid">
          <Campo etiqueta="Latitud" ayuda={ayudaO(err, 'lat')}>
            <input inputMode="decimal" value={f.lat} onChange={(e) => set('lat', e.target.value)} aria-invalid={!!err.lat} />
          </Campo>
          <Campo etiqueta="Longitud" ayuda={ayudaO(err, 'lng')}>
            <input inputMode="decimal" value={f.lng} onChange={(e) => set('lng', e.target.value)} aria-invalid={!!err.lng} />
          </Campo>
          <Campo etiqueta="Ciclo (s)" ayuda={ayudaO(err, 'ciclo', 'Duración completa: 20 a 300 s')}>
            <input type="number" min={20} max={300} step={1} value={f.ciclo} onChange={(e) => set('ciclo', e.target.value)} aria-invalid={!!err.ciclo} />
          </Campo>
          <Campo etiqueta="Rojo (s)" ayuda={ayudaO(err, 'rojo', 'Menor que el ciclo')}>
            <input type="number" min={0} max={299} step={1} value={f.rojo} onChange={(e) => set('rojo', e.target.value)} aria-invalid={!!err.rojo} />
          </Campo>
        </div>
        <label className="rts-check">
          <input type="checkbox" checked={f.activo} onChange={(e) => set('activo', e.target.checked)} />
          <span>Activo (se considera en la llegada estimada)</span>
        </label>
        <p className="rc-aviso">
          <TrafficCone size={16} aria-hidden />
          <span>
            Espera promedio calculada:{' '}
            <strong>{espera == null ? '—' : `${dec(espera)} s`}</strong>{' '}
            (incluye {dec(perdida)} s de frenado/arranque al tocar rojo).
          </span>
        </p>
        <EtiquetaDemo>Ubicaciones de ejemplo, no oficiales</EtiquetaDemo>
      </form>
    </Modal>
  )
}

function ModalEscuela({
  inicial, onCerrar, onGuardar, onEliminar,
}: {
  inicial: FormEscuela; onCerrar: () => void; onGuardar: Ejecutar; onEliminar: (id: string, nombre: string) => void
}) {
  const alm = useAlmacen()
  const [f, setF] = useState(inicial)
  const [err, setErr] = useState<Errores>({})
  const [guardando, setGuardando] = useState(false)
  const [errorApi, setErrorApi] = useState<string | null>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const set = <K extends keyof FormEscuela>(k: K, v: FormEscuela[K]) => setF((x) => ({ ...x, [k]: v }))
  const niveles = NIVELES.includes(f.nivel) ? NIVELES : [f.nivel, ...NIVELES]
  const aproximada = inicial.aproximada && f.lat === inicial.lat && f.lng === inicial.lng

  /** Los errores de horario van por índice: al agregar o quitar ventanas se limpian para no quedar en la fila equivocada. */
  const limpiarErroresHorario = () =>
    setErr((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !/^h\d+$/.test(k))))
  const setHorario = (i: number, j: 0 | 1, v: string) =>
    setF((x) => ({ ...x, horarios: x.horarios.map((h, k) => (k === i ? (j === 0 ? [v, h[1]] : [h[0], v]) : h)) as [string, string][] }))
  const quitarHorario = (i: number) => {
    limpiarErroresHorario()
    setF((x) => ({ ...x, horarios: x.horarios.filter((_, k) => k !== i) }))
  }
  const agregarHorario = () => {
    limpiarErroresHorario()
    setF((x) => ({ ...x, horarios: [...x.horarios, ['16:00', '17:00']] }))
  }

  async function guardar(ev: FormEvent) {
    ev.preventDefault()
    if (guardando) return
    const e: Errores = {}
    if (!f.nombre.trim()) e.nombre = 'Escribe el nombre de la escuela.'
    const { lat, lng } = validarCoords(f.lat, f.lng, e)
    const radio = Number(f.radio)
    const vel = Number(f.velocidad)
    const cong = Number(f.congestion)
    if (!Number.isInteger(radio) || radio < 20 || radio > 1000) e.radio = 'Radio entero entre 20 y 1000 m.'
    if (!Number.isFinite(vel) || vel <= 0 || vel > 80) e.velocidad = 'Velocidad mayor a 0 y hasta 80 km/h.'
    if (!Number.isFinite(cong) || cong < 0 || cong > 60 || f.congestion.trim() === '') e.congestion = 'Congestión entre 0 y 60 min.'
    f.horarios.forEach(([a, b], i) => {
      if (!/^\d{2}:\d{2}/.test(a) || !/^\d{2}:\d{2}/.test(b)) e[`h${i}`] = 'Completa inicio y fin.'
      else if (a >= b) e[`h${i}`] = 'El inicio debe ser antes del fin.'
    })
    setErr(e)
    if (Object.keys(e).length) {
      enfocarPrimerError(formRef.current)
      return
    }
    setGuardando(true)
    setErrorApi(null)
    try {
      await onGuardar(() =>
        api.guardarEscuela({
          id: f.id, nombre: f.nombre.trim(), lat, lng, nivel: f.nivel, radio_m: radio, velocidad_kmh: vel,
          horarios: f.horarios.map(([a, b]) => [hhmm(a), hhmm(b)] as [string, string]), congestion_min: cong, activo: f.activo,
        }),
      )
    } catch (x) {
      setErrorApi(mensaje(x))
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Modal
      abierto
      titulo={f.id ? 'Editar escuela' : 'Nueva escuela'}
      onCerrar={guardando ? nada : onCerrar}
      pie={
        <>
          {f.id && (
            <Boton variante="peligro" className="rts-pie-izq" disabled={guardando} icono={<Trash2 size={16} aria-hidden />} onClick={() => onEliminar(f.id!, f.nombre)}>
              Eliminar
            </Boton>
          )}
          <Boton variante="secundario" disabled={guardando} onClick={onCerrar}>Cancelar</Boton>
          <Boton type="submit" form="rts-form-escuela" cargando={guardando}>{alm.boton}</Boton>
        </>
      }
    >
      <form id="rts-form-escuela" ref={formRef} className="rc-pila" onSubmit={guardar} noValidate>
        {errorApi && <ErrorCaja mensaje={errorApi} />}
        <ResumenErrores err={err} />
        {aproximada && <AvisoAproximada />}
        <div className="rc-form-grid">
          <Campo etiqueta="Nombre" ayuda={ayudaO(err, 'nombre')}>
            <input value={f.nombre} onChange={(e) => set('nombre', e.target.value)} aria-invalid={!!err.nombre} autoFocus required maxLength={120} />
          </Campo>
          <Campo etiqueta="Nivel">
            <select value={f.nivel} onChange={(e) => set('nivel', e.target.value)}>
              {niveles.map((n) => <option key={n} value={n}>{capitalizar(n)}</option>)}
            </select>
          </Campo>
          <Campo etiqueta="Latitud" ayuda={ayudaO(err, 'lat')}>
            <input inputMode="decimal" value={f.lat} onChange={(e) => set('lat', e.target.value)} aria-invalid={!!err.lat} />
          </Campo>
          <Campo etiqueta="Longitud" ayuda={ayudaO(err, 'lng')}>
            <input inputMode="decimal" value={f.lng} onChange={(e) => set('lng', e.target.value)} aria-invalid={!!err.lng} />
          </Campo>
          <Campo etiqueta="Radio de zona (m)" ayuda={ayudaO(err, 'radio', '20 a 1000 m')}>
            <input type="number" min={20} max={1000} step={10} value={f.radio} onChange={(e) => set('radio', e.target.value)} aria-invalid={!!err.radio} />
          </Campo>
          <Campo etiqueta="Velocidad en zona (km/h)" ayuda={ayudaO(err, 'velocidad', 'En horario escolar')}>
            <input type="number" min={1} max={80} step={1} value={f.velocidad} onChange={(e) => set('velocidad', e.target.value)} aria-invalid={!!err.velocidad} />
          </Campo>
          <Campo etiqueta="Congestión extra (min)" ayuda={ayudaO(err, 'congestion', 'Por padres y transporte escolar')}>
            <input type="number" min={0} max={60} step={0.5} value={f.congestion} onChange={(e) => set('congestion', e.target.value)} aria-invalid={!!err.congestion} />
          </Campo>
        </div>

        <fieldset className="rts-horarios-editor">
          <legend>Horarios de entrada y salida <span className="rc-muted">· {etiquetaDias(f.dias)}</span></legend>
          {f.horarios.length === 0 && <p className="rc-muted rts-sin-horario">Sin horarios: la escuela no afectará la llegada estimada.</p>}
          {f.horarios.map(([a, b], i) => {
            const idErr = `rts-err-h${i}`
            const e = err[`h${i}`]
            return (
              <div key={i} className="rts-horario-fila">
                <input type="time" className="rc-input" value={a} onChange={(ev) => setHorario(i, 0, ev.target.value)} aria-label={`Inicio del horario ${i + 1}`} aria-invalid={!!e} aria-describedby={e ? idErr : undefined} />
                <span aria-hidden>–</span>
                <input type="time" className="rc-input" value={b} onChange={(ev) => setHorario(i, 1, ev.target.value)} aria-label={`Fin del horario ${i + 1}`} aria-invalid={!!e} aria-describedby={e ? idErr : undefined} />
                <Boton variante="fantasma" tam="sm" aria-label={`Quitar horario ${i + 1}`} icono={<X size={14} aria-hidden />} onClick={() => quitarHorario(i)} />
                {e && <span id={idErr} className="rts-err rts-horario-err">{e}</span>}
              </div>
            )
          })}
          <div>
            <Boton variante="secundario" tam="sm" icono={<Plus size={14} aria-hidden />} onClick={agregarHorario}>Agregar horario</Boton>
          </div>
        </fieldset>

        <label className="rts-check">
          <input type="checkbox" checked={f.activo} onChange={(e) => set('activo', e.target.checked)} />
          <span>Activa (se considera en la llegada estimada)</span>
        </label>
        <EtiquetaDemo>Ubicaciones de ejemplo, no oficiales</EtiquetaDemo>
      </form>
    </Modal>
  )
}

function ModalBorrado({ borrado, onCerrar, onEliminar }: { borrado: NonNullable<Borrado>; onCerrar: () => void; onEliminar: Ejecutar }) {
  const alm = useAlmacen()
  const [borrando, setBorrando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const que = borrado.tipo === 'semaforo' ? 'el semáforo' : 'la escuela'
  async function confirmar() {
    if (borrando) return
    setBorrando(true)
    setError(null)
    try {
      await onEliminar(() => (borrado.tipo === 'semaforo' ? api.eliminarSemaforo(borrado.id) : api.eliminarEscuela(borrado.id)))
    } catch (e) {
      setError(mensaje(e))
    } finally {
      setBorrando(false)
    }
  }
  return (
    <Modal
      abierto
      titulo={borrado.tipo === 'semaforo' ? 'Eliminar semáforo' : 'Eliminar escuela'}
      onCerrar={borrando ? nada : onCerrar}
      pie={
        <>
          <Boton variante="secundario" disabled={borrando} onClick={onCerrar} autoFocus>Cancelar</Boton>
          <Boton variante="peligro" icono={<Trash2 size={16} aria-hidden />} cargando={borrando} onClick={confirmar}>Eliminar</Boton>
        </>
      }
    >
      <div className="rc-pila">
        {error && <ErrorCaja mensaje={error} />}
        <p>
          ¿Eliminar {que} <strong>«{borrado.nombre}»</strong>? Se borra {alm.de} y las llegadas estimadas de todas las rutas se
          recalculan sin {borrado.tipo === 'semaforo' ? 'él' : 'ella'}. No se puede deshacer.
        </p>
      </div>
    </Modal>
  )
}

/* ------------------------------------------------------------------ */
/* Parámetros del modelo                                               */
/* ------------------------------------------------------------------ */

function ParametrosModelo({ parametros, onGuardar }: { parametros: ParametrosEta | null; onGuardar: Ejecutar }) {
  const alm = useAlmacen()
  const base = parametros ?? { ...PARAMETROS_DEFECTO, espacio_id: '' }
  const [f, setF] = useState({
    velocidad_camion_kmh: String(num(base.velocidad_camion_kmh)),
    velocidad_camioneta_kmh: String(num(base.velocidad_camioneta_kmh)),
    radio_semaforo_m: String(num(base.radio_semaforo_m)),
    perdida_arranque_seg: String(num(base.perdida_arranque_seg)),
    factor_rodeo: String(num(base.factor_rodeo)),
  })
  const [err, setErr] = useState<Errores>({})
  const [guardando, setGuardando] = useState(false)
  const [errorApi, setErrorApi] = useState<string | null>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }))

  async function guardar(ev: FormEvent) {
    ev.preventDefault()
    if (guardando) return
    const v = {
      velocidad_camion_kmh: Number(f.velocidad_camion_kmh),
      velocidad_camioneta_kmh: Number(f.velocidad_camioneta_kmh),
      radio_semaforo_m: Number(f.radio_semaforo_m),
      perdida_arranque_seg: Number(f.perdida_arranque_seg),
      factor_rodeo: Number(f.factor_rodeo),
    }
    const vacio = (k: keyof typeof f) => f[k].trim() === ''
    const e: Errores = {}
    if (vacio('velocidad_camion_kmh') || !(v.velocidad_camion_kmh > 0 && v.velocidad_camion_kmh <= 120)) e.velocidad_camion_kmh = 'Entre 1 y 120 km/h.'
    if (vacio('velocidad_camioneta_kmh') || !(v.velocidad_camioneta_kmh > 0 && v.velocidad_camioneta_kmh <= 120)) e.velocidad_camioneta_kmh = 'Entre 1 y 120 km/h.'
    if (vacio('radio_semaforo_m') || !(v.radio_semaforo_m > 0 && v.radio_semaforo_m <= 500)) e.radio_semaforo_m = 'Entre 1 y 500 m.'
    if (vacio('perdida_arranque_seg') || !(v.perdida_arranque_seg >= 0 && v.perdida_arranque_seg <= 120)) e.perdida_arranque_seg = 'Entre 0 y 120 s.'
    if (vacio('factor_rodeo') || !(v.factor_rodeo >= 1 && v.factor_rodeo <= 3)) e.factor_rodeo = 'Entre 1 y 3.'
    setErr(e)
    if (Object.keys(e).length) {
      enfocarPrimerError(formRef.current)
      return
    }
    setGuardando(true)
    setErrorApi(null)
    try {
      await onGuardar(() => api.guardarParametrosEta(v))
    } catch (x) {
      setErrorApi(mensaje(x))
    } finally {
      // Siempre se libera: si los parámetros no cambian, la tarjeta no se vuelve a montar.
      setGuardando(false)
    }
  }

  return (
    <Tarjeta
      titulo="Parámetros del modelo"
      icono={<SlidersHorizontal size={18} aria-hidden />}
      subtitulo={`ETA = distancia × factor de rodeo ÷ velocidad base + espera en semáforos + zonas escolares en horario. Se guardan ${alm.en} (parametros_eta) y recalculan todas las ETAs.`}
      className="rts-parametros"
    >
      <form ref={formRef} className="rc-pila" onSubmit={guardar} noValidate>
        {errorApi && <ErrorCaja mensaje={errorApi} />}
        <ResumenErrores err={err} />
        <div className="rts-param-grid">
          <Campo etiqueta="Velocidad camión (km/h)" ayuda={ayudaO(err, 'velocidad_camion_kmh', 'Promedio urbano sin semáforos')}>
            <input type="number" min={1} max={120} step={0.5} value={f.velocidad_camion_kmh} onChange={(e) => set('velocidad_camion_kmh', e.target.value)} aria-invalid={!!err.velocidad_camion_kmh} />
          </Campo>
          <Campo etiqueta="Velocidad camioneta (km/h)" ayuda={ayudaO(err, 'velocidad_camioneta_kmh')}>
            <input type="number" min={1} max={120} step={0.5} value={f.velocidad_camioneta_kmh} onChange={(e) => set('velocidad_camioneta_kmh', e.target.value)} aria-invalid={!!err.velocidad_camioneta_kmh} />
          </Campo>
          <Campo etiqueta="Radio de detección de semáforo (m)" ayuda={ayudaO(err, 'radio_semaforo_m', 'Distancia a la ruta para contarlo')}>
            <input type="number" min={1} max={500} step={1} value={f.radio_semaforo_m} onChange={(e) => set('radio_semaforo_m', e.target.value)} aria-invalid={!!err.radio_semaforo_m} />
          </Campo>
          <Campo etiqueta="Pérdida por frenado/arranque (s)" ayuda={ayudaO(err, 'perdida_arranque_seg')}>
            <input type="number" min={0} max={120} step={0.5} value={f.perdida_arranque_seg} onChange={(e) => set('perdida_arranque_seg', e.target.value)} aria-invalid={!!err.perdida_arranque_seg} />
          </Campo>
          <Campo etiqueta="Factor de rodeo" ayuda={ayudaO(err, 'factor_rodeo', 'Calles vs. línea recta (1 a 3)')}>
            <input type="number" min={1} max={3} step={0.05} value={f.factor_rodeo} onChange={(e) => set('factor_rodeo', e.target.value)} aria-invalid={!!err.factor_rodeo} />
          </Campo>
        </div>
        <div>
          <Boton type="submit" cargando={guardando} icono={<Database size={16} aria-hidden />}>Guardar parámetros</Boton>
        </div>
        {!parametros && <p className="rts-sim-nota">Aún no hay parámetros guardados; se muestran los valores por defecto.</p>}
      </form>
    </Tarjeta>
  )
}
