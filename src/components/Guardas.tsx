import { useState, type ReactNode } from 'react'
import { PlayCircle, UserCog } from 'lucide-react'
import { useSesion } from '../lib/session'
import type { Rol } from '../lib/api'
import { Boton, Cargando, ErrorCaja, Tarjeta } from './ui'

/** Muestra el contenido solo si hay espacio demo; si no, ofrece iniciarlo. */
export function RequiereDemo({ children }: { children: ReactNode }) {
  const { sesion, cargando, iniciarDemo } = useSesion()
  const [abriendo, setAbriendo] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (cargando) return <Cargando texto="Abriendo sesión…" />
  if (sesion?.iniciada) return <>{children}</>
  return (
    <Tarjeta titulo="Inicia la demo para ver esta pantalla" subtitulo="Se crea un espacio aislado con datos ficticios solo para ti. Puedes reiniciarlo cuando quieras.">
      <div className="rc-pila">
        {error && <ErrorCaja mensaje={error} />}
        <div>
          <Boton
            icono={<PlayCircle size={18} />}
            cargando={abriendo}
            onClick={async () => {
              setAbriendo(true)
              setError(null)
              try {
                await iniciarDemo()
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e))
              } finally {
                setAbriendo(false)
              }
            }}
          >
            Iniciar demo
          </Boton>
        </div>
      </div>
    </Tarjeta>
  )
}

/** Vista protegida por rol: si el rol actual no coincide, ofrece cambiar (solo en la demo). */
export function RequiereRol({ rol, children }: { rol: Rol; children: ReactNode }) {
  const { sesion, cambiarRol } = useSesion()
  const [cambiando, setCambiando] = useState(false)
  if (sesion?.rol === rol) return <>{children}</>
  return (
    <Tarjeta
      icono={<UserCog size={18} />}
      titulo={rol === 'operador' ? 'Esta vista es del operador' : 'Esta vista es del chofer'}
      subtitulo="Los permisos se validan en Supabase (RLS y RPC). En la demo puedes cambiar de rol dentro de tu espacio."
    >
      {rol === 'operador' && (
        <Boton
          cargando={cambiando}
          onClick={async () => {
            setCambiando(true)
            try {
              await cambiarRol('operador')
            } finally {
              setCambiando(false)
            }
          }}
        >
          Cambiar a operador
        </Boton>
      )}
    </Tarjeta>
  )
}
