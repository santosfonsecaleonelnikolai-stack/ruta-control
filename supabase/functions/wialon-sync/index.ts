// Edge Function: wialon-sync — trae las últimas posiciones de Wialon y las guarda en posiciones_gps.
//
// Despliegue:
//   supabase functions deploy wialon-sync
//   supabase secrets set APP_ORIGIN=https://tu-app.example      (origen permitido por CORS; opcional)
// SUPABASE_URL, SUPABASE_ANON_KEY y SUPABASE_SERVICE_ROLE_KEY ya existen en el entorno de la función.
//
// Seguridad:
//   - Valida el JWT de quien llama (auth.getUser) y exige rol operador en su espacio.
//   - El token de Wialon se lee SOLO aquí, con la llave de servicio; nunca se devuelve ni se registra en logs.
//   - El token se guarda desde la app con la RPC guardar_token_gps (el navegador no puede leerlo de vuelta).
import { createClient } from 'npm:@supabase/supabase-js@2'

const ORIGEN = Deno.env.get('APP_ORIGIN') ?? '*'
const cors = {
  'Access-Control-Allow-Origin': ORIGEN,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  Vary: 'Origin',
}
const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

interface UnidadWialon { nm?: string; pos?: { t: number; y: number; x: number; s?: number; c?: number } | null }

async function wialon<T>(host: string, svc: string, params: unknown, sid?: string): Promise<T> {
  const cuerpo = new URLSearchParams({ params: JSON.stringify(params) })
  if (sid) cuerpo.set('sid', sid)
  const r = await fetch(`${host}/wialon/ajax.html?svc=${svc}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: cuerpo,
    signal: AbortSignal.timeout(15000),
  })
  if (!r.ok) throw new Error(`Wialon respondió HTTP ${r.status}.`)
  const d = await r.json()
  if (d && typeof d === 'object' && 'error' in d && d.error) {
    const codigos: Record<number, string> = {
      1: 'La sesión de Wialon no es válida.',
      4: 'Wialon rechazó la solicitud (parámetros no válidos).',
      7: 'El token no tiene permiso para ver las unidades.',
      8: 'Token de Wialon inválido o vencido. Genera uno nuevo y guárdalo otra vez.',
    }
    throw new Error(codigos[d.error as number] ?? `Wialon devolvió el error ${d.error}.`)
  }
  return d as T
}

const normal = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Método no permitido.' }, 405)

  const autorizacion = req.headers.get('Authorization') ?? ''
  if (!autorizacion.startsWith('Bearer ')) return json({ error: 'Falta la sesión.' }, 401)

  const url = Deno.env.get('SUPABASE_URL')!
  const comoUsuario = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: autorizacion } },
    auth: { persistSession: false },
  })
  const { data: quien, error: errUsuario } = await comoUsuario.auth.getUser(autorizacion.slice(7))
  if (errUsuario || !quien.user) return json({ error: 'Sesión no válida.' }, 401)

  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const { data: perfil } = await admin.from('perfiles').select('espacio_id, rol').eq('id', quien.user.id).maybeSingle()
  if (!perfil?.espacio_id) return json({ error: 'Tu sesión no tiene un espacio.' }, 403)
  if (perfil.rol !== 'operador') return json({ error: 'Solo el operador puede sincronizar el GPS.' }, 403)
  const espacio = perfil.espacio_id as string

  const { data: integ } = await admin
    .from('integraciones_gps').select('host, token').eq('espacio_id', espacio).maybeSingle()
  if (!integ) return json({ error: 'Primero guarda tu token de Wialon.' }, 400)

  const marcar = (error: string | null) =>
    admin.from('integraciones_gps')
      .update({ ultimo_sync: new Date().toISOString(), ultimo_error: error })
      .eq('espacio_id', espacio)

  let sid: string | undefined
  try {
    const sesion = await wialon<{ eid: string }>(integ.host, 'token/login', { token: integ.token })
    sid = sesion.eid
    const busqueda = await wialon<{ items?: UnidadWialon[] }>(integ.host, 'core/search_items', {
      spec: { itemsType: 'avl_unit', propName: 'sys_name', propValueMask: '*', sortType: 'sys_name' },
      force: 1, flags: 1025, from: 0, to: 0,
    }, sid)
    const items = busqueda.items ?? []

    const { data: unidades } = await admin.from('unidades').select('id, codigo').eq('espacio_id', espacio)
    const filas: Record<string, unknown>[] = []
    const sinEmpate: string[] = []
    for (const it of items) {
      const nombre = it.nm ?? ''
      const u = (unidades ?? []).find((x) => normal(nombre).includes(normal(x.codigo)))
      if (!u) { sinEmpate.push(nombre); continue }
      if (!it.pos) continue
      filas.push({
        espacio_id: espacio, unidad_id: u.id, lat: it.pos.y, lng: it.pos.x,
        velocidad_kmh: Math.max(0, it.pos.s ?? 0), rumbo: it.pos.c ?? null,
        registrado_en: new Date(it.pos.t * 1000).toISOString(), fuente: 'wialon', externo_nombre: nombre.slice(0, 120),
      })
    }
    if (filas.length) {
      const { error } = await admin.from('posiciones_gps').insert(filas)
      if (error) throw new Error('No se pudieron guardar las posiciones.')
    }
    await marcar(null)
    return json({ ok: true, unidades_wialon: items.length, guardadas: filas.length, sin_empate: sinEmpate.slice(0, 50) })
  } catch (e) {
    // El mensaje nunca incluye el token: solo textos propios o el código de error de Wialon.
    const mensaje = e instanceof Error ? e.message : 'No se pudo conectar con Wialon.'
    await marcar(mensaje.slice(0, 300))
    return json({ ok: false, error: mensaje }, 502)
  } finally {
    if (sid) await wialon(integ.host, 'core/logout', {}, sid).catch(() => undefined)
  }
})
