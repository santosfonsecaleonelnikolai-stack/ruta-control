// Flota y rutas (#/flota): tarjetas de unidad + mapa esquemático (demo) con selección sincronizada.
// La llegada estimada viene de Supabase (privado.estimar → estimaciones, vía capa_vial): considera semáforos y
// zonas escolares en horario. Aquí no se recalcula nada en el navegador; solo se muestra lo guardado.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowRight, CalendarClock, CheckCircle2, ChevronDown, ChevronRight, ChevronUp, Clock, MapPin, Package, RotateCcw,
  Route, School, TrafficCone, Truck, User, Van, Weight,
} from 'lucide-react'
import {
  api, type EstadoRuta, type Estimacion, type Flota as DatosFlota, type Punto, type Ruta, type Traspaso, type UnidadFlota,
} from '../lib/api'
import { etiquetaUnidad, fmtHora, fmtKg } from '../lib/format'
import { useCarga } from '../lib/useCarga'
import { useSesion } from '../lib/session'
import { RequiereDemo, RequiereRol } from '../components/Guardas'
import MapaEsquematico, {
  type CapaEscuela, type CapaSemaforo, type LineaMapa, type MarcadorMapa,
} from '../components/MapaEsquematico'
import DesgloseEta from '../components/DesgloseEta'
import {
  Boton, Cargando, Chip, EncabezadoPagina, ErrorCaja, EtiquetaDemo, UnidadChip, Vacio,
} from '../components/ui'
import './Flota.css'

type Filtro = 'todas' | 'en_ruta' | 'programada'
const FILTROS: { id: Filtro; etiqueta: string }[] = [
  { id: 'todas', etiqueta: 'Todas' },
  { id: 'en_ruta', etiqueta: 'En ruta' },
  { id: 'programada', etiqueta: 'Programadas' },
]
const SELECCION_INICIAL = 'T-08'

/** Datos de la pantalla: flota + estimaciones guardadas por ruta (capa_vial) + espacio con el que se cargaron. */
interface DatosPantalla extends DatosFlota {
  estimaciones: Record<string, Estimacion>
  espacio: string | undefined
}

const coincide = (u: UnidadFlota, f: Filtro) => f === 'todas' || u.estado === f || u.ruta?.estado === f
const nombreTipo = (u: UnidadFlota) => (u.tipo === 'camion' ? 'Camión' : 'Camioneta')
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const masMin = (m: unknown) => `+${num(m).toLocaleString('es-MX', { maximumFractionDigits: 1 })} min`
const rutaViva = (r: Ruta | null | undefined): r is Ruta => !!r && r.estado !== 'completada'
const textoTraspaso = (t: Traspaso) => `${t.folio} · ${t.cantidad} ${t.presentacion}`

// ---------- Geometría simple (equirectangular, suficiente para el Valle de México) ----------
interface Trazo { geo: Punto[]; xy: [number, number][]; acum: number[]; total: number; lat0: number }
const M_POR_GRADO = 111_320

function aXY([lat, lng]: Punto, lat0: number): [number, number] {
  return [lng * M_POR_GRADO * Math.cos((lat0 * Math.PI) / 180), lat * M_POR_GRADO]
}

function geometriaDe(ruta: Ruta): Punto[] {
  const g = (ruta.geometria ?? []).filter((p) => Array.isArray(p) && p.length >= 2).map((p) => [Number(p[0]), Number(p[1])] as Punto)
  if (g.length >= 2) return g
  return (ruta.paradas ?? []).map((p) => [Number(p.lat), Number(p.lng)] as Punto)
}

function trazoDe(ruta: Ruta): Trazo | null {
  const geo = geometriaDe(ruta)
  if (geo.length < 2) return null
  const lat0 = geo[0][0]
  const xy = geo.map((p) => aXY(p, lat0))
  const acum = [0]
  for (let i = 1; i < xy.length; i++) acum.push(acum[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]))
  return { geo, xy, acum, total: acum[acum.length - 1], lat0 }
}

