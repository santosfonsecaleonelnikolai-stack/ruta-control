// Modal «Nuevo traspaso»: alta con validación; el servidor calcula la llegada estimada.
// Móntalo solo cuando esté abierto (con key) para reiniciar el formulario.
import { useRef, useState, type FormEvent } from 'react'
import { ArrowLeftRight } from 'lucide-react'
import { api, type Chofer, type Sucursal, type Traspaso, type UnidadResumen } from '../../lib/api'
import { aInputLocal, deInputLocal, etiquetaUnidad } from '../../lib/format'
import { Boton, Campo, ErrorCaja, Modal } from '../ui'
import { ahoraRedondeado } from './utilTraspasos'

export interface ModalNuevoTraspasoProps {
  abierto: boolean
  onCerrar: () => void
  sucursales: Sucursal[]
  unidades: UnidadResumen[]
  choferes: Chofer[]
  origenInicial?: string | null
  destinoInicial?: string | null
  onCreado: (t: Traspaso) => void | Promise<void>
}

const FORM_ID = 'trp-form-nuevo'

type CampoForm = 'origen' | 'destino' | 'mercancia' | 'cantidad' | 'peso' | 'programado' | 'compromiso'
type Controles = HTMLInputElement | HTMLSelectElement

export default function ModalNuevoTraspaso({
  abierto, onCerrar, sucursales, unidades, choferes, origenInicial, destinoInicial, onCreado,
}: ModalNuevoTraspasoProps) {
  const cedis = sucursales.find((s) => s.tipo === 'cedis')
  const origen0 = origenInicial ?? cedis?.id ?? sucursales[0]?.id ?? ''
  const [origen, setOrigen] = useState(origen0)
  const [destino, setDestino] = useState(destinoInicial ?? sucursales.find((s) => s.id !== origen0)?.id ?? '')
  const [mercancia, setMercancia] = useState('')
  const [cantidad, setCantidad] = useState('10')
  const [unidad, setUnidad] = useState('')
  const [chofer, setChofer] = useState('')
  const [peso, setPeso] = useState('')
  const [programado, setProgramado] = useState(() => aInputLocal(ahoraRedondeado(30)))
  const [compromiso, setCompromiso] = useState('')
  const [error, setError] = useState<{ campo: CampoForm | null; mensaje: string } | null>(null)
  const [guardando, setGuardando] = useState(false)
  const refs = useRef<Partial<Record<CampoForm, Controles | null>>>({})
  const ref = (c: CampoForm) => (el: Controles | null) => {
    refs.current[c] = el
  }

  function fallar(campo: CampoForm | null, mensaje: string) {
    setError({ campo, mensaje })
    if (campo) refs.current[campo]?.focus()
  }
  const invalido = (c: CampoForm) => (error?.campo === c ? true : undefined)
  const ayudaError = (c: CampoForm, normal?: string) =>
    error?.campo === c ? <span className="trp-campo-error">{error.mensaje}</span> : normal

  function elegirUnidad(id: string) {
    setUnidad(id)
    const u = unidades.find((x) => x.id === id)
    if (u?.chofer_id) setChofer(u.chofer_id)
  }

  async function enviar(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const n = Number(cantidad)
    const kg = peso.trim() === '' ? null : Number(peso)
    if (!origen) return fallar('origen', 'Elige la sucursal de origen.')
    if (!destino) return fallar('destino', 'Elige la sucursal de destino.')
    if (origen === destino) return fallar('destino', 'El origen y el destino deben ser distintos.')
    if (!mercancia.trim()) return fallar('mercancia', 'Indica la mercancía.')
    if (!Number.isFinite(n) || n <= 0 || !Number.isInteger(n)) {
      return fallar('cantidad', 'La cantidad debe ser un número entero mayor que cero.')
    }
    if (kg != null && (!Number.isFinite(kg) || kg < 0)) return fallar('peso', 'El peso debe ser un número positivo.')
    const progIso = deInputLocal(programado)
    if (!progIso) return fallar('programado', 'Indica la fecha y hora programada.')
    const compIso = deInputLocal(compromiso)
    if (compIso && new Date(compIso) <= new Date(progIso)) {
      return fallar('compromiso', 'El compromiso debe ser posterior a la hora programada.')
    }
    setGuardando(true)
    try {
      const t = await api.crearTraspaso({
        origen,
        destino,
        mercancia: mercancia.trim(),
        cantidad: n,
        unidad: unidad || null,
        chofer: chofer || null,
        peso_kg: kg,
        programado_para: progIso,
        compromiso: compIso,
      })
      await onCreado(t)
    } catch (err) {
      setError({ campo: null, mensaje: err instanceof Error ? err.message : String(err) })
    } finally {
      setGuardando(false)
    }
  }

  const unidadSel = unidades.find((u) => u.id === unidad)
  const ayudaUnidad = !unidadSel
    ? 'Al elegirla se preselecciona su chofer. Las unidades en mantenimiento no se pueden asignar.'
    : unidadSel.estado === 'en_ruta'
      ? `${unidadSel.codigo} está en ruta; el traspaso quedará programado y saldrá cuando regrese.`
      : `Estado: ${etiquetaUnidad[unidadSel.estado]} · capacidad ${unidadSel.capacidad_kg.toLocaleString('es-MX')} kg`

  return (
    <Modal
      abierto={abierto}
      titulo="Nuevo traspaso"
      onCerrar={() => !guardando && onCerrar()}
      pie={
        <>
          <Boton variante="secundario" onClick={onCerrar} disabled={guardando}>
            Cancelar
          </Boton>
          <Boton type="submit" form={FORM_ID} icono={<ArrowLeftRight size={16} />} cargando={guardando}>
            Crear traspaso
          </Boton>
        </>
      }
    >
      <form id={FORM_ID} className="rc-pila" onSubmit={enviar} noValidate>
        {error && <ErrorCaja mensaje={error.mensaje} />}
        <div className="rc-form-grid">
          <Campo etiqueta="Origen" ayuda={ayudaError('origen')}>
            <select
              ref={ref('origen')}
              value={origen}
              aria-invalid={invalido('origen')}
              onChange={(e) => {
                const v = e.target.value
                setOrigen(v)
                if (v === destino) setDestino(sucursales.find((s) => s.id !== v)?.id ?? '')
              }}
              required
            >
              {sucursales.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nombre}
                </option>
              ))}
            </select>
          </Campo>
          <Campo
            etiqueta="Destino"
            ayuda={ayudaError('destino', origen && origen === destino ? 'Debe ser distinto del origen.' : undefined)}
          >
            <select
              ref={ref('destino')}
              value={destino}
              onChange={(e) => setDestino(e.target.value)}
              required
              aria-invalid={invalido('destino') ?? (origen === destino || undefined)}
            >
              <option value="" disabled>
                Elige destino
              </option>
              {sucursales.map((s) => (
                <option key={s.id} value={s.id} disabled={s.id === origen}>
                  {s.nombre}
                </option>
              ))}
            </select>
          </Campo>
        </div>
        <div className="rc-form-grid">
          <Campo etiqueta="Mercancía" ayuda={ayudaError('mercancia')}>
            <input
              ref={ref('mercancia')}
              type="text"
              value={mercancia}
              onChange={(e) => setMercancia(e.target.value)}
              placeholder="p. ej. Abarrotes surtidos"
              required
              maxLength={120}
              aria-invalid={invalido('mercancia')}
            />
          </Campo>
          <Campo etiqueta="Cantidad (cajas)" ayuda={ayudaError('cantidad')}>
            <input
              ref={ref('cantidad')}
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              value={cantidad}
              onChange={(e) => setCantidad(e.target.value)}
              required
              aria-invalid={invalido('cantidad')}
            />
          </Campo>
        </div>
        <div className="rc-form-grid">
          <Campo etiqueta="Unidad (opcional)" ayuda={ayudaUnidad}>
            <select value={unidad} onChange={(e) => elegirUnidad(e.target.value)}>
              <option value="">Sin asignar</option>
              {unidades.map((u) => (
                <option key={u.id} value={u.id} disabled={u.estado === 'mantenimiento'}>
                  {u.codigo} · {u.tipo === 'camion' ? 'Camión' : 'Camioneta'} · {etiquetaUnidad[u.estado]}
                </option>
              ))}
            </select>
          </Campo>
          <Campo etiqueta="Chofer (opcional)">
            <select value={chofer} onChange={(e) => setChofer(e.target.value)}>
              <option value="">Sin asignar</option>
              {choferes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre}
                </option>
              ))}
            </select>
          </Campo>
        </div>
        <div className="rc-form-grid">
          <Campo etiqueta="Peso en kg (opcional)" ayuda={ayudaError('peso')}>
            <input
              ref={ref('peso')}
              type="number"
              inputMode="decimal"
              min={0}
              step="0.1"
              value={peso}
              onChange={(e) => setPeso(e.target.value)}
              aria-invalid={invalido('peso')}
            />
          </Campo>
          <Campo etiqueta="Programado para" ayuda={ayudaError('programado', 'Hora de Ciudad de México.')}>
            <input
              ref={ref('programado')}
              type="datetime-local"
              value={programado}
              onChange={(e) => setProgramado(e.target.value)}
              required
              aria-invalid={invalido('programado')}
            />
          </Campo>
        </div>
        <Campo
          etiqueta="Compromiso de llegada (opcional)"
          ayuda={ayudaError(
            'compromiso',
            'Si lo dejas vacío, el servidor sugiere la llegada estimada (con semáforos y zonas escolares en horario) + 15 min de margen. Hora de Ciudad de México.',
          )}
        >
          <input
            ref={ref('compromiso')}
            type="datetime-local"
            value={compromiso}
            onChange={(e) => setCompromiso(e.target.value)}
            aria-invalid={invalido('compromiso')}
          />
        </Campo>
      </form>
    </Modal>
  )
}
