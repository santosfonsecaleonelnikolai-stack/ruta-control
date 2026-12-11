// CONTRATO: galería del catálogo de modelos ya modelados para elegir el de una unidad.
// Cada tarjeta muestra la silueta proporcional, carga útil, medidas interiores, volumen, carrocería y ejes,
// y advierte (ícono + texto) si el modelo no aguanta la carga que ya va a bordo.
import { useId, useState } from 'react'
import { AlertTriangle, Axis3d, BadgeCheck, Box, CheckCircle2, Ruler, Scale, Truck } from 'lucide-react'
import type { ModeloVehiculo } from '../../lib/api'
import { fmtKg } from '../../lib/format'
import { Boton, Chip, EtiquetaDemo } from '../ui'
import SiluetaVehiculo from './SiluetaVehiculo'
import './vehiculos3d.css'

export interface SelectorModeloProps {
  modelos: ModeloVehiculo[]
  actualId: string | null
  /** carga actual a bordo: para advertir si un modelo no la aguanta */
  cargaKg: number
  volumenM3: number
  onElegir: (modeloId: string) => void | Promise<void>
  ocupado?: boolean
  /** modelo elegido (aún sin guardar), para marcarlo en la galería */
  elegidoId?: string | null
}

const SILUETA = { ancho: 220, alto: 84 }
const fmtM = (v: number) => Number(v).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtM3 = (v: number) => `${Number(v).toLocaleString('es-MX', { maximumFractionDigits: 1 })} m³`
const TIPO: Record<ModeloVehiculo['tipo'], string> = { camion: 'Camión', camioneta: 'Camioneta' }
const CARROCERIA: Record<ModeloVehiculo['carroceria'], string> = { van: 'Van (cuerpo integrado)', cabina: 'Cabina + caja seca' }

function Uso({ etiqueta, pct }: { etiqueta: string; pct: number }) {
  const excede = pct > 100
  const alto = !excede && pct >= 90
  return (
    <div className={`vh3d-uso${excede ? ' vh3d-uso--excede' : alto ? ' vh3d-uso--alto' : ''}`}>
      <span className="vh3d-uso-texto">
        {excede && <AlertTriangle size={12} aria-hidden />}
        {etiqueta}: {Number.isFinite(pct) ? `${Math.round(pct)}%` : '—'}
      </span>
      <span className="vh3d-medidor" aria-hidden>
        <span style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
      </span>
    </div>
  )
}

