// Portada pública (ruta /): explica en segundos qué hace Ruta Control. No requiere sesión.
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ArrowLeftRight, ArrowRight, Building2, ChartColumn, CircleCheckBig, ClipboardList, Clock, Database, HardDrive,
  Loader2, Lock, MapPin, Network, Package, Percent, Route, School, ShieldCheck, Smartphone, TrafficCone, Truck,
  UserCog, Users, Warehouse,
} from 'lucide-react'
import { api, type ChoferSesion, type Punto, type Rol, type Vitrina } from '../lib/api'
import { fmtNum, fmtPct } from '../lib/format'
import { useCarga } from '../lib/useCarga'
import { useSesion } from '../lib/session'
import { Boton, Cargando, Chip, ErrorCaja, EstadoChip, EtiquetaDemo, Kpi } from '../components/ui'
import MapaEsquematico, { type LineaMapa, type MarcadorMapa } from '../components/MapaEsquematico'
import './Inicio.css'

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))
const FOLIO_EJEMPLO = 'TR-024'
const UNIDAD_EJEMPLO = 'T-08'
const CHOFER_EJEMPLO = 'Carlos Méndez'

/** Zona de la portada desde la que se lanzó la acción (para mostrar el error ahí mismo). */
type Zona = 'hero' | 'pasos' | 'datos' | 'accesos'

/** A dónde lleva un botón: rol necesario y ruta. `clave` identifica el botón que muestra el spinner. */
interface Destino { clave: string; rol: Rol; ruta: string; descripcion: string }

const destinoTraspaso = (folio: string): Destino => ({
  clave: `traspaso:${folio}`,
  rol: 'operador',
  ruta: `/traspasos?folio=${encodeURIComponent(folio)}`,
  descripcion: `el traspaso ${folio}`,
})
const DESTINO_EJEMPLO = destinoTraspaso(FOLIO_EJEMPLO)
const DESTINO_CAMION: Destino = {
  clave: 'camion', rol: 'operador', ruta: `/flota/${UNIDAD_EJEMPLO}`, descripcion: `el camión ${UNIDAD_EJEMPLO}`,
}
const DESTINO_CHOFER: Destino = { clave: 'chofer', rol: 'chofer', ruta: '/chofer', descripcion: 'la vista del chofer' }

/** Chofer de la unidad de ejemplo. `unidad` llega como lista separada por comas (string_agg). */
function elegirChofer(choferes: ChoferSesion[] = []) {
  return (
    choferes.find((c) => (c.unidad ?? '').split(',').map((u) => u.trim()).includes(UNIDAD_EJEMPLO))
    ?? choferes.find((c) => c.nombre === CHOFER_EJEMPLO)
    ?? choferes[0]
  )
}

const ACCESOS: { ruta: string; rol: Rol; icono: typeof Truck; titulo: string; texto: string }[] = [
  { ruta: '/flota', rol: 'operador', icono: Truck, titulo: 'Flota', texto: 'Unidades, estado y carga' },
  { ruta: '/rutas', rol: 'operador', icono: Route, titulo: 'Rutas', texto: 'Semáforos, escuelas y llegada estimada' },
  { ruta: '/traspasos', rol: 'operador', icono: ArrowLeftRight, titulo: 'Traspasos', texto: 'Red de sucursales y asignación' },
  { ruta: '/chofer', rol: 'chofer', icono: Smartphone, titulo: 'Chofer', texto: 'Vista móvil y confirmación' },
  { ruta: '/reportes', rol: 'operador', icono: ChartColumn, titulo: 'Reportes', texto: 'Cumplimiento y puntualidad' },
]
const destinoAcceso = (a: (typeof ACCESOS)[number]): Destino =>
  a.rol === 'chofer'
    ? { ...DESTINO_CHOFER, clave: `acceso:${a.ruta}` }
    : { clave: `acceso:${a.ruta}`, rol: a.rol, ruta: a.ruta, descripcion: `la pantalla ${a.titulo}` }

const etiquetaRol = (r: Rol) => (r === 'operador' ? 'Operador' : 'Chofer')

