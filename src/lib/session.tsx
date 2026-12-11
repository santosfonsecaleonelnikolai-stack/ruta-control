import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, type EstadoSesion, type Rol } from './api'
import { backend, modo, type Modo } from './backend'

interface SesionCtx {
  modo: Modo
  sesion: EstadoSesion | null
  cargando: boolean
  error: string | null
  /** Abre sesión anónima (si no hay) y crea el espacio demo con datos ficticios. */
  iniciarDemo(): Promise<EstadoSesion>
  cambiarRol(rol: Rol, choferId?: string | null): Promise<void>
  reiniciarDemo(): Promise<void>
  refrescar(): Promise<void>
}

const Ctx = createContext<SesionCtx | null>(null)

export function SesionProvider({ children }: { children: ReactNode }) {
  const [sesion, setSesion] = useState<EstadoSesion | null>(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refrescar = useCallback(async () => {
    try {
      const b = await backend()
      const uid = await b.usuario()
      setSesion(uid ? await api.estadoSesion() : { usuario: null, iniciada: false })
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setSesion({ usuario: null, iniciada: false })
    } finally {
      setCargando(false)
    }
  }, [])

  useEffect(() => {
    void refrescar()
  }, [refrescar])

  const iniciarDemo = useCallback(async () => {
    const b = await backend()
    if (!(await b.usuario())) await b.entrarAnonimo()
    const s = await api.iniciarDemo()
    setSesion(s)
    return s
  }, [])

  const cambiarRol = useCallback(async (rol: Rol, choferId?: string | null) => {
    setSesion(await api.cambiarRol(rol, choferId))
  }, [])

  const reiniciarDemo = useCallback(async () => {
    setSesion(await api.reiniciarDemo())
  }, [])

  const valor = useMemo(
    () => ({ modo, sesion, cargando, error, iniciarDemo, cambiarRol, reiniciarDemo, refrescar }),
    [sesion, cargando, error, iniciarDemo, cambiarRol, reiniciarDemo, refrescar],
  )
  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>
}

export function useSesion() {
  const c = useContext(Ctx)
  if (!c) throw new Error('useSesion fuera de SesionProvider')
  return c
}
