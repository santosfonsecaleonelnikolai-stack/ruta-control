// Primitivas de interfaz compartidas. Estilos en src/styles/app.css (clases rc-*).
import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import {
  AlertTriangle, CalendarClock, CheckCircle2, Clock, Loader2, RotateCcw, Timer, Truck, Wrench, X, CircleDot,
} from 'lucide-react'
import type { EstadoTraspaso, EstadoUnidad, Puntualidad } from '../lib/api'
import { etiquetaEstado, etiquetaPuntualidad, etiquetaUnidad } from '../lib/format'

type Variante = 'primario' | 'secundario' | 'fantasma' | 'peligro'

export function Boton({
  variante = 'primario', tam = 'md', cargando = false, icono, children, className = '', disabled, ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variante?: Variante; tam?: 'sm' | 'md' | 'lg'; cargando?: boolean; icono?: ReactNode }) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || cargando}
      aria-busy={cargando || undefined}
      className={`rc-btn rc-btn--${variante} ${tam !== 'md' ? `rc-btn--${tam}` : ''} ${className}`}
    >
      {cargando ? <Loader2 size={16} className="rc-girar" aria-hidden /> : icono}
      {children}
    </button>
  )
}

export function Tarjeta({
  titulo, subtitulo, icono, acciones, children, className = '', sinCuerpo = false,
}: { titulo?: ReactNode; subtitulo?: ReactNode; icono?: ReactNode; acciones?: ReactNode; children?: ReactNode; className?: string; sinCuerpo?: boolean }) {
  return (
    <section className={`rc-tarjeta ${className}`}>
      {(titulo || acciones) && (
        <header className="rc-tarjeta-cab">
          <div>
            {titulo && <h2>{icono}{titulo}</h2>}
            {subtitulo && <p>{subtitulo}</p>}
          </div>
          {acciones && <div className="rc-acciones">{acciones}</div>}
        </header>
      )}
      {sinCuerpo ? children : <div className="rc-tarjeta-cuerpo">{children}</div>}
    </section>
  )
}

export function EncabezadoPagina({ titulo, subtitulo, acciones }: { titulo: ReactNode; subtitulo?: ReactNode; acciones?: ReactNode }) {
  return (
    <div className="rc-encabezado">
      <div>
        <h1>{titulo}</h1>
        {subtitulo && <p>{subtitulo}</p>}
      </div>
      {acciones && <div className="rc-acciones">{acciones}</div>}
    </div>
  )
}

export type TonoChip = 'rojo' | 'suave' | 'neutro' | 'oscuro' | 'alerta' | 'ok'
export function Chip({ tono = 'neutro', icono, children, title }: { tono?: TonoChip; icono?: ReactNode; children: ReactNode; title?: string }) {
  return (
    <span className={`rc-chip rc-chip--${tono}`} title={title}>
      {icono}
      {children}
    </span>
  )
}

/** Estado del traspaso: icono + texto (no depende solo del color). */
export function EstadoChip({ estado }: { estado: EstadoTraspaso }) {
  const m = {
    programado: { tono: 'neutro' as const, icono: <CalendarClock aria-hidden /> },
    en_transito: { tono: 'suave' as const, icono: <Truck aria-hidden /> },
    entregado: { tono: 'oscuro' as const, icono: <CheckCircle2 aria-hidden /> },
  }[estado]
  return <Chip tono={m.tono} icono={m.icono}>{etiquetaEstado[estado]}</Chip>
}

export function PuntualidadChip({ puntualidad }: { puntualidad: Puntualidad }) {
  const m = {
    a_tiempo: { tono: 'ok' as const, icono: <CheckCircle2 aria-hidden /> },
    demorada: { tono: 'alerta' as const, icono: <Timer aria-hidden /> },
    vencida: { tono: 'rojo' as const, icono: <AlertTriangle aria-hidden /> },
    en_plazo: { tono: 'neutro' as const, icono: <Clock aria-hidden /> },
    sin_compromiso: { tono: 'neutro' as const, icono: <CircleDot aria-hidden /> },
  }[puntualidad]
  return <Chip tono={m.tono} icono={m.icono}>{etiquetaPuntualidad[puntualidad]}</Chip>
}

export function UnidadChip({ estado }: { estado: EstadoUnidad }) {
  const m = {
    en_ruta: { tono: 'suave' as const, icono: <Truck aria-hidden /> },
    programada: { tono: 'alerta' as const, icono: <CalendarClock aria-hidden /> },
    disponible: { tono: 'neutro' as const, icono: <CheckCircle2 aria-hidden /> },
    mantenimiento: { tono: 'neutro' as const, icono: <Wrench aria-hidden /> },
  }[estado]
  return <Chip tono={m.tono} icono={m.icono}>{etiquetaUnidad[estado]}</Chip>
}

