// Conexión de GPS (Wialon por token). El token se escribe una vez y no se vuelve a mostrar.
import { useState, type FormEvent } from 'react'
import {
  CircleCheck, CircleDashed, ClipboardPaste, Gauge, KeyRound, MapPin, RefreshCw, Satellite, ShieldCheck, Sparkles,
  TriangleAlert, Truck, Unplug,
} from 'lucide-react'
import { RequiereDemo, RequiereRol } from '../components/Guardas'
import { Boton, Campo, Cargando, Chip, EncabezadoPagina, ErrorCaja, EtiquetaDemo, Tarjeta, Vacio } from '../components/ui'
import { fmtFechaHora } from '../lib/format'
import { HOST_WIALON, gps, syncDisponible, type EstadoGps } from '../lib/gps'
import { useCarga } from '../lib/useCarga'
import './Gps.css'

type Accion = 'guardar' | 'sync' | 'quitar' | 'simular'

const PASOS = [
  { n: 1, icono: <KeyRound aria-hidden />, titulo: 'Genera tu token en Wialon', texto: 'En tu cuenta de Wialon crea un token de acceso con permiso de lectura de unidades.' },
  { n: 2, icono: <ClipboardPaste aria-hidden />, titulo: 'Pégalo aquí', texto: 'Se guarda cifrado en tránsito y no se vuelve a mostrar: solo verás sus últimos 4 caracteres.' },
  { n: 3, icono: <RefreshCw aria-hidden />, titulo: 'Sincroniza', texto: 'Traemos la última posición de cada unidad y la empatamos por nombre (p. ej. «T-08»).' },
]