export default function Inicio() {
  const { sesion, modo, cargando: cargandoSesion, iniciarDemo, cambiarRol } = useSesion()
  const navigate = useNavigate()
  const [accion, setAccion] = useState<string | null>(null)
  const [error, setError] = useState<{ mensaje: string; zona: Zona } | null>(null)
  const [anuncio, setAnuncio] = useState('')
  const enCurso = useRef(false)
  const ultima = useRef<{ destino: Destino; zona: Zona } | null>(null)

  const iniciada = !!sesion?.iniciada
  const esChofer = iniciada && sesion?.rol === 'chofer'
  const ocupado = accion !== null || cargandoSesion
  const nombreChofer = elegirChofer(sesion?.choferes)?.nombre ?? CHOFER_EJEMPLO

  /** Crea el espacio demo si hace falta, ajusta el rol y navega. Protegido contra doble envío. */
  async function irA(destino: Destino, zona: Zona) {
    if (cargandoSesion || enCurso.current) return
    enCurso.current = true
    ultima.current = { destino, zona }
    setAccion(destino.clave)
    setError(null)
    setAnuncio(`Preparando la demo y abriendo ${destino.descripcion}…`)
    let etapa = 'No se pudo crear el espacio demo'
    try {
      let s = sesion
      if (!s?.iniciada) s = await iniciarDemo()
      etapa = `No se pudo cambiar al rol de ${destino.rol}`
      if (destino.rol === 'operador') {
        if (s.rol !== 'operador') await cambiarRol('operador')
      } else if (s.rol !== 'chofer' || !s.chofer) {
        const elegido = elegirChofer(s.choferes)
        if (!elegido) {
          etapa = 'No hay choferes en tu espacio demo'
          throw new Error('reinicia la demo desde el menú.')
        }
        await cambiarRol('chofer', elegido.id)
      }
      etapa = `No se pudo abrir ${destino.descripcion}`
      navigate(destino.ruta)
    } catch (e) {
      setError({ mensaje: `${etapa}: ${msg(e)}`, zona })
      setAnuncio('')
    } finally {
      enCurso.current = false
      setAccion(null)
    }
  }

  const reintentar = () => {
    const u = ultima.current
    if (u) void irA(u.destino, u.zona)
  }
  const errorEn = (zona: Zona): ReactNode =>
    error?.zona === zona ? <ErrorCaja mensaje={error.mensaje} onReintentar={reintentar} /> : null

  // Botón primario: con sesión continúa donde estaba; sin sesión abre el traspaso de ejemplo.
  const primario = esChofer ? DESTINO_CHOFER : DESTINO_EJEMPLO
  const secundario = primario === DESTINO_EJEMPLO ? DESTINO_CHOFER : DESTINO_EJEMPLO
  const etiquetaPrimario = cargandoSesion
    ? 'Revisando tu sesión…'
    : accion === primario.clave && !iniciada
      ? 'Preparando demo…'
      : iniciada ? 'Continuar demo' : 'Ver traspaso de ejemplo'
  const etiquetaSecundario = secundario === DESTINO_CHOFER ? 'Abrir vista del chofer' : 'Ver traspaso de ejemplo'
  const iconoDe = (d: Destino) =>
    d === DESTINO_CHOFER ? <Smartphone size={20} aria-hidden /> : <ArrowLeftRight size={20} aria-hidden />

  const PASOS: { n: number; icono: typeof Truck; titulo: string; texto: string; extra?: ReactNode; destino: Destino; boton: string }[] = [
    {
      n: 1,
      icono: Network,
      titulo: 'El operador asigna el traspaso',
      texto: 'Elige origen y destino en la red de sucursales, la mercancía, la unidad y el chofer. Queda un folio único.',
      destino: DESTINO_EJEMPLO,
      boton: `Abrir ${FOLIO_EJEMPLO}`,
    },
    {
      n: 2,
      icono: Truck,
      titulo: 'Sigue la unidad en ruta',
      texto: `Camión ${UNIDAD_EJEMPLO} con su carga, su ruta y una llegada estimada que considera semáforos y zonas escolares.`,
      extra: (
        <ul className="ini-paso-factores" aria-label="Qué considera la llegada estimada">
          <li><Chip tono="neutro" icono={<MapPin aria-hidden />}>Distancia y velocidad</Chip></li>
          <li><Chip tono="neutro" icono={<TrafficCone aria-hidden />}>Semáforos</Chip></li>
          <li><Chip tono="neutro" icono={<School aria-hidden />}>Zonas escolares en horario</Chip></li>
        </ul>
      ),
      destino: DESTINO_CAMION,
      boton: `Ver camión ${UNIDAD_EJEMPLO} y su carga`,
    },
    {
      n: 3,
      icono: CircleCheckBig,
      titulo: 'El chofer marca «Entregado»',
      texto: 'Desde su celular confirma la entrega y el reporte mide cumplimiento y puntualidad al momento.',
      extra: (
        <p className="ini-paso-resultado">
          <ChartColumn size={15} aria-hidden />
          <span>Al confirmar {FOLIO_EJEMPLO}: <strong>1 entregado · 50% completado · 100% puntual</strong></span>
        </p>
      ),
      destino: DESTINO_CHOFER,
      boton: 'Abrir vista del chofer',
    },
  ]

  return (
    <div className="ini">
      <span className="sr-only" role="status">{anuncio}</span>

      {/* ---------- Hero ---------- */}
      <section className="ini-hero" aria-labelledby="ini-titulo">
        <div className="ini-hero-texto">
          <div className="ini-marca">
            <img className="rc-logo-img ini-logo-img" src="./logo-ev.svg" alt="" aria-hidden />
            <span className="ini-marca-nombre">Ruta Control</span>
            <span className="ini-marca-sep" aria-hidden>·</span>
            <span className="ini-marca-sub">Logística entre sucursales</span>
          </div>
          <h1 id="ini-titulo" className="ini-titular">
            Traspasos entre sucursales, <span className="ini-titular-rojo">de la asignación a la entrega confirmada</span>
          </h1>
          <p className="ini-propuesta">
            Asigna mercancía a una unidad y un chofer, sigue el camión con una llegada estimada que considera
            semáforos y zonas escolares, y mide cumplimiento y puntualidad con cada entrega confirmada.
          </p>

          <div className="ini-ctas">
            <Boton
              tam="lg"
              className="ini-cta"
              cargando={cargandoSesion || accion === primario.clave}
              disabled={ocupado}
              icono={iconoDe(primario)}
              onClick={() => void irA(primario, 'hero')}
            >
              {etiquetaPrimario}
            </Boton>
            <Boton
              tam="lg"
              variante="secundario"
              className="ini-cta"
              cargando={accion === secundario.clave}
              disabled={ocupado}
              icono={iconoDe(secundario)}
              onClick={() => void irA(secundario, 'hero')}
            >
              {etiquetaSecundario}
            </Boton>
          </div>

          <p className="ini-estado-sesion rc-muted">
            {cargandoSesion
              ? 'Revisando tu sesión…'
              : iniciada
                ? <>Tu espacio demo está activo · viendo como <strong>{esChofer ? `Chofer · ${sesion?.chofer?.nombre ?? ''}` : 'Operador'}</strong></>
                : 'Sin registro: se crea un espacio demo con datos ficticios solo para ti.'}
          </p>
          {!esChofer && (
            <p className="ini-nota-rol rc-muted">
              <UserCog size={14} aria-hidden />
              <span>La vista del chofer entra como {nombreChofer} ({UNIDAD_EJEMPLO}); vuelves a operador desde el menú.</span>
            </p>
          )}
          {errorEn('hero')}
        </div>

        <div className="ini-hero-ilustracion" aria-hidden>
          <IlustracionRed />
        </div>
      </section>

      {/* ---------- Recorrido en 3 pasos ---------- */}
      <section className="ini-seccion" aria-labelledby="ini-pasos-titulo">
        <div className="ini-seccion-cab">
          <h2 id="ini-pasos-titulo">Cómo funciona</h2>
          <p className="rc-muted">El recorrido completo de un traspaso, en tres pasos. Cada paso abre la pantalla correspondiente.</p>
        </div>
        <ol className="ini-pasos">
          {PASOS.map(({ n, icono: Icono, titulo, texto, extra, destino, boton }) => (
            <li key={n} className="ini-paso">
              <div className="ini-paso-cab">
                <span className="ini-paso-icono"><Icono size={22} aria-hidden /></span>
                <span className="ini-paso-num">Paso {n}</span>
              </div>
              <h3>{titulo}</h3>
              <p>{texto}</p>
              {extra}
              <div className="ini-paso-accion">
                <Boton
                  variante="secundario"
                  tam="sm"
                  cargando={accion === destino.clave}
                  disabled={ocupado}
                  icono={<ArrowRight size={16} aria-hidden />}
                  onClick={() => void irA(destino, 'pasos')}
                >
                  {boton}
                </Boton>
              </div>
            </li>
          ))}
        </ol>
        {errorEn('pasos')}
      </section>

      {/* ---------- Datos de ejemplo (vitrina pública) ---------- */}
      <DatosEjemplo
        accion={accion}
        ocupado={ocupado}
        onAbrir={(folio) => void irA(destinoTraspaso(folio), 'datos')}
        error={errorEn('datos')}
      />

      {/* ---------- Accesos rápidos ---------- */}
      <section className="ini-seccion" aria-labelledby="ini-accesos-titulo">
        <div className="ini-seccion-cab">
          <h2 id="ini-accesos-titulo">Accesos rápidos</h2>
          <p className="rc-muted">Te llevan directo: si aún no tienes espacio demo se crea, y se ajusta el rol que pide cada pantalla.</p>
        </div>
        <nav aria-label="Accesos rápidos">
          <ul className="ini-accesos">
            {ACCESOS.map((a) => {
              const { ruta, rol, icono: Icono, titulo, texto } = a
              const destino = destinoAcceso(a)
              const abriendo = accion === destino.clave
              const cambiaRol = iniciada && sesion?.rol !== rol
              return (
                <li key={ruta}>
                  <Link
                    to={ruta}
                    className={`ini-acceso${ocupado ? ' ini-acceso--ocupado' : ''}`}
                    aria-busy={abriendo || undefined}
                    aria-disabled={ocupado || undefined}
                    onClick={(e) => {
                      // Clic normal: prepara demo y rol antes de navegar. Ctrl/⌘/clic medio abren la ruta tal cual.
                      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return
                      e.preventDefault()
                      void irA(destino, 'accesos')
                    }}
                  >
                    <span className="ini-acceso-icono"><Icono size={20} aria-hidden /></span>
                    <span className="ini-acceso-texto">
                      <strong>{titulo}</strong>
                      <span>{texto}</span>
                      <span className="ini-acceso-rol">
                        <Chip tono="neutro" icono={<UserCog aria-hidden />}>{etiquetaRol(rol)}</Chip>
                        {cambiaRol && <span className="rc-muted">Cambia tu rol al entrar</span>}
                      </span>
                    </span>
                    {abriendo
                      ? <Loader2 size={18} className="ini-acceso-flecha rc-girar" aria-hidden />
                      : <ArrowRight size={18} className="ini-acceso-flecha" aria-hidden />}
                  </Link>
                </li>
              )
            })}
          </ul>
        </nav>
        {errorEn('accesos')}
      </section>

      {/* ---------- Nota de seguridad ---------- */}
      <section className="ini-seguridad" aria-labelledby="ini-seg-titulo">
        <span className="ini-seguridad-icono"><ShieldCheck size={22} aria-hidden /></span>
        <div className="ini-seguridad-cuerpo">
          <h2 id="ini-seg-titulo">Seguridad y datos</h2>
          <ul>
            <li><Users size={16} aria-hidden /> Cada visitante recibe un espacio demo aislado; nadie ve los datos de otro.</li>
            <li>
              <Lock size={16} aria-hidden />
              <span>
                Permisos por rol (operador y chofer){' '}
                {modo === 'supabase'
                  ? 'validados con RLS en Supabase'
                  : 'validados con las mismas políticas RLS de la migración de Supabase, ejecutadas en Postgres local'}
                : el chofer solo ve sus entregas.
              </span>
            </li>
            <li>
              {modo === 'supabase' ? <Database size={16} aria-hidden /> : <HardDrive size={16} aria-hidden />}
              {modo === 'supabase'
                ? <span><strong>Datos en Supabase</strong> (Postgres con RLS).</span>
                : <span><strong>Modo local</strong>: sin llaves de Supabase, el mismo SQL corre en Postgres dentro de tu navegador.</span>}
            </li>
          </ul>
        </div>
      </section>
    </div>
  )
}

