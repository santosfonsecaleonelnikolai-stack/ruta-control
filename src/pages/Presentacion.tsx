// Portada: presentación del proyecto en diapositivas a pantalla completa (sin scroll largo).
import {
  Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState,
  type ComponentType, type ReactNode, type TouchEvent,
} from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowLeftRight, ArrowRight, BarChart3, Boxes, ChevronLeft, ChevronRight, ClipboardCheck, Clock, Database, FileX2,
  KeyRound, LayoutDashboard, Lock, PackageCheck, PackagePlus, Satellite, School, ServerCog, ShieldCheck,
  TrafficCone, Truck, UserCheck, Users, Weight,
} from 'lucide-react'
import { Boton, ErrorCaja, EtiquetaDemo } from '../components/ui'
import { useSesion } from '../lib/session'
import './Presentacion.css'

const FOLIO_EJEMPLO = 'TR-024'

const Camion3DHero = lazy(() => import('../components/presentacion/Camion3DHero'))

// El logo lo crea otro flujo; si aún no existe se usa el texto de marca.
type LogoProps = { className?: string; height?: number }
const logos = import.meta.glob('../components/marca/LogoEntrevias.tsx')
const cargarLogo = logos['../components/marca/LogoEntrevias.tsx']
const LogoEntrevias = cargarLogo
  ? lazy(async () => {
      const m = (await cargarLogo()) as Record<string, ComponentType<LogoProps>>
      return { default: m.default ?? m.LogoEntrevias ?? Object.values(m)[0] }
    })
  : null

function Marca() {
  const texto = <span className="pres-marca-texto">Entrevías</span>
  if (!LogoEntrevias) return texto
  return (
    <Suspense fallback={texto}>
      <LogoEntrevias className="pres-logo" />
    </Suspense>
  )
}

function Punto({ icono, titulo, children }: { icono: ReactNode; titulo: string; children: ReactNode }) {
  return (
    <li className="pres-punto">
      <span className="pres-punto-icono" aria-hidden>{icono}</span>
      <div>
        <strong>{titulo}</strong>
        <p>{children}</p>
      </div>
    </li>
  )
}