/** Recorrido acumulado (m) hasta la proyección de un punto sobre el trazo. */
function recorridoHasta(t: Trazo, p: Punto): number {
  const [px, py] = aXY(p, t.lat0)
  let mejor = { d: Infinity, a: 0 }
  for (let i = 0; i < t.xy.length - 1; i++) {
    const [ax, ay] = t.xy[i]
    const [bx, by] = t.xy[i + 1]
    const dx = bx - ax
    const dy = by - ay
    const l2 = dx * dx + dy * dy
    const k = l2 ? clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1) : 0
    const d = Math.hypot(px - (ax + k * dx), py - (ay + k * dy))
    if (d < mejor.d) mejor = { d, a: t.acum[i] + k * Math.sqrt(l2) }
  }
  return mejor.a
}

function puntoEn(t: Trazo, a: number): Punto {
  const obj = clamp(a, 0, t.total)
  for (let i = 0; i < t.acum.length - 1; i++) {
    if (obj <= t.acum[i + 1] || i === t.acum.length - 2) {
      const seg = t.acum[i + 1] - t.acum[i]
      const k = seg ? (obj - t.acum[i]) / seg : 0
      const [la, lo] = t.geo[i]
      const [lb, lob] = t.geo[i + 1]
      return [la + (lb - la) * k, lo + (lob - lo) * k]
    }
  }
  return t.geo[t.geo.length - 1]
}

/**
 * Posición SIMULADA (demo) de una unidad con ruta en curso: dentro del tramo entre la última parada completada y la
 * siguiente pendiente, avanzando con la fracción de tiempo transcurrida entre la salida y la llegada estimada.
 * Antes de la salida queda en el origen.
 */
function posicionSimulada(ruta: Ruta, ahora: number): Punto | null {
  const t = trazoDe(ruta)
  if (!t) return null
  const salida = ruta.salida ? Date.parse(ruta.salida) : NaN
  if (Number.isFinite(salida) && ahora < salida) return t.geo[0]
  const paradas = ruta.paradas ?? []
  const proy = paradas.map((p) => recorridoHasta(t, [Number(p.lat), Number(p.lng)]))
  let lo = 0
  paradas.forEach((p, i) => {
    if (p.completada) lo = Math.max(lo, proy[i])
  })
  let hi = t.total
  paradas.forEach((p, i) => {
    if (!p.completada && proy[i] > lo) hi = Math.min(hi, proy[i])
  })
  if (hi <= lo) hi = t.total
  if (hi <= lo) return puntoEn(t, lo)
  const eta = ruta.eta ? Date.parse(ruta.eta) : NaN
  const k = Number.isFinite(salida) && Number.isFinite(eta) && eta > salida ? clamp((ahora - salida) / (eta - salida), 0, 1) : 0.5
  const margen = (hi - lo) * 0.12
  return puntoEn(t, lo + margen + k * (hi - lo - 2 * margen))
}

// ---------- Ids de elementos del mapa ----------
const idLinea = (codigo: string) => `linea:${codigo}`
const idUnidad = (codigo: string) => `unidad:${codigo}`
const idParada = (codigo: string, i: number) => `parada:${codigo}:${i}`
const PREFIJO_SUC = 'suc:'
function codigoDesdeId(id: string): string | null {
  const [tipo, codigo] = id.split(':')
  return ['linea', 'unidad', 'parada'].includes(tipo) && codigo ? codigo : null
}

// ---------- Piezas visuales ----------
function IconoUnidad({ u, size = 22 }: { u: UnidadFlota; size?: number }) {
  return u.tipo === 'camion' ? <Truck size={size} aria-hidden /> : <Van size={size} aria-hidden />
}