export default function SelectorModelo(props: SelectorModeloProps) {
  const { modelos, actualId, cargaKg, volumenM3, onElegir, ocupado = false, elegidoId = null } = props
  const [eligiendo, setEligiendo] = useState<string | null>(null)
  const base = useId()
  const bloqueado = ocupado || eligiendo !== null
  const carga = Math.max(0, Number(cargaKg) || 0)
  const volumen = Math.max(0, Number(volumenM3) || 0)

  const elegir = async (id: string) => {
    setEligiendo(id)
    try {
      await onElegir(id)
    } finally {
      setEligiendo(null)
    }
  }

  return (
    <div className="vh3d-selector" aria-busy={bloqueado || undefined}>
      <p className="vh3d-selector-nota">
        <EtiquetaDemo>Medidas de referencia (demo)</EtiquetaDemo>
        <span>
          A bordo ahora: <strong>{fmtKg(carga)}</strong> · <strong>{fmtM3(volumen)}</strong>
        </span>
      </p>
      <ul className="vh3d-galeria">
        {modelos.map((m) => {
          const esActual = m.id === actualId
          const esElegido = m.id === elegidoId
          const pctPeso = m.capacidad_kg > 0 ? (carga / m.capacidad_kg) * 100 : carga > 0 ? Infinity : 0
          const pctVol = m.volumen_m3 > 0 ? (volumen / m.volumen_m3) * 100 : volumen > 0 ? Infinity : 0
          const razones: string[] = []
          if (carga > m.capacidad_kg) razones.push(`Peso a bordo ${fmtKg(carga)} > carga útil de ${fmtKg(m.capacidad_kg)}`)
          if (volumen > m.volumen_m3) razones.push(`Volumen a bordo ${fmtM3(volumen)} > ${fmtM3(m.volumen_m3)} del modelo`)
          const noAguanta = razones.length > 0
          const idTitulo = `${base}-${m.id}-t`
          const idRazon = `${base}-${m.id}-r`
          return (
            <li
              key={m.id}
              className={`vh3d-modelo${esActual ? ' vh3d-modelo--actual' : ''}${esElegido ? ' vh3d-modelo--elegido' : ''}${noAguanta ? ' vh3d-modelo--no' : ''}`}
            >
              <article aria-labelledby={idTitulo}>
                <div className="vh3d-modelo-silueta">
                  <SiluetaVehiculo modelo={m} ancho={SILUETA.ancho} alto={SILUETA.alto} destacado={esActual || esElegido} />
                </div>
                <header className="vh3d-modelo-cab">
                  <h3 id={idTitulo}>{m.nombre}</h3>
                  <div className="vh3d-modelo-chips">
                    <Chip tono="neutro" icono={<Truck aria-hidden />}>{TIPO[m.tipo] ?? m.tipo}</Chip>
                    {esActual && <Chip tono="rojo" icono={<BadgeCheck aria-hidden />}>Actual</Chip>}
                    {esElegido && !esActual && <Chip tono="oscuro" icono={<CheckCircle2 aria-hidden />}>Elegido</Chip>}
                  </div>
                </header>
                {m.descripcion && <p className="vh3d-modelo-desc">{m.descripcion}</p>}
                <dl className="vh3d-datos">
                  <div>
                    <dt><Scale size={13} aria-hidden /> Carga útil</dt>
                    <dd>{fmtKg(m.capacidad_kg)}</dd>
                  </div>
                  <div>
                    <dt><Ruler size={13} aria-hidden /> Interior L × A × H (demo)</dt>
                    <dd>{fmtM(m.largo_m)} × {fmtM(m.ancho_m)} × {fmtM(m.alto_m)} m</dd>
                  </div>
                  <div>
                    <dt><Box size={13} aria-hidden /> Volumen (demo)</dt>
                    <dd>{fmtM3(m.volumen_m3)}</dd>
                  </div>
                  <div>
                    <dt><Truck size={13} aria-hidden /> Carrocería</dt>
                    <dd>{CARROCERIA[m.carroceria] ?? m.carroceria}</dd>
                  </div>
                  <div>
                    <dt><Axis3d size={13} aria-hidden /> Ejes</dt>
                    <dd>{m.ejes}</dd>
                  </div>
                </dl>
                <div className="vh3d-usos" aria-label="Uso con la carga actual">
                  <Uso etiqueta="Peso" pct={pctPeso} />
                  <Uso etiqueta="Volumen" pct={pctVol} />
                </div>
                {noAguanta && (
                  <div className="vh3d-modelo-alerta" id={idRazon}>
                    <strong>
                      <AlertTriangle size={15} aria-hidden /> No aguanta la carga actual
                    </strong>
                    <ul>
                      {razones.map((r) => <li key={r}>{r}</li>)}
                    </ul>
                  </div>
                )}
                <div className="vh3d-modelo-pie">
                  <Boton
                    variante={esActual ? 'secundario' : 'primario'}
                    tam="sm"
                    className="vh3d-modelo-boton"
                    disabled={bloqueado || noAguanta}
                    cargando={eligiendo === m.id}
                    aria-describedby={noAguanta ? idRazon : undefined}
                    aria-label={`Elegir ${m.nombre}${esActual ? ' (modelo actual)' : ''}`}
                    title={noAguanta ? `No disponible: ${razones.join('; ')}` : undefined}
                    icono={esElegido ? <CheckCircle2 size={15} aria-hidden /> : undefined}
                    onClick={() => void elegir(m.id)}
                  >
                    {noAguanta ? 'No disponible' : esElegido ? 'Elegido' : 'Elegir'}
                  </Boton>
                </div>
              </article>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