export default function Presentacion() {
  const nav = useNavigate()
  const [i, setI] = useState(0)
  const [reducido, setReducido] = useState(false)
  const toque = useRef<{ x: number; y: number } | null>(null)
  const raiz = useRef<HTMLDivElement>(null)
  const { sesion, iniciarDemo, cambiarRol } = useSesion()
  const [abriendo, setAbriendo] = useState(false)
  const [errorEjemplo, setErrorEjemplo] = useState<string | null>(null)
  const enCurso = useRef(false)

  // «Ver traspaso de ejemplo»: crea el espacio demo si hace falta, entra como operador y abre TR-024.
  const verEjemplo = useCallback(async () => {
    if (enCurso.current) return
    enCurso.current = true
    setAbriendo(true)
    setErrorEjemplo(null)
    try {
      let s = sesion
      if (!s?.iniciada) s = await iniciarDemo()
      if (s.rol !== 'operador') await cambiarRol('operador')
      nav(`/traspasos?folio=${encodeURIComponent(FOLIO_EJEMPLO)}`)
    } catch (e) {
      setErrorEjemplo(`No se pudo abrir el traspaso de ejemplo: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      enCurso.current = false
      setAbriendo(false)
    }
  }, [sesion, iniciarDemo, cambiarRol, nav])

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const f = () => setReducido(mq.matches)
    f()
    mq.addEventListener('change', f)
    return () => mq.removeEventListener('change', f)
  }, [])

  const diapositivas = useMemo<{ titulo: string; cuerpo: ReactNode }[]>(() => [
    {
      titulo: 'Ruta Control',
      cuerpo: (
        <div className="pres-portada">
          <div className="pres-portada-texto">
            <Marca />
            <h1>Ruta Control</h1>
            <p className="pres-lema">
              Control de flota, rutas y traspasos de mercancía entre CEDIS y sucursales, en un solo lugar.
            </p>
            <div className="pres-acciones">
              <Boton
                tam="lg"
                icono={<ArrowLeftRight size={20} aria-hidden />}
                cargando={abriendo}
                onClick={() => void verEjemplo()}
              >
                {abriendo ? 'Preparando demo…' : 'Ver traspaso de ejemplo'}
              </Boton>
              <Boton tam="lg" variante="secundario" icono={<LayoutDashboard size={20} aria-hidden />} onClick={() => nav('/tablero')}>Entrar al tablero</Boton>
              <Boton tam="lg" variante="secundario" icono={<Truck size={20} aria-hidden />} onClick={() => nav('/flota')}>Ver flota 3D</Boton>
              <Boton tam="lg" variante="secundario" icono={<Satellite size={20} aria-hidden />} onClick={() => nav('/gps')}>Conectar GPS</Boton>
            </div>
            {errorEjemplo && <ErrorCaja mensaje={errorEjemplo} onReintentar={() => void verEjemplo()} />}
          </div>
          <div className="pres-portada-3d" role="img" aria-label="Camión de caja seca blanco con franja roja, modelo 3D">
            <Suspense fallback={<div className="pres-3d-espera"><Truck size={72} aria-hidden /></div>}>
              <Camion3DHero animar={!reducido} />
            </Suspense>
          </div>
        </div>
      ),
    },
    {
      titulo: 'Qué resuelve',
      cuerpo: (
        <ul className="pres-puntos pres-puntos--3">
          <Punto icono={<FileX2 size={28} />} titulo="Traspasos sin papel">
            Cada traspaso entre CEDIS y sucursal se crea, asigna y cierra en pantalla. Sin hojas, sin llamadas.
          </Punto>
          <Punto icono={<Clock size={28} />} titulo="Puntualidad medible">
            Hora estimada contra hora real de entrega: se sabe qué llegó a tiempo y qué llegó tarde.
          </Punto>
          <Punto icono={<PackageCheck size={28} />} titulo="Inventario exacto">
            Lo que sale de un almacén entra al otro. La sucursal registra la recepción del traspaso entregado, aparte de la confirmación del chofer.
          </Punto>
        </ul>
      ),
    },
    {
      titulo: 'Cómo funciona',
      cuerpo: (
        <ol className="pres-pasos">
          {[
            { ic: <PackagePlus size={26} />, t: 'Traspaso', d: 'Se registra qué mercancía va de dónde a dónde.' },
            { ic: <Truck size={26} />, t: 'Unidad', d: 'Se asigna la camioneta o camión disponible.' },
            { ic: <UserCheck size={26} />, t: 'Chofer marca Entregado', d: 'Desde su celular, al llegar a la sucursal.' },
            { ic: <Database size={26} />, t: 'Supabase', d: 'El dato queda guardado y protegido.' },
            { ic: <BarChart3 size={26} />, t: 'Reporte', d: 'Puntualidad y entregas, listas para revisar.' },
          ].map((p, n, arr) => (
            <li key={p.t} className="pres-paso">
              <span className="pres-paso-icono" aria-hidden>{p.ic}</span>
              <strong><span className="pres-paso-num">{n + 1}.</span> {p.t}</strong>
              <p>{p.d}</p>
              {n < arr.length - 1 && <ArrowRight className="pres-paso-flecha" size={22} aria-hidden />}
            </li>
          ))}
        </ol>
      ),
    },
    {
      titulo: 'ETA inteligente',
      cuerpo: (
        <div className="pres-dos">
          <div>
            <p className="pres-parrafo">
              Los semáforos y las zonas escolares de cada ruta se guardan en Supabase y ajustan la hora
              estimada de llegada. La hora que ve la sucursal ya considera esas demoras.
            </p>
            <ul className="pres-lista">
              <li><TrafficCone size={20} aria-hidden /> Cada semáforo suma un tiempo de espera.</li>
              <li><School size={20} aria-hidden /> Cada zona escolar suma tiempo en horario de entrada y salida.</li>
            </ul>
          </div>
          <div className="pres-ejemplo" aria-label="Ejemplo de traspaso TR-024">
            <div className="pres-ejemplo-cab">
              <strong>TR-024</strong> <EtiquetaDemo>Ejemplo demo</EtiquetaDemo>
            </div>
            <dl>
              <div><dt><TrafficCone size={18} aria-hidden /> Semáforos</dt><dd>8</dd></div>
              <div><dt><School size={18} aria-hidden /> Zonas escolares</dt><dd>1</dd></div>
              <div><dt><Clock size={18} aria-hidden /> Resultado</dt><dd>ETA ajustada</dd></div>
            </dl>
          </div>
        </div>
      ),
    },
    {
      titulo: 'Carga 3D e inventario',
      cuerpo: (
        <>
          <ul className="pres-puntos pres-puntos--4">
            <Punto icono={<Truck size={26} />} titulo="Modelos de la flota">Camionetas y camiones en 3D, con sus medidas de caja.</Punto>
            <Punto icono={<Weight size={26} />} titulo="Peso en 1D y 3D">Barra de peso contra capacidad y vista del acomodo en la caja.</Punto>
            <Punto icono={<Boxes size={26} />} titulo="¿Cabe una caja más?">La unidad responde antes de cargar, por espacio y por peso.</Punto>
            <Punto icono={<ClipboardCheck size={26} />} titulo="Registro de inventario">Entradas, salidas y existencias por almacén.</Punto>
          </ul>
          <div className="pres-acciones pres-acciones--centro">
            <Boton tam="lg" icono={<Boxes size={20} aria-hidden />} onClick={() => nav('/carga')}>Abrir Carga 3D</Boton>
            <Boton tam="lg" variante="secundario" icono={<ClipboardCheck size={20} aria-hidden />} onClick={() => nav('/inventario')}>Ver inventario</Boton>
          </div>
        </>
      ),
    },
    {
      titulo: 'GPS en un paso',
      cuerpo: (
        <>
          <p className="pres-parrafo pres-parrafo--centro">Conecta tu GPS Wialon solo con un token.</p>
          <ol className="pres-puntos pres-puntos--3 pres-numerada">
            <Punto icono={<KeyRound size={26} />} titulo="1. Genera el token">En Wialon genera un token de acceso.</Punto>
            <Punto icono={<Satellite size={26} />} titulo="2. Pégalo en Ruta Control › GPS">Un solo campo, sin instalar nada.</Punto>
            <Punto icono={<ServerCog size={26} />} titulo="3. El servidor hace el resto">
              Una función de Supabase lo guarda cifrado del lado del servidor y sincroniza las posiciones.
              El token nunca vuelve al navegador.
            </Punto>
          </ol>
          <div className="pres-acciones pres-acciones--centro">
            <Boton tam="lg" icono={<Satellite size={20} aria-hidden />} onClick={() => nav('/gps')}>Conectar GPS</Boton>
          </div>
        </>
      ),
    },
    {
      titulo: 'Seguridad y datos',
      cuerpo: (
        <>
          <ul className="pres-puntos pres-puntos--3">
            <Punto icono={<ShieldCheck size={28} />} titulo="Supabase con RLS">Seguridad a nivel de fila: cada quien ve solo lo que le corresponde.</Punto>
            <Punto icono={<Users size={28} />} titulo="Espacio demo aislado">Cada visitante trabaja en su propio espacio; nada se mezcla.</Punto>
            <Punto icono={<Lock size={28} />} titulo="Datos de ejemplo rotulados">Lo simulado se marca como <EtiquetaDemo /> para no confundirlo con datos reales.</Punto>
          </ul>
          <div className="pres-acciones pres-acciones--centro">
            <Boton tam="lg" icono={<LayoutDashboard size={20} aria-hidden />} onClick={() => nav('/tablero')}>Entrar al tablero</Boton>
          </div>
        </>
      ),
    },
  ], [nav, reducido, abriendo, errorEjemplo, verEjemplo])

  const total = diapositivas.length
  const ir = useCallback((n: number) => setI(Math.max(0, Math.min(total - 1, n))), [total])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return
      if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); setI((v) => Math.min(total - 1, v + 1)) }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); setI((v) => Math.max(0, v - 1)) }
      else if (e.key === 'Home') setI(0)
      else if (e.key === 'End') setI(total - 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [total])

  const onTouchStart = (e: TouchEvent) => { toque.current = { x: e.touches[0].clientX, y: e.touches[0].clientY } }
  const onTouchEnd = (e: TouchEvent) => {
    const a = toque.current
    toque.current = null
    if (!a) return
    const dx = e.changedTouches[0].clientX - a.x
    const dy = e.changedTouches[0].clientY - a.y
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) ir(i + (dx < 0 ? 1 : -1))
  }

  return (
    <div
      ref={raiz}
      className="pres"
      role="region"
      aria-roledescription="presentación"
      aria-label="Presentación de Ruta Control"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      <div className="pres-pista">
        {diapositivas.map((d, n) => (
          <section
            key={d.titulo}
            className={`pres-diapo ${n === i ? 'es-activa' : n < i ? 'es-previa' : 'es-siguiente'}`}
            role="group"
            aria-roledescription="diapositiva"
            aria-label={`${n + 1} de ${total}: ${d.titulo}`}
            aria-hidden={n !== i}
            inert={n !== i}
          >
            {n > 0 && (
              <header className="pres-cab">
                <span className="pres-ceja">Ruta Control · Entrevías</span>
                <h2>{d.titulo}</h2>
              </header>
            )}
            <div className="pres-cuerpo">{d.cuerpo}</div>
          </section>
        ))}
      </div>

      <nav className="pres-controles" aria-label="Navegación de la presentación">
        <Boton tam="lg" variante="secundario" icono={<ChevronLeft size={22} aria-hidden />} onClick={() => ir(i - 1)} disabled={i === 0}>
          Anterior
        </Boton>
        <div className="pres-centro">
          <div className="pres-dots">
            {diapositivas.map((d, n) => (
              <button
                key={d.titulo}
                type="button"
                className={`pres-dot ${n === i ? 'es-activa' : ''}`}
                aria-label={`Ir a la diapositiva ${n + 1}: ${d.titulo}`}
                aria-current={n === i ? 'true' : undefined}
                onClick={() => ir(n)}
              />
            ))}
          </div>
          <span className="pres-contador" aria-live="polite" aria-atomic="true">
            Diapositiva {i + 1} de {total}: {diapositivas[i].titulo}
          </span>
        </div>
        <Boton tam="lg" onClick={() => ir(i + 1)} disabled={i === total - 1}>
          Siguiente <ChevronRight size={22} aria-hidden />
        </Boton>
      </nav>
    </div>
  )
}
