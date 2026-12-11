import { useCallback, useSyncExternalStore } from 'react'

export type Tema = 'blanco-rojo' | 'negativo'

const CLAVE = 'ruta-control:tema'
const COLOR_META: Record<Tema, string> = { 'blanco-rojo': '#C41230', negativo: '#111111' }
const oyentes = new Set<() => void>()

function leerInicial(): Tema {
  try {
    const guardado = localStorage.getItem(CLAVE)
    if (guardado === 'blanco-rojo' || guardado === 'negativo') return guardado
  } catch {
    /* almacenamiento no disponible */
  }
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) return 'negativo'
  return 'blanco-rojo'
}

function aplicar(tema: Tema) {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.tema = tema
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (!meta) {
    meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.appendChild(meta)
  }
  meta.content = COLOR_META[tema]
}

let actual: Tema = leerInicial()
aplicar(actual)

export function obtenerTema(): Tema {
  return actual
}

export function fijarTema(tema: Tema) {
  if (tema === actual) return
  actual = tema
  try {
    localStorage.setItem(CLAVE, tema)
  } catch {
    /* sin persistencia */
  }
  aplicar(tema)
  oyentes.forEach((f) => f())
}

function suscribir(f: () => void) {
  oyentes.add(f)
  return () => {
    oyentes.delete(f)
  }
}

/** Tema de la app: 'blanco-rojo' (predeterminado) o 'negativo' (oscuro). */
export function useTema() {
  const tema = useSyncExternalStore(suscribir, obtenerTema, obtenerTema)
  const setTema = useCallback((t: Tema) => fijarTema(t), [])
  const alternar = useCallback(() => fijarTema(obtenerTema() === 'negativo' ? 'blanco-rojo' : 'negativo'), [])
  return { tema, setTema, alternar }
}
