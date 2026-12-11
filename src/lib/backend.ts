// Acceso a datos: Supabase (producción) o Postgres local en el navegador (PGlite) cuando faltan llaves.
// En ambos casos se ejecutan las MISMAS funciones SQL de supabase/migrations, con RLS.
export type Modo = 'supabase' | 'local'

export interface Backend {
  modo: Modo
  rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T>
  usuario(): Promise<string | null>
  entrarAnonimo(): Promise<string>
  salir(): Promise<void>
  /** Llama una Edge Function (solo existe en Supabase; en local lanza un error claro). */
  invocar<T>(fn: string, cuerpo?: Record<string, unknown>): Promise<T>
}

const URL_SB = import.meta.env.VITE_SUPABASE_URL as string | undefined
const KEY_SB = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY) as string | undefined

export const modo: Modo = URL_SB && KEY_SB ? 'supabase' : 'local'

let instancia: Promise<Backend> | null = null
export function backend(): Promise<Backend> {
  instancia ??= modo === 'supabase' ? crearSupabase() : crearLocal()
  return instancia
}

const limpiar = (args: Record<string, unknown> = {}) =>
  Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined))

async function crearSupabase(): Promise<Backend> {
  const { createClient } = await import('@supabase/supabase-js')
  const sb = createClient(URL_SB!, KEY_SB!, { auth: { persistSession: true, autoRefreshToken: true } })
  return {
    modo: 'supabase',
    async rpc<T>(fn: string, args?: Record<string, unknown>) {
      const { data, error } = await sb.rpc(fn, limpiar(args))
      if (error) throw new Error(error.message)
      return data as T
    },
    async usuario() {
      const { data } = await sb.auth.getSession()
      return data.session?.user.id ?? null
    },
    async entrarAnonimo() {
      const { data, error } = await sb.auth.signInAnonymously()
      if (error || !data.user) throw new Error(error?.message ?? 'No se pudo abrir la sesión demo.')
      return data.user.id
    },
    async salir() {
      await sb.auth.signOut()
    },
    async invocar<T>(fn: string, cuerpo?: Record<string, unknown>) {
      const { data, error } = await sb.functions.invoke(fn, { body: cuerpo ?? {} })
      if (error) {
        // La función responde { error } con el motivo en español; se prefiere ese texto.
        let detalle: string | undefined
        try {
          const r = (error as { context?: Response }).context
          detalle = r ? ((await r.clone().json()) as { error?: string }).error : undefined
        } catch { /* sin cuerpo JSON */ }
        throw new Error(detalle ?? error.message)
      }
      return data as T
    },
  }
}

function hash(texto: string) {
  let h = 5381
  for (let i = 0; i < texto.length; i++) h = ((h << 5) + h + texto.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}

async function crearLocal(): Promise<Backend> {
  const { PGlite } = await import('@electric-sql/pglite')
  const stub = (await import('../../supabase/local/auth_stub.sql?raw')).default
  const migraciones = import.meta.glob('../../supabase/migrations/*.sql', {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>
  const archivos = Object.keys(migraciones).sort()
  const version = hash(stub + archivos.map((k) => migraciones[k]).join('\n'))
  const db = await PGlite.create(`idb://ruta-control-${version}`)
  const existe = await db.query<{ t: string | null }>(`select to_regclass('public.traspasos')::text as t`)
  if (!existe.rows[0]?.t) {
    await db.exec(stub)
    for (const k of archivos) await db.exec(migraciones[k])
  }
  const CLAVE = `ruta-control:usuario-local:${version}`

  return {
    modo: 'local',
    async rpc<T>(fn: string, args?: Record<string, unknown>) {
      if (!/^[a-z_]+$/.test(fn)) throw new Error('Función no válida')
      const a = limpiar(args)
      const keys = Object.keys(a)
      const uid = localStorage.getItem(CLAVE)
      const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`
      const valores = keys.map((k) => {
        const v = a[k]
        return v !== null && typeof v === 'object' ? JSON.stringify(v) : v
      })
      return db.transaction(async (tx) => {
        await tx.query(`select set_config('request.jwt.claims', $1, true)`, [
          JSON.stringify({ sub: uid ?? '', role: uid ? 'authenticated' : 'anon' }),
        ])
        await tx.query(`set local role ${uid ? 'authenticated' : 'anon'}`)
        const res = await tx.query<{ r: T }>(sql, valores)
        return res.rows[0].r
      })
    },
    async usuario() {
      return localStorage.getItem(CLAVE)
    },
    async entrarAnonimo() {
      const id = crypto.randomUUID()
      await db.query('insert into auth.users (id) values ($1)', [id])
      localStorage.setItem(CLAVE, id)
      return id
    },
    async salir() {
      localStorage.removeItem(CLAVE)
    },
    async invocar<T>(): Promise<T> {
      throw new Error("Esta acción requiere conectar Supabase; en modo local no hay servidor.")
    },
  }
}
