import { useState } from 'react'
import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import { ArrowLeftRight, BarChart3, Boxes, LayoutDashboard, Satellite, Database, Home, Package, RotateCcw, Route, Smartphone, Truck, HardDrive, Moon, Sun } from 'lucide-react'
import { useSesion } from '../lib/session'
import { Boton } from './ui'
import { useTema } from '../lib/tema'
import LogoEntrevias from './marca/LogoEntrevias'

const NAV = [
  { to: '/', label: 'Inicio', icono: Home, end: true },
  { to: '/tablero', label: 'Tablero', icono: LayoutDashboard },
  { to: '/flota', label: 'Flota', icono: Truck },
  { to: '/carga', label: 'Carga 3D', icono: Package },
  { to: '/inventario', label: 'Inventario', icono: Boxes },
  { to: '/rutas', label: 'Rutas', icono: Route },
  { to: '/traspasos', label: 'Traspasos', icono: ArrowLeftRight },
  { to: '/chofer', label: 'Chofer', icono: Smartphone },
  { to: '/reportes', label: 'Reportes', icono: BarChart3 },
  { to: '/gps', label: 'GPS', icono: Satellite },
]

function Nav() {
  return (
    <nav className="rc-nav" aria-label="Principal">
      {NAV.map(({ to, label, icono: Icono, end }) => (
        <NavLink key={to} to={to} end={end}>
          <Icono size={19} aria-hidden />
          {label}
        </NavLink>
      ))}
    </nav>
  )
}

/** Selector de rol de la demo: operador o uno de los choferes del espacio. */
export function SelectorRol({ compacto = false }: { compacto?: boolean }) {
  const { sesion, cambiarRol } = useSesion()
  const navigate = useNavigate()
  const [ocupado, setOcupado] = useState(false)
  if (!sesion?.iniciada) return null
  const valor = sesion.rol === 'chofer' && sesion.chofer ? `chofer:${sesion.chofer.id}` : 'operador'
  return (
    <label style={{ display: 'flex', flexDirection: compacto ? 'row' : 'column', gap: 4, alignItems: compacto ? 'center' : 'stretch' }}>
      <span className="rc-muted" style={{ fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>Viendo como</span>
      <select
        className="rc-select-rol"
        value={valor}
        disabled={ocupado}
        onChange={async (e) => {
          const v = e.target.value
          setOcupado(true)
          try {
            if (v === 'operador') await cambiarRol('operador')
            else {
              await cambiarRol('chofer', v.split(':')[1])
              navigate('/chofer')
            }
          } finally {
            setOcupado(false)
          }
        }}
      >
        <option value="operador">Operador</option>
        {sesion.choferes?.map((c) => (
          <option key={c.id} value={`chofer:${c.id}`}>
            Chofer · {c.nombre}{c.unidad ? ` (${c.unidad})` : ''}
          </option>
        ))}
      </select>
    </label>
  )
}

function ModoBadge() {
  const { modo } = useSesion()
  return modo === 'supabase' ? (
    <span className="rc-fila rc-muted" title="Datos guardados en Supabase (Postgres + RLS)">
      <Database size={14} aria-hidden /> Supabase
    </span>
  ) : (
    <span className="rc-fila rc-muted" title="Sin llaves de Supabase: el mismo SQL corre en Postgres dentro del navegador">
      <HardDrive size={14} aria-hidden /> Modo local (navegador)
    </span>
  )
}

function Reiniciar() {
  const { sesion, reiniciarDemo } = useSesion()
  const [ocupado, setOcupado] = useState(false)
  if (!sesion?.iniciada) return null
  return (
    <Boton
      variante="fantasma"
      tam="sm"
      cargando={ocupado}
      icono={<RotateCcw size={14} />}
      onClick={async () => {
        if (!confirm('¿Reiniciar tu espacio demo? Se borran tus cambios y vuelven los datos de ejemplo.')) return
        setOcupado(true)
        try {
          await reiniciarDemo()
          window.location.reload()
        } finally {
          setOcupado(false)
        }
      }}
    >
      Reiniciar demo
    </Boton>
  )
}

/** Marca: monograma Entrevías (según tema) + nombre del producto. */
function Marca() {
  const { tema } = useTema()
  return (
    <span className="rc-marca-ev">
      <LogoEntrevias variante={tema === 'negativo' ? 'negativo' : 'color'} conTexto={false} tamano={30} title="" />
      <span className="rc-marca-textos">
        <span className="rc-marca-empresa">Entrevías</span>
        <span className="rc-marca-nombre">Ruta Control</span>
      </span>
    </span>
  )
}

/** Interruptor de tema: Blanco y rojo / Negativo. */
export function SelectorTema({ compacto = false }: { compacto?: boolean }) {
  const { tema, setTema } = useTema()
  return (
    <div className={`rc-tema${compacto ? ' rc-tema--compacto' : ''}`} role="group" aria-label="Tema de color">
      <button type="button" aria-pressed={tema === 'blanco-rojo'} onClick={() => setTema('blanco-rojo')} title="Tema blanco y rojo">
        <Sun size={14} aria-hidden />
        <span className="rc-tema-txt">Blanco y rojo</span>
      </button>
      <button type="button" aria-pressed={tema === 'negativo'} onClick={() => setTema('negativo')} title="Tema negativo (oscuro)">
        <Moon size={14} aria-hidden />
        <span className="rc-tema-txt">Negativo</span>
      </button>
    </div>
  )
}

export default function Layout() {
  return (
    <div className="rc-app">
      <aside className="rc-sidebar">
        <NavLink to="/" className="rc-marca" aria-label="Entrevías Ruta Control, inicio">
          <Marca />
        </NavLink>
        <Nav />
        <div className="rc-sidebar-pie">
          <SelectorTema />
          <SelectorRol />
          <ModoBadge />
          <Reiniciar />
        </div>
      </aside>
      <header className="rc-topbar">
        <div className="rc-fila" style={{ justifyContent: 'space-between' }}>
          <NavLink to="/" className="rc-marca" aria-label="Entrevías Ruta Control, inicio" style={{ border: 0, padding: 0, margin: 0 }}>
            <Marca />
          </NavLink>
          <div className="rc-fila" style={{ gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <SelectorTema compacto />
            <SelectorRol compacto />
          </div>
        </div>
        <Nav />
      </header>
      <main className="rc-main">
        <Outlet />
      </main>
    </div>
  )
}