/** Bloque con la red de ejemplo leída de la vitrina pública. Si falla, no se muestra. */
function DatosEjemplo({
  accion, ocupado, onAbrir, error,
}: { accion: string | null; ocupado: boolean; onAbrir: (folio: string) => void; error: ReactNode }) {
  const { data, error: errorCarga, cargando } = useCarga<Vitrina>(() => api.vitrina(), [])
  const red = data?.red

  const mapa = useMemo(() => {
    if (!red) return null
    const porNombre = new Map(red.sucursales.map((s) => [s.nombre, s]))
    const ejemplo = red.traspasos.find((t) => t.folio === FOLIO_EJEMPLO) ?? red.traspasos[0]
    const marcadores: MarcadorMapa[] = red.sucursales.map((s) => ({
      id: `suc:${s.nombre}`,
      lat: s.lat,
      lng: s.lng,
      etiqueta: s.nombre,
      tipo: s.tipo,
      destacado: s.nombre === ejemplo?.destino || s.tipo === 'cedis' || undefined,
    }))
    const lineas: LineaMapa[] = []
    for (const t of red.traspasos) {
      const o = porNombre.get(t.origen)
      const d = porNombre.get(t.destino)
      if (!o || !d) continue
      const puntos: Punto[] = [[o.lat, o.lng], [d.lat, d.lng]]
      lineas.push({
        id: `tr:${t.folio}`,
        puntos,
        estilo: t.estado === 'programado' ? 'programada' : 'activa',
        seleccionada: t.folio === ejemplo?.folio,
        etiqueta: t.folio,
        flecha: true,
      })
      // Posición simulada de la unidad en tránsito (a media ruta).
      if (t.estado === 'en_transito') {
        const f = 0.55
        marcadores.push({
          id: `uni:${t.unidad}`,
          lat: o.lat + (d.lat - o.lat) * f,
          lng: o.lng + (d.lng - o.lng) * f,
          etiqueta: t.unidad,
          tipo: 'unidad',
          destacado: t.folio === ejemplo?.folio,
        })
      }
    }
    const total = red.traspasos.length
    const entregados = red.traspasos.filter((t) => t.estado === 'entregado').length
    const pendientes = red.traspasos.filter((t) => t.estado === 'programado' || t.estado === 'en_transito').length
    const kpis = { total, entregados, pendientes, completado: total > 0 ? (entregados / total) * 100 : null }
    return {
      marcadores, lineas, kpis,
      seleccion: ejemplo ? `tr:${ejemplo.folio}` : null,
      ejemploFolio: ejemplo?.folio ?? null,
    }
  }, [red])

  if (errorCarga || (!cargando && !red)) return null

  return (
    <section className="ini-seccion" aria-labelledby="ini-datos-titulo">
      <div className="ini-seccion-cab ini-seccion-cab--fila">
        <div>
          <h2 id="ini-datos-titulo">Datos de ejemplo</h2>
          <p className="rc-muted">Una red pequeña del Valle de México para recorrer la demo.</p>
          <p className="rc-muted ini-datos-aviso">
            Vista pública fija; tus cambios se guardan en tu espacio demo y se ven en Traspasos y Reportes.
          </p>
        </div>
        <EtiquetaDemo>Datos ficticios</EtiquetaDemo>
      </div>

      {cargando && !red ? (
        <div className="ini-datos-cargando rc-tarjeta"><Cargando texto="Cargando datos de ejemplo…" /></div>
      ) : red && mapa ? (
        <>
          <div className="ini-datos">
            <div className="ini-mapa rc-tarjeta">
              <MapaEsquematico
                alto={300}
                marcadores={mapa.marcadores}
                lineas={mapa.lineas}
                seleccion={mapa.seleccion}
                ariaLabel={`Mapa esquemático de ejemplo: ${red.sucursales.length} sucursales y ${red.traspasos.length} traspasos (datos ficticios)`}
                leyenda={
                  <div className="ini-leyenda">
                    <span><i className="ini-ley-linea ini-ley-linea--activa" aria-hidden /> En tránsito</span>
                    <span><i className="ini-ley-linea ini-ley-linea--programada" aria-hidden /> Programado</span>
                    <span><Warehouse size={12} aria-hidden /> CEDIS</span>
                    <span><Building2 size={12} aria-hidden /> Sucursal</span>
                    <span><Truck size={12} aria-hidden /> Unidad (posición simulada)</span>
                  </div>
                }
              />
              <div className="ini-mapa-pie">
                <EtiquetaDemo>Mapa esquemático · demo</EtiquetaDemo>
                <span className="rc-muted">Posición de la unidad simulada.</span>
              </div>
            </div>

            <div className="ini-datos-lateral">
              <ul className="ini-traspasos" aria-label="Traspasos de ejemplo">
                {red.traspasos.map((t) => (
                  <li key={t.folio} className={`ini-traspaso ${t.folio === mapa.ejemploFolio ? 'ini-traspaso--sel' : ''}`}>
                    <div className="ini-traspaso-cab">
                      <span className="rc-folio">{t.folio}</span>
                      <EstadoChip estado={t.estado} />
                    </div>
                    <div className="ini-traspaso-ruta">
                      <span><Warehouse size={15} aria-hidden /> {t.origen}</span>
                      <ArrowRight size={15} aria-hidden className="ini-traspaso-flecha" />
                      <span className="sr-only">hacia</span>
                      <span><MapPin size={15} aria-hidden /> {t.destino}</span>
                    </div>
                    <div className="ini-traspaso-pie">
                      <div className="ini-traspaso-meta rc-muted">
                        <span><Package size={14} aria-hidden /> {fmtNum(t.cantidad)} cajas</span>
                        <span><Truck size={14} aria-hidden /> Unidad {t.unidad}</span>
                      </div>
                      <Boton
                        variante="secundario"
                        tam="sm"
                        cargando={accion === destinoTraspaso(t.folio).clave}
                        disabled={ocupado}
                        icono={<ArrowRight size={14} aria-hidden />}
                        onClick={() => onAbrir(t.folio)}
                      >
                        Abrir {t.folio}
                      </Boton>
                    </div>
                  </li>
                ))}
              </ul>

              <dl className="ini-cifras">
                <div>
                  <dt><Warehouse size={15} aria-hidden /> Sucursales</dt>
                  <dd>{fmtNum(red.sucursales.length)}</dd>
                </div>
                <div>
                  <dt><Truck size={15} aria-hidden /> Unidades</dt>
                  <dd>{fmtNum(red.unidades)}</dd>
                </div>
                <div>
                  <dt><TrafficCone size={15} aria-hidden /> Semáforos modelados</dt>
                  <dd>{fmtNum(red.semaforos)}</dd>
                </div>
                <div>
                  <dt><School size={15} aria-hidden /> Escuelas modeladas</dt>
                  <dd>{fmtNum(red.escuelas)}</dd>
                </div>
              </dl>
            </div>
          </div>

          <div className="ini-kpis-bloque">
            <h3 className="ini-kpis-titulo">Así arranca el reporte</h3>
            <div className="rc-kpis">
              <Kpi titulo="Traspasos" valor={fmtNum(mapa.kpis.total)} icono={<ClipboardList size={15} aria-hidden />} />
              <Kpi titulo="Entregados" valor={fmtNum(mapa.kpis.entregados)} icono={<CircleCheckBig size={15} aria-hidden />} />
              <Kpi titulo="Pendientes" valor={fmtNum(mapa.kpis.pendientes)} icono={<Clock size={15} aria-hidden />} />
              <Kpi titulo="% completado" valor={fmtPct(mapa.kpis.completado)} icono={<Percent size={15} aria-hidden />} />
            </div>
            <p className="rc-muted ini-kpis-nota">
              Al confirmar {FOLIO_EJEMPLO} desde el chofer: 1 entregado, 1 pendiente, 50% completado y 100% puntual.
            </p>
          </div>
        </>
      ) : null}
      {error}
    </section>
  )
}

