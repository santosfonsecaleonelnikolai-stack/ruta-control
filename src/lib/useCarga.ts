import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Carga datos async con estado de error y recarga.
 * `alFoco`: vuelve a consultar al regresar a la pestaña (el reporte lo usa).
 * `activo`: si es false no consulta (p. ej. sin sesión demo).
 */
export function useCarga<T>(fn: () => Promise<T>, deps: unknown[], opciones: { alFoco?: boolean; activo?: boolean } = {}) {
  const { alFoco = false, activo = true } = opciones
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cargando, setCargando] = useState(true)
  const fnRef = useRef(fn)
  fnRef.current = fn
  const turno = useRef(0)

  const recargar = useCallback(async () => {
    const mio = ++turno.current
    setCargando(true)
    try {
      const r = await fnRef.current()
      if (mio === turno.current) {
        setData(r)
        setError(null)
      }
    } catch (e) {
      if (mio === turno.current) setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (mio === turno.current) setCargando(false)
    }
  }, [])

  useEffect(() => {
    if (activo) void recargar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activo, recargar, ...deps])

  useEffect(() => {
    if (!alFoco || !activo) return
    const f = () => {
      if (document.visibilityState === 'visible') void recargar()
    }
    window.addEventListener('focus', f)
    document.addEventListener('visibilitychange', f)
    return () => {
      window.removeEventListener('focus', f)
      document.removeEventListener('visibilitychange', f)
    }
  }, [alFoco, activo, recargar])

  return { data, setData, error, cargando, recargar }
}