function Contenido() {
  const { data, setData, error, cargando, recargar } = useCarga<EstadoGps>(() => gps.estado(), [])
  const [token, setToken] = useState('')
  const [host, setHost] = useState('')
  const [ocupado, setOcupado] = useState<Accion | null>(null)
  const [aviso, setAviso] = useState<{ tipo: 'bien' | 'mal'; texto: string } | null>(null)

  async function hacer(accion: Accion, fn: () => Promise<string>) {
    setOcupado(accion)
    setAviso(null)
    try {
      setAviso({ tipo: 'bien', texto: await fn() })
    } catch (e) {
      setAviso({ tipo: 'mal', texto: e instanceof Error ? e.message : String(e) })
      if (accion === 'sync') void recargar()
    } finally {
      setOcupado(null)
    }
  }

  const guardar = (e: FormEvent) => {
    e.preventDefault()
    void hacer('guardar', async () => {
      setData(await gps.guardarToken(token.trim(), host))
      setToken('')
      return 'Token guardado. Ya puedes sincronizar.'
    })
  }
  const sincronizar = () =>
    hacer('sync', async () => {
      const r = await gps.sincronizar()
      setData(await gps.estado())
      const extra = r.sin_empate?.length ? ` ${r.sin_empate.length} unidad(es) de Wialon no coinciden con un código de tu flota.` : ''
      return `Sincronizado: ${r.guardadas ?? 0} posición(es) de ${r.unidades_wialon ?? 0} unidad(es) en Wialon.${extra}`
    })
  const quitar = () => {
    if (!window.confirm('¿Quitar la conexión con Wialon? Se borra el token guardado y las posiciones traídas de Wialon.')) return
    void hacer('quitar', async () => {
      setData(await gps.quitar())
      return 'Conexión eliminada.'
    })
  }
  const simular = () =>
    hacer('simular', async () => {
      const r = await gps.simular()
      setData(r)
      return `Posiciones simuladas para ${r.posiciones.length} unidad(es). Son datos de demostración.`
    })

  if (cargando && !data) return <Cargando texto="Consultando la conexión de GPS…" />
  if (error && !data) return <ErrorCaja mensaje={error} onReintentar={() => void recargar()} />
  if (!data) return null

  const estado = !data.conectado
    ? { tono: 'neutro' as const, icono: <CircleDashed aria-hidden />, texto: 'Sin conexión' }
    : data.ultimo_error
      ? { tono: 'rojo' as const, icono: <TriangleAlert aria-hidden />, texto: 'Conectado con error' }
      : data.ultimo_sync
        ? { tono: 'oscuro' as const, icono: <CircleCheck aria-hidden />, texto: 'Conectado y sincronizado' }
        : { tono: 'suave' as const, icono: <KeyRound aria-hidden />, texto: 'Token guardado, falta sincronizar' }

  return (
    <div className="gps">
      <ol className="gps-pasos" aria-label="Cómo conectar tu GPS">
        {PASOS.map((p) => (
          <li key={p.n} className="gps-paso">
            <span className="gps-paso-num" aria-hidden>{p.n}</span>
            <span className="gps-paso-icono">{p.icono}</span>
            <div>
              <h3>{p.titulo}</h3>
              <p>{p.texto}</p>
            </div>
          </li>
        ))}
      </ol>

      {!syncDisponible && (
        <div className="rc-aviso" role="note">
          <Sparkles size={18} aria-hidden style={{ flex: 'none', marginTop: 1 }} />
          <div>
            <strong>Modo local.</strong> La sincronización real con Wialon corre en el servidor (Supabase), para que el token
            nunca viaje desde el navegador. Aquí puedes guardar el token de prueba y usar <strong>Simular posiciones</strong>{' '}
            <EtiquetaDemo /> para ver cómo se verán tus unidades.
          </div>
        </div>
      )}

      <div className="gps-rejilla">
        <Tarjeta
          titulo="Conexión con Wialon"
          icono={<Satellite size={18} aria-hidden />}
          subtitulo="Solo necesitas un token. Lo puede configurar únicamente el operador."
          acciones={<Chip tono={estado.tono} icono={estado.icono}>{estado.texto}</Chip>}
        >
          {data.conectado && (
            <dl className="gps-datos">
              <div><dt>Token</dt><dd className="gps-mono">••••{data.token_final}</dd></div>
              <div><dt>Servidor</dt><dd>{data.host}</dd></div>
              <div><dt>Última sincronización</dt><dd>{data.ultimo_sync ? fmtFechaHora(data.ultimo_sync) : 'Aún no se sincroniza'}</dd></div>
              {data.ultimo_error && (
                <div className="gps-dato-error"><dt>Último error</dt><dd><TriangleAlert size={14} aria-hidden /> {data.ultimo_error}</dd></div>
              )}
            </dl>
          )}

          <form className="gps-form" onSubmit={guardar} autoComplete="off">
            <Campo
              etiqueta={data.conectado ? 'Reemplazar token' : 'Token de Wialon'}
              ayuda="Por seguridad no se vuelve a mostrar después de guardarlo."
            >
              <input
                type="password" name="token-wialon" value={token} onChange={(e) => setToken(e.target.value)}
                placeholder="Pega aquí tu token" autoComplete="new-password" spellCheck={false} required minLength={32} maxLength={128}
              />
            </Campo>
            <Campo etiqueta="Servidor (opcional)" ayuda="Déjalo vacío para Wialon Hosting. Con Wialon Local escribe tu dominio https.">
              <input type="url" value={host} onChange={(e) => setHost(e.target.value)} placeholder={HOST_WIALON} inputMode="url" />
            </Campo>
            <div className="gps-botones">
              <Boton type="submit" icono={<ShieldCheck size={16} aria-hidden />} cargando={ocupado === 'guardar'} disabled={!!ocupado || token.trim().length < 32}>
                Guardar token
              </Boton>
              <Boton
                variante="secundario" icono={<RefreshCw size={16} aria-hidden />} onClick={() => void sincronizar()}
                cargando={ocupado === 'sync'} disabled={!!ocupado || !data.conectado || !syncDisponible}
                title={!syncDisponible ? 'Requiere Supabase' : !data.conectado ? 'Primero guarda tu token' : undefined}
              >
                Sincronizar ahora
              </Boton>
              <Boton variante="secundario" icono={<Sparkles size={16} aria-hidden />} onClick={() => void simular()} cargando={ocupado === 'simular'} disabled={!!ocupado}>
                Simular posiciones <EtiquetaDemo />
              </Boton>
              {data.conectado && (
                <Boton variante="fantasma" icono={<Unplug size={16} aria-hidden />} onClick={quitar} cargando={ocupado === 'quitar'} disabled={!!ocupado}>
                  Quitar conexión
                </Boton>
              )}
            </div>
          </form>

          <div aria-live="polite">
            {aviso && (
              <div className={aviso.tipo === 'mal' ? 'rc-error' : 'rc-aviso'} role={aviso.tipo === 'mal' ? 'alert' : 'status'} style={{ marginTop: 14 }}>
                {aviso.tipo === 'mal' ? <TriangleAlert size={18} aria-hidden style={{ flex: 'none' }} /> : <CircleCheck size={18} aria-hidden style={{ flex: 'none' }} />}
                <div>{aviso.texto}</div>
              </div>
            )}
          </div>
        </Tarjeta>

        <Tarjeta
          titulo="Últimas posiciones por unidad"
          icono={<MapPin size={18} aria-hidden />}
          subtitulo={`${data.posiciones.length} unidad(es) con posición`}
          sinCuerpo
        >
          {data.posiciones.length === 0 ? (
            <Vacio
              icono={<Truck size={28} aria-hidden />}
              titulo="Todavía no hay posiciones"
              texto="Sincroniza con Wialon o genera posiciones de demostración."
              accion={<Boton variante="secundario" tam="sm" icono={<Sparkles size={14} aria-hidden />} onClick={() => void simular()} disabled={!!ocupado}>Simular posiciones</Boton>}
            />
          ) : (
            <div className="rc-tabla-envoltura">
              <table className="rc-tabla">
                <caption className="gps-sr">Última posición conocida de cada unidad</caption>
                <thead>
                  <tr><th scope="col">Unidad</th><th scope="col">Hora</th><th scope="col">Lat, Lng</th><th scope="col">Velocidad</th><th scope="col">Fuente</th></tr>
                </thead>
                <tbody>
                  {data.posiciones.map((p) => (
                    <tr key={p.unidad_id}>
                      <th scope="row" className="gps-unidad"><Truck size={15} aria-hidden /> {p.unidad}</th>
                      <td>{fmtFechaHora(p.registrado_en)}</td>
                      <td className="gps-mono">{p.lat.toFixed(5)}, {p.lng.toFixed(5)}</td>
                      <td><span className="gps-vel"><Gauge size={14} aria-hidden /> {Math.round(Number(p.velocidad_kmh))} km/h</span></td>
                      <td>
                        {p.fuente === 'demo'
                          ? <EtiquetaDemo>Demo</EtiquetaDemo>
                          : <Chip tono="oscuro" icono={<Satellite aria-hidden />} title={p.externo_nombre ?? undefined}>Wialon</Chip>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Tarjeta>
      </div>
    </div>
  )
}

export default function Gps() {
  return (
    <>
      <EncabezadoPagina
        titulo="Conectar GPS"
        subtitulo="Conecta tu cuenta de Wialon solo con un token para ver dónde va cada unidad."
      />
      <RequiereDemo>
        <RequiereRol rol="operador">
          <Contenido />
        </RequiereRol>
      </RequiereDemo>
    </>
  )
}