/** Ilustración decorativa de una red con la ruta seleccionada en rojo. */
function IlustracionRed() {
  return (
    <svg viewBox="0 0 360 260" className="ini-ilustracion" focusable="false">
      <defs>
        <pattern id="ini-cuadricula" width="24" height="24" patternUnits="userSpaceOnUse">
          <path d="M24 0H0V24" fill="none" stroke="var(--rc-gris-200)" strokeWidth="1" />
        </pattern>
      </defs>
      <rect x="0" y="0" width="360" height="260" rx="18" fill="var(--rc-blanco)" />
      <rect x="0" y="0" width="360" height="260" rx="18" fill="url(#ini-cuadricula)" opacity="0.7" />
      {/* Conexiones de la red */}
      <g fill="none" stroke="var(--rc-gris-300)" strokeWidth="2.5" strokeLinecap="round">
        <path d="M70 70 L190 50" />
        <path d="M190 50 L300 92" />
        <path d="M70 70 L120 190" />
        <path d="M300 92 L270 200" />
        <path d="M120 190 L270 200" strokeDasharray="6 7" />
      </g>
      {/* Ruta seleccionada */}
      <path d="M190 50 C 210 110, 160 150, 120 190" fill="none" stroke="var(--rc-rojo)" strokeWidth="5" strokeLinecap="round" />
      <path d="M190 50 C 210 110, 160 150, 120 190" fill="none" stroke="var(--rc-blanco)" strokeWidth="1.5" strokeDasharray="2 9" strokeLinecap="round" />
      {/* Nodos */}
      <g>
        <circle cx="70" cy="70" r="11" fill="var(--rc-blanco)" stroke="var(--rc-gris-500)" strokeWidth="3" />
        <circle cx="300" cy="92" r="11" fill="var(--rc-blanco)" stroke="var(--rc-gris-500)" strokeWidth="3" />
        <circle cx="270" cy="200" r="11" fill="var(--rc-blanco)" stroke="var(--rc-gris-500)" strokeWidth="3" />
        <rect x="174" y="34" width="32" height="32" rx="8" fill="var(--rc-rojo)" />
        <path d="M182 58 V46 L190 41 L198 46 V58 Z" fill="var(--rc-blanco)" />
        <circle cx="120" cy="190" r="15" fill="var(--rc-rojo-claro)" stroke="var(--rc-rojo)" strokeWidth="3" />
        <path d="M113 190 l5 5 l9 -10" fill="none" stroke="var(--rc-rojo)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </g>
      {/* Unidad en ruta */}
      <g transform="translate(166 112)">
        <circle r="17" fill="var(--rc-texto)" />
        <path d="M-9 -4 h10 v9 h-10 z M1 -1 h5 l3 3 v3 h-8 z" fill="var(--rc-blanco)" />
        <circle cx="-5" cy="6" r="2" fill="var(--rc-texto)" stroke="var(--rc-blanco)" strokeWidth="1.5" />
        <circle cx="5" cy="6" r="2" fill="var(--rc-texto)" stroke="var(--rc-blanco)" strokeWidth="1.5" />
      </g>
      {/* Semáforo y zona escolar sobre la ruta */}
      <g transform="translate(206 92)">
        <rect x="-6" y="-12" width="12" height="24" rx="4" fill="var(--rc-gris-700)" />
        <circle cy="-6" r="2.6" fill="var(--rc-rojo)" />
        <circle cy="0" r="2.6" fill="var(--rc-gris-400)" />
        <circle cy="6" r="2.6" fill="var(--rc-gris-400)" />
      </g>
      <g transform="translate(140 160)">
        <circle r="20" fill="var(--rc-ambar-claro)" stroke="var(--rc-ambar)" strokeWidth="1.5" strokeDasharray="4 4" opacity="0.9" />
        <path d="M-7 3 L0 -6 L7 3 Z" fill="var(--rc-ambar)" />
      </g>
    </svg>
  )
}