function EstadoRutaChip({ estado }: { estado: EstadoRuta }) {
  if (estado === 'en_ruta') return <Chip tono="suave" icono={<Truck aria-hidden />}>En ruta</Chip>
  if (estado === 'programada') return <Chip tono="alerta" icono={<CalendarClock aria-hidden />}>Programada</Chip>
  return <Chip tono="oscuro" icono={<CheckCircle2 aria-hidden />}>Completada</Chip>
}

function Avance({ ruta }: { ruta: Ruta }) {
  const total = Number(ruta.paradas_total) || 0
  const hechas = Number(ruta.paradas_completadas) || 0
  const pct = total ? Math.round((hechas / total) * 100) : 0
  const texto = `${hechas} de ${plural(total, 'parada', 'paradas')}`
  return (
    <div className="flt-avance">
      <span className="flt-dato"><MapPin size={15} aria-hidden />{texto}</span>
      <div className="flt-barra" role="progressbar" aria-label={`Avance de la ruta: ${texto}`}
        aria-valuemin={0} aria-valuemax={total} aria-valuenow={hechas}>
        <span style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

function TarjetaUnidad({
  u, est, seleccionada, onSeleccionar, refEl,
}: {
  u: UnidadFlota; est: Estimacion | null; seleccionada: boolean; onSeleccionar: () => void
  refEl: (el: HTMLLIElement | null) => void
}) {
  const capacidad = Number(u.capacidad_kg) || 0
  const carga = Number(u.carga_kg) || 0
  const pctCarga = capacidad ? Math.min(100, Math.round((carga / capacidad) * 100)) : 0
  const completada = u.ruta?.estado === 'completada'
  const llegada = completada ? null : (u.ruta?.eta ?? u.traspaso_activo?.eta_estimada ?? null)
  const programada = u.ruta?.estado === 'programada'
  const asignada = !!u.ruta || !!u.traspaso_activo
  const t = u.traspaso_activo
  return (
    <li ref={refEl} className={`flt-tarjeta ${seleccionada ? 'flt-tarjeta--sel' : ''}`} data-codigo={u.codigo}>
      <div className="flt-tarjeta-cab">
        <span className="flt-icono"><IconoUnidad u={u} /></span>
        {/* El botón cubre toda la tarjeta (::after); su nombre accesible es corto: tipo, código y placa. */}
        <button type="button" className="flt-tarjeta-btn" aria-pressed={seleccionada} onClick={onSeleccionar}>
          <strong>{nombreTipo(u)} {u.codigo}</strong>
          <span className="rc-muted">{u.placa ?? u.descripcion ?? ''}</span>
        </button>
        <UnidadChip estado={u.estado} />
      </div>

      <div className="flt-datos">
        <span className="flt-dato flt-dato--ruta">
          <Route size={15} aria-hidden />
          {u.ruta ? u.ruta.nombre : <span className="rc-muted">Sin ruta asignada</span>}
        </span>
        <span className="flt-dato">
          <User size={15} aria-hidden />
          {u.chofer ? u.chofer.nombre : <span className="rc-muted">Sin chofer</span>}
        </span>
        {u.ruta && <Avance ruta={u.ruta} />}
        {completada ? (
          <span className="flt-dato flt-dato--ok">
            <CheckCircle2 size={15} aria-hidden />
            Ruta completada
          </span>
        ) : llegada ? (
          <span className="flt-dato">
            <Clock size={15} aria-hidden />
            <span>
              {programada && u.ruta?.salida ? <>Sale {fmtHora(u.ruta.salida)} · </> : null}
              Llegada <strong className="flt-hora">{fmtHora(llegada)}</strong>
            </span>
          </span>
        ) : null}
        {est && !completada && (
          <span className="flt-dato flt-dato--eta">
            <TrafficCone size={15} aria-hidden />
            <span>
              {masMin(est.min_semaforos)} semáforos · {masMin(est.min_escuelas)} escuelas
            </span>
          </span>
        )}
        {asignada && (
          <span className="flt-dato">
            <Weight size={15} aria-hidden />
            <span>
              Carga {fmtKg(carga)} / {fmtKg(capacidad)} <span className="rc-muted">({pctCarga}%)</span>
            </span>
          </span>
        )}
        {t && (
          <span className="flt-dato">
            <Package size={15} aria-hidden />
            <span>
              <span className="rc-folio">{t.folio}</span> · {t.cantidad} {t.presentacion}
              <ArrowRight size={13} aria-hidden className="flt-flecha" />
              <span className="sr-only">destino </span>
              {t.destino}
            </span>
          </span>
        )}
      </div>

      <div className="flt-tarjeta-pie">
        {t && (
          <Link to={`/traspasos?folio=${encodeURIComponent(t.folio)}`} className="flt-detalle flt-detalle--sec"
            aria-label={`Ver traspaso ${t.folio}`}>
            Ver traspaso
          </Link>
        )}
        <Link to={`/flota/${encodeURIComponent(u.codigo)}`} className="flt-detalle"
          aria-label={`Ver detalle de ${nombreTipo(u).toLowerCase()} ${u.codigo}`}>
          Ver detalle <ChevronRight size={16} aria-hidden />
        </Link>
      </div>
    </li>
  )
}

function Leyenda({ capas }: { capas: boolean }) {
  return (
    <div className="flt-leyenda">
      <strong>Rutas</strong>
      <ul aria-label="Leyenda del mapa">
        <li><span className="flt-trazo flt-trazo--activa" aria-hidden />Ruta activa</li>
        <li><span className="flt-trazo flt-trazo--programada" aria-hidden />Programada</li>
        <li><span className="flt-trazo flt-trazo--sel" aria-hidden />Seleccionada</li>
        {capas && <li className="flt-ico-vial"><TrafficCone size={14} aria-hidden />Semáforo</li>}
        {capas && <li className="flt-ico-vial"><School size={14} aria-hidden />Zona escolar</li>}
      </ul>
      <EtiquetaDemo>Posiciones simuladas</EtiquetaDemo>
    </div>
  )
}

// ---------- Pantalla ----------
export default function Flota() {
  return (
    <RequiereDemo>
      <RequiereRol rol="operador">
        <FlotaContenido />
      </RequiereRol>
    </RequiereDemo>
  )
}

function FlotaContenido() {
  const { sesion } = useSesion()
  const espacio = sesion?.espacio_id
  const { data, error, cargando, recargar } = useCarga<DatosPantalla>(async () => {
    // La capa vial trae la última estimación guardada de cada ruta; si falla, la flota se muestra igual.
    const [f, vial] = await Promise.all([api.flota(), api.capaVial().catch(() => null)])
    const estimaciones: Record<string, Estimacion> = {}
    for (const r of vial?.rutas ?? []) if (r.estimacion) estimaciones[r.id] = r.estimacion
    return { ...f, estimaciones, espacio }
  }, [espacio])
  // Datos de otro espacio (recarga o reinicio de la demo en curso): no se muestran.
  const vigente = data && data.espacio === espacio ? data : null

  const [params, setParams] = useSearchParams()
  const [filtro, setFiltro] = useState<Filtro>('todas')
  const [capas, setCapas] = useState(false)
  const [fichaAbierta, setFichaAbierta] = useState(true)
  const [ahora, setAhora] = useState(() => Date.now())
  const listaRef = useRef<HTMLUListElement | null>(null)
  const tarjetas = useRef(new Map<string, HTMLLIElement>())
  const idFicha = useId()
  const idFichaCuerpo = useId()

  // La posición simulada avanza con el reloj.
  useEffect(() => {
    const t = window.setInterval(() => setAhora(Date.now()), 30_000)
    return () => window.clearInterval(t)
  }, [])

  const unidades = useMemo(() => vigente?.unidades ?? [], [vigente])
  const filtradas = useMemo(() => unidades.filter((u) => coincide(u, filtro)), [unidades, filtro])
  const enUrl = params.get('unidad')
  const pedida = enUrl ?? SELECCION_INICIAL
  const sel = filtradas.find((u) => u.codigo === pedida) ?? filtradas[0] ?? null
  const estDe = useCallback(
    (u: UnidadFlota | null) => (u && rutaViva(u.ruta) ? vigente?.estimaciones[u.ruta.id] ?? null : null),
    [vigente],
  )
  const estSel = estDe(sel)

  const seleccionar = useCallback((codigo: string) => {
    setParams((p) => {
      const n = new URLSearchParams(p)
      n.set('unidad', codigo)
      return n
    }, { replace: true })
  }, [setParams])

  // La URL sigue a la selección efectiva (p. ej. si un filtro oculta la unidad pedida).
  useEffect(() => {
    if (sel && sel.codigo !== enUrl) seleccionar(sel.codigo)
  }, [sel, enUrl, seleccionar])

  // Selección sincronizada: al cambiar (desde el mapa, la URL o un filtro) la tarjeta queda a la vista en su lista.
  const codigoSel = sel?.codigo ?? null
  useEffect(() => {
    if (!codigoSel) return
    const cont = listaRef.current
    const el = tarjetas.current.get(codigoSel)
    if (!cont || !el) return
    const c = cont.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    const behavior: ScrollBehavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    let top = 0
    let left = 0
    if (r.top < c.top) top = r.top - c.top - 8
    else if (r.bottom > c.bottom) top = r.bottom - c.bottom + 8
    if (r.left < c.left) left = r.left - c.left - 8
    else if (r.right > c.right) left = r.right - c.right + 8
    if (top || left) cont.scrollBy({ top, left, behavior })
  }, [codigoSel, filtradas])

  // Ids estables: las paradas de TODAS las rutas visibles se emiten siempre; la selección solo cambia
  // destacado/seleccionada, así el mapa no pierde el zoom del usuario al cambiar de tarjeta.
  const { lineas, marcadores } = useMemo(() => {
    const lineas: LineaMapa[] = []
    const paradas: MarcadorMapa[] = []
    const marcadores: MarcadorMapa[] = []
    const destinosSel = new Set<string>()
    const sucIds = new Set((vigente?.sucursales ?? []).map((s) => s.id))
    for (const u of filtradas) {
      if (!rutaViva(u.ruta)) continue // las rutas completadas no se dibujan
      const esSel = u.codigo === codigoSel
      const puntos = geometriaDe(u.ruta)
      if (puntos.length >= 2) {
        lineas.push({
          id: idLinea(u.codigo),
          puntos,
          estilo: u.ruta.estado === 'en_ruta' ? 'activa' : 'programada',
          seleccionada: esSel,
          flecha: esSel,
          etiqueta: `${u.ruta.nombre} · ${u.codigo}`,
        })
      }
      u.ruta.paradas.forEach((p, i) => {
        if (p.sucursal_id && sucIds.has(p.sucursal_id)) {
          if (esSel && !p.completada) destinosSel.add(p.sucursal_id)
          return
        }
        paradas.push({
          id: idParada(u.codigo, i), lat: Number(p.lat), lng: Number(p.lng), tipo: 'parada',
          etiqueta: esSel ? `${i + 1}. ${p.nombre}` : `${p.nombre} (${u.codigo})`,
          completado: p.completada, destacado: esSel && !p.completada,
        })
      })
    }
    marcadores.push(...paradas)
    for (const s of vigente?.sucursales ?? []) {
      marcadores.push({
        id: `${PREFIJO_SUC}${s.id}`, lat: Number(s.lat), lng: Number(s.lng), tipo: s.tipo, etiqueta: s.nombre,
        destacado: destinosSel.has(s.id),
      })
    }
    // Unidades al final para que se dibujen encima. Solo las que tienen la ruta en curso.
    for (const u of filtradas) {
      if (!u.ruta || u.ruta.estado !== 'en_ruta') continue
      const pos = posicionSimulada(u.ruta, ahora)
      if (!pos) continue
      marcadores.push({
        id: idUnidad(u.codigo), lat: pos[0], lng: pos[1], tipo: 'unidad',
        etiqueta: `${u.codigo} (posición demo)`, destacado: u.codigo === codigoSel,
      })
    }
    return { lineas, marcadores }
  }, [filtradas, codigoSel, vigente, ahora])

  // Capas: se resaltan los semáforos y escuelas EN HORARIO que la estimación guardada de la ruta seleccionada sumó.
  const { semaforos, escuelas } = useMemo(() => {
    const semIds = new Set((estSel?.semaforos ?? []).map((s) => s.id))
    const escIds = new Set((estSel?.escuelas ?? []).filter((e) => e.en_horario).map((e) => e.id))
    const semaforos: CapaSemaforo[] = (vigente?.semaforos ?? []).map((s) => ({
      id: s.id, lat: Number(s.lat), lng: Number(s.lng), cruce: s.cruce, activo: s.activo, destacado: semIds.has(s.id),
    }))
    const escuelas: CapaEscuela[] = (vigente?.escuelas ?? []).map((e) => ({
      id: e.id, lat: Number(e.lat), lng: Number(e.lng), nombre: e.nombre, radio_m: Number(e.radio_m) || 150,
      activo: e.activo, destacado: escIds.has(e.id),
    }))
    return { semaforos, escuelas }
  }, [vigente, estSel])

  const onSeleccionarMapa = useCallback((id: string, tipo: 'marcador' | 'linea' | 'semaforo' | 'escuela') => {
    if (tipo !== 'marcador' && tipo !== 'linea') return
    if (id.startsWith(PREFIJO_SUC)) {
      // Sucursal: la unidad que va hacia ella (parada pendiente) o, si no, la que lleva un traspaso a ese destino.
      const sid = id.slice(PREFIJO_SUC.length)
      const porParada = filtradas.filter((u) => rutaViva(u.ruta) && u.ruta.paradas.some((p) => !p.completada && p.sucursal_id === sid))
      const cands = porParada.length ? porParada : filtradas.filter((u) => u.traspaso_activo?.destino_id === sid)
      const elegida = cands.find((u) => u.codigo === codigoSel) ?? cands[0]
      if (elegida) seleccionar(elegida.codigo)
      return
    }
    const codigo = codigoDesdeId(id)
    if (codigo) seleccionar(codigo)
  }, [filtradas, codigoSel, seleccionar])

  if (!vigente) {
    if (error) return <ErrorCaja mensaje={`No se pudo cargar la flota: ${error}`} onReintentar={recargar} />
    return <Cargando texto="Cargando flota…" />
  }

  const conteos: Record<Filtro, number> = {
    todas: unidades.length,
    en_ruta: unidades.filter((u) => coincide(u, 'en_ruta')).length,
    programada: unidades.filter((u) => coincide(u, 'programada')).length,
  }
  const rutaSel = sel?.ruta ?? null
  const completadaSel = rutaSel?.estado === 'completada'
  const llegadaSel = completadaSel ? null : (rutaSel?.eta ?? sel?.traspaso_activo?.eta_estimada ?? null)
  const trSel = sel?.traspaso_activo ?? null
  const siguiente = rutaViva(rutaSel) ? rutaSel.paradas.find((p) => !p.completada) ?? null : null
  const mostrarSiguiente = !!siguiente && (!trSel || siguiente.sucursal_id !== trSel.destino_id)
  const resumenSel = sel
    ? `Seleccionada ${nombreTipo(sel).toLowerCase()} ${sel.codigo}: ${rutaSel?.nombre ?? 'sin ruta'}, ` +
      `${completadaSel ? 'ruta completada' : rutaSel ? (rutaSel.estado === 'en_ruta' ? 'en ruta' : 'programada') : (etiquetaUnidad[sel.estado] ?? sel.estado).toLowerCase()}` +
      `${llegadaSel ? `, llegada ${fmtHora(llegadaSel)}` : ''}.`
    : ''

  return (
    <div className="flt">
      <EncabezadoPagina
        titulo="Flota y rutas"
        subtitulo="Selecciona una unidad para ver su ruta, avance y llegada estimada. La llegada considera semáforos y zonas escolares en horario."
        acciones={
          <>
            <Link to="/rutas" className="rc-btn rc-btn--secundario">
              <TrafficCone size={16} aria-hidden />
              Capa vial (semáforos y escuelas)
            </Link>
            <Boton variante="fantasma" icono={<RotateCcw size={16} aria-hidden />} cargando={cargando} onClick={() => void recargar()}>
              Actualizar
            </Boton>
          </>
        }
      />

      <div className="flt-barra-filtros">
        <p className="flt-conteo" aria-live="polite">
          <strong>{plural(filtradas.length, 'unidad', 'unidades')}</strong>
          {filtro !== 'todas' && <span className="rc-muted"> de {unidades.length}</span>}
        </p>
        <span className="flt-separador" aria-hidden />
        <div className="flt-filtros" role="group" aria-label="Filtrar unidades por estado">
          {FILTROS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`flt-filtro ${filtro === f.id ? 'flt-filtro--activo' : ''}`}
              aria-pressed={filtro === f.id}
              onClick={() => setFiltro(f.id)}
            >
              {f.etiqueta}
              <span className="flt-filtro-n">{conteos[f.id]}</span>
            </button>
          ))}
        </div>
      </div>

      {error && (
        <ErrorCaja mensaje={`No se pudo actualizar; se muestra la última información disponible. ${error}`} onReintentar={recargar} />
      )}

      <p className="sr-only" aria-live="polite">{resumenSel}</p>

      {unidades.length === 0 ? (
        <Vacio icono={<Truck size={28} aria-hidden />} titulo="Aún no hay unidades" texto="Reinicia la demo para cargar la flota de ejemplo." />
      ) : (
        <div className="flt-layout">
          <div className="flt-col-lista">
            {filtradas.length === 0 ? (
              <Vacio titulo="Sin unidades con este filtro" accion={<Boton variante="secundario" tam="sm" onClick={() => setFiltro('todas')}>Ver todas</Boton>} />
            ) : (
              <ul className="flt-lista" ref={listaRef} aria-label="Unidades de la flota">
                {filtradas.map((u) => (
                  <TarjetaUnidad
                    key={u.id}
                    u={u}
                    est={estDe(u)}
                    seleccionada={u.codigo === codigoSel}
                    onSeleccionar={() => seleccionar(u.codigo)}
                    refEl={(el) => {
                      if (el) tarjetas.current.set(u.codigo, el)
                      else tarjetas.current.delete(u.codigo)
                    }}
                  />
                ))}
              </ul>
            )}
          </div>

          <section className="rc-tarjeta flt-panel-mapa" aria-label="Mapa de rutas">
            <div className="flt-panel-cab">
              <h2>Mapa de rutas</h2>
              <label className="flt-check">
                <input type="checkbox" checked={capas} onChange={(e) => setCapas(e.target.checked)} />
                <span>
                  Mostrar semáforos y escuelas{' '}
                  <span className="rc-muted">
                    · {plural(vigente.semaforos.length, 'semáforo', 'semáforos')}, {plural(vigente.escuelas.length, 'escuela', 'escuelas')} (demo)
                  </span>
                </span>
              </label>
            </div>

            <div className="flt-mapa">
              <MapaEsquematico
                lineas={lineas}
                marcadores={marcadores}
                semaforos={capas ? semaforos : undefined}
                escuelas={capas ? escuelas : undefined}
                seleccion={sel ? idLinea(sel.codigo) : null}
                onSeleccionar={onSeleccionarMapa}
                alto="var(--flt-alto-mapa)"
                leyenda={<Leyenda capas={capas} />}
                ariaLabel="Mapa esquemático de las rutas de la flota (demo). Selecciona una ruta, parada, sucursal o unidad para ver su ficha."
              />

              {sel && (
                <section className={`flt-ficha ${fichaAbierta ? '' : 'flt-ficha--plegada'}`} aria-labelledby={idFicha}>
                  <div className="flt-ficha-cab">
                    <span className="flt-icono flt-icono--sel"><IconoUnidad u={sel} size={20} /></span>
                    <div className="flt-titulo">
                      <h3 id={idFicha}>{rutaSel?.nombre ?? 'Sin ruta asignada'}</h3>
                      <span className="rc-muted">{nombreTipo(sel)} {sel.codigo}{sel.chofer ? ` · ${sel.chofer.nombre}` : ''}</span>
                    </div>
                    {rutaSel ? <EstadoRutaChip estado={rutaSel.estado} /> : <UnidadChip estado={sel.estado} />}
                    <button
                      type="button"
                      className="flt-ficha-plegar"
                      aria-expanded={fichaAbierta}
                      aria-controls={idFichaCuerpo}
                      aria-label={fichaAbierta ? 'Ocultar detalles de la ficha' : 'Mostrar detalles de la ficha'}
                      onClick={() => setFichaAbierta((v) => !v)}
                    >
                      {fichaAbierta ? <ChevronUp size={18} aria-hidden /> : <ChevronDown size={18} aria-hidden />}
                    </button>
                  </div>
                  <div className="flt-ficha-cuerpo" id={idFichaCuerpo}>
                    {completadaSel ? (
                      <span className="flt-dato flt-dato--ok">
                        <CheckCircle2 size={15} aria-hidden />
                        <span>Ruta completada · {rutaSel?.paradas_completadas} de {plural(Number(rutaSel?.paradas_total) || 0, 'parada', 'paradas')}</span>
                      </span>
                    ) : estSel ? (
                      <>
                        <DesgloseEta estimacion={estSel} compacto titulo="Llegada estimada" />
                        <span className="flt-nota rc-muted">Considera semáforos y zonas escolares en horario (cálculo guardado).</span>
                      </>
                    ) : llegadaSel ? (
                      <span className="flt-dato">
                        <Clock size={15} aria-hidden />
                        <span>Llegada <strong className="flt-hora">{fmtHora(llegadaSel)}</strong></span>
                      </span>
                    ) : null}
                    {rutaSel?.estado === 'programada' && rutaSel.salida && (
                      <span className="flt-dato">
                        <CalendarClock size={15} aria-hidden />
                        <span>Sale {fmtHora(rutaSel.salida)}</span>
                      </span>
                    )}
                    {mostrarSiguiente && siguiente && (
                      <span className="flt-dato">
                        <MapPin size={15} aria-hidden />
                        <span>Siguiente: {siguiente.nombre}</span>
                      </span>
                    )}
                    {trSel && (
                      <span className="flt-dato">
                        <Package size={15} aria-hidden />
                        <span>
                          {textoTraspaso(trSel)}
                          <ArrowRight size={13} aria-hidden className="flt-flecha" />
                          <span className="sr-only">destino </span>
                          {trSel.destino}
                        </span>
                      </span>
                    )}
                    <div className="flt-ficha-pie">
                      <Link to={`/flota/${encodeURIComponent(sel.codigo)}`} className="flt-detalle">
                        Ver detalle de {sel.codigo} <ChevronRight size={16} aria-hidden />
                      </Link>
                      {rutaSel?.estado === 'en_ruta' && <EtiquetaDemo>Posición simulada</EtiquetaDemo>}
                    </div>
                  </div>
                </section>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