/** Rótulo para todo lo simulado (mapas esquemáticos, GPS, datos ficticios). */
export function EtiquetaDemo({ children = 'Demo' }: { children?: ReactNode }) {
  return <span className="rc-demo">{children}</span>
}

export function Cargando({ texto = 'Cargando…' }: { texto?: string }) {
  return (
    <div className="rc-estado" role="status">
      <Loader2 className="rc-girar" aria-hidden />
      <span>{texto}</span>
    </div>
  )
}

export function ErrorCaja({ mensaje, onReintentar }: { mensaje: string; onReintentar?: () => void }) {
  return (
    <div className="rc-error" role="alert">
      <AlertTriangle size={18} aria-hidden style={{ flex: 'none', marginTop: 1 }} />
      <div style={{ flex: 1 }}>{mensaje}</div>
      {onReintentar && (
        <Boton variante="secundario" tam="sm" icono={<RotateCcw size={14} />} onClick={onReintentar}>
          Reintentar
        </Boton>
      )}
    </div>
  )
}

export function Vacio({ titulo, texto, accion, icono }: { titulo: string; texto?: ReactNode; accion?: ReactNode; icono?: ReactNode }) {
  return (
    <div className="rc-estado">
      {icono}
      <h3>{titulo}</h3>
      {texto && <div>{texto}</div>}
      {accion}
    </div>
  )
}

export function Kpi({
  titulo, valor, detalle, icono, destacado = false,
}: { titulo: string; valor: ReactNode; detalle?: ReactNode; icono?: ReactNode; destacado?: boolean }) {
  return (
    <div className={`rc-kpi ${destacado ? 'rc-kpi--destacado' : ''}`}>
      <div className="rc-kpi-titulo">{icono}{titulo}</div>
      <div className="rc-kpi-valor">{valor}</div>
      {detalle && <div className="rc-kpi-detalle">{detalle}</div>}
    </div>
  )
}

export function Campo({ etiqueta, ayuda, children }: { etiqueta: ReactNode; ayuda?: ReactNode; children: ReactNode }) {
  return (
    <label className="rc-campo">
      <span>{etiqueta}</span>
      {children}
      {ayuda && <small>{ayuda}</small>}
    </label>
  )
}

const ENFOCABLES =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function Modal({
  abierto, titulo, onCerrar, children, pie,
}: { abierto: boolean; titulo: ReactNode; onCerrar: () => void; children: ReactNode; pie?: ReactNode }) {
  const idTitulo = useId()
  const caja = useRef<HTMLDivElement>(null)
  const cerrarRef = useRef(onCerrar)
  useEffect(() => {
    cerrarRef.current = onCerrar
  })
  // Al abrir: el foco entra al diálogo (si el contenido no lo movió ya), Tab queda atrapado dentro
  // y Escape cierra. Al cerrar: el foco regresa a donde estaba.
  useEffect(() => {
    if (!abierto) return
    const previo = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (caja.current && !caja.current.contains(document.activeElement)) caja.current.focus()
    const f = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        cerrarRef.current()
        return
      }
      const el = caja.current
      if (e.key !== 'Tab' || !el) return
      const enfocables = [...el.querySelectorAll<HTMLElement>(ENFOCABLES)].filter((x) => x.getClientRects().length > 0)
      if (!enfocables.length) {
        e.preventDefault()
        return
      }
      const primero = enfocables[0]
      const ultimo = enfocables[enfocables.length - 1]
      const activo = document.activeElement
      if (e.shiftKey && (activo === primero || activo === el || !el.contains(activo))) {
        e.preventDefault()
        ultimo.focus()
      } else if (!e.shiftKey && (activo === ultimo || !el.contains(activo))) {
        e.preventDefault()
        primero.focus()
      }
    }
    window.addEventListener('keydown', f)
    return () => {
      window.removeEventListener('keydown', f)
      const activo = document.activeElement
      if (previo?.isConnected && (!activo || activo === document.body)) previo.focus()
    }
  }, [abierto])
  if (!abierto) return null
  return (
    <div className="rc-modal-fondo" onMouseDown={(e) => e.target === e.currentTarget && onCerrar()}>
      <div className="rc-modal" role="dialog" aria-modal="true" aria-labelledby={idTitulo} ref={caja} tabIndex={-1} style={{ outline: 'none' }}>
        <div className="rc-modal-cab">
          <h2 id={idTitulo}>{titulo}</h2>
          <Boton variante="fantasma" tam="sm" aria-label="Cerrar" onClick={onCerrar} icono={<X size={16} />} />
        </div>
        <div className="rc-modal-cuerpo">{children}</div>
        {pie && <div className="rc-modal-pie">{pie}</div>}
      </div>
    </div>
  )
}
