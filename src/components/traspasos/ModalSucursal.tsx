// Modal de sucursal: alta («+ Sucursal») o ficha editable (desde ⋮ o el marcador del mapa).
// Móntalo solo cuando esté abierto (con key) para reiniciar el formulario.
import { useRef, useState, type FormEvent } from 'react'
import { Info, Save } from 'lucide-react'
import { api, type Sucursal } from '../../lib/api'
import { Boton, Campo, ErrorCaja, Modal } from '../ui'
import { dentroDelValle, etiquetaTipoSucursal, LIMITES_VALLE, posicionLibre } from './utilTraspasos'

export interface ModalSucursalProps {
  abierto: boolean
  /** null = alta de sucursal nueva */
  sucursal: Sucursal | null
  sucursales: Sucursal[]
  onCerrar: () => void
  onGuardada: (s: Sucursal) => void | Promise<void>
}

const FORM_ID = 'trp-form-sucursal'
type CampoForm = 'nombre' | 'lat' | 'lng'

export default function ModalSucursal({ abierto, sucursal, sucursales, onCerrar, onGuardada }: ModalSucursalProps) {
  const editando = sucursal != null
  const [nombre, setNombre] = useState(sucursal?.nombre ?? '')
  const [direccion, setDireccion] = useState(sucursal?.direccion ?? '')
  // Por defecto: un punto dentro del Valle de México (Tlalnepantla–Azcapotzalco).
  const [lat, setLat] = useState(String(sucursal?.lat ?? 19.5025))
  const [lng, setLng] = useState(String(sucursal?.lng ?? -99.2105))
  const [tipo, setTipo] = useState<'cedis' | 'sucursal'>(sucursal?.tipo ?? 'sucursal')
  const [error, setError] = useState<{ campo: CampoForm | null; mensaje: string } | null>(null)
  const [guardando, setGuardando] = useState(false)
  const refs = useRef<Partial<Record<CampoForm, HTMLInputElement | null>>>({})
  const ref = (c: CampoForm) => (el: HTMLInputElement | null) => {
    refs.current[c] = el
  }
  function fallar(campo: CampoForm | null, mensaje: string) {
    setError({ campo, mensaje })
    if (campo) refs.current[campo]?.focus()
  }
  const invalido = (c: CampoForm) => (error?.campo === c ? true : undefined)
  const ayudaError = (c: CampoForm, normal?: string) =>
    error?.campo === c ? <span className="trp-campo-error">{error.mensaje}</span> : normal

  async function enviar(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const la = Number(lat)
    const ln = Number(lng)
    if (!nombre.trim()) return fallar('nombre', 'Indica el nombre de la sucursal.')
    if (lat.trim() === '' || !Number.isFinite(la)) return fallar('lat', 'La latitud debe ser un número.')
    if (lng.trim() === '' || !Number.isFinite(ln)) return fallar('lng', 'La longitud debe ser un número.')
    if (la < LIMITES_VALLE.latMin || la > LIMITES_VALLE.latMax) {
      return fallar('lat', `Usa una latitud del Valle de México (${LIMITES_VALLE.latMin} a ${LIMITES_VALLE.latMax}).`)
    }
    if (!dentroDelValle(la, ln)) {
      return fallar('lng', `Usa una longitud del Valle de México (${LIMITES_VALLE.lngMin} a ${LIMITES_VALLE.lngMax}).`)
    }
    setGuardando(true)
    try {
      const s = editando
        ? await api.actualizarSucursal({ id: sucursal.id, nombre: nombre.trim(), lat: la, lng: ln, direccion: direccion.trim() || null })
        : await (() => {
            const p = posicionLibre(sucursales)
            return api.crearSucursal({
              nombre: nombre.trim(), lat: la, lng: ln, direccion: direccion.trim() || null, nodo_x: p.x, nodo_y: p.y, tipo,
            })
          })()
      await onGuardada(s)
    } catch (err) {
      setError({ campo: null, mensaje: err instanceof Error ? err.message : String(err) })
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Modal
      abierto={abierto}
      titulo={editando ? `Ficha · ${sucursal.nombre}` : 'Nueva sucursal'}
      onCerrar={() => !guardando && onCerrar()}
      pie={
        <>
          <Boton variante="secundario" onClick={onCerrar} disabled={guardando}>
            Cancelar
          </Boton>
          <Boton type="submit" form={FORM_ID} icono={<Save size={16} />} cargando={guardando}>
            {editando ? 'Guardar ficha' : 'Crear sucursal'}
          </Boton>
        </>
      }
    >
      <form id={FORM_ID} className="rc-pila" onSubmit={enviar} noValidate>
        {error && <ErrorCaja mensaje={error.mensaje} />}
        {editando && (
          <p className="rc-muted" style={{ margin: 0 }}>
            {etiquetaTipoSucursal(sucursal.tipo)}
          </p>
        )}
        <Campo etiqueta="Nombre" ayuda={ayudaError('nombre')}>
          <input
            ref={ref('nombre')}
            type="text"
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
            required
            maxLength={80}
            placeholder="p. ej. Sucursal Ecatepec"
            aria-invalid={invalido('nombre')}
          />
        </Campo>
        {!editando && (
          <Campo etiqueta="Tipo">
            <select value={tipo} onChange={(e) => setTipo(e.target.value as 'cedis' | 'sucursal')}>
              <option value="sucursal">Sucursal</option>
              <option value="cedis">Centro de distribución</option>
            </select>
          </Campo>
        )}
        <Campo etiqueta="Dirección (opcional)">
          <input type="text" value={direccion} onChange={(e) => setDireccion(e.target.value)} maxLength={160} placeholder="Calle, colonia, municipio" />
        </Campo>
        <div className="rc-form-grid">
          <Campo etiqueta="Latitud" ayuda={ayudaError('lat', 'Ejemplo: 19.5025')}>
            <input
              ref={ref('lat')}
              type="number"
              inputMode="decimal"
              step="0.0001"
              value={lat}
              onChange={(e) => setLat(e.target.value)}
              required
              aria-invalid={invalido('lat')}
            />
          </Campo>
          <Campo etiqueta="Longitud" ayuda={ayudaError('lng', 'Ejemplo: -99.2105')}>
            <input
              ref={ref('lng')}
              type="number"
              step="0.0001"
              value={lng}
              onChange={(e) => setLng(e.target.value)}
              required
              aria-invalid={invalido('lng')}
            />
          </Campo>
        </div>
        <div className="rc-aviso">
          <Info size={16} aria-hidden style={{ flex: 'none', marginTop: 2 }} />
          <span>
            {editando
              ? 'Al guardar, el servidor recalcula las llegadas estimadas de los traspasos (distancia, semáforos y zonas escolares).'
              : 'La sucursal se coloca en un espacio libre del lienzo; después puedes arrastrarla. Coordenadas de ejemplo (demo).'}
          </span>
        </div>
      </form>
    </Modal>
  )
}
