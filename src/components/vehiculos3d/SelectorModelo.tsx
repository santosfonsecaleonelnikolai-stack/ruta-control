// CONTRATO: galería del catálogo de modelos ya modelados para elegir el de una unidad.
// Cada tarjeta muestra la silueta proporcional, carga útil, medidas interiores, volumen, carrocería y ejes,
// y advierte (ícono + texto) si el modelo no aguanta la carga que ya va a bordo. Elegir un modelo que no aguanta
// sigue permitido (para «Probar sin guardar»); la validación real la hace apiCarga.asignarModelo al guardar.
import { useId, useMemo, useState } from 'react'
import { AlertTriangle, Axis3d, BadgeCheck, Box, CheckCircle2, Gauge, Ruler, Scale, Truck } from 'lucide-react'
import type { LineaCarga, ModeloVehiculo } from '../../lib/api'
import { empacar, type ItemEmpaque } from '../../lib/empaque'
import { fmtKg, fmtNum } from '../../lib/format'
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
  /** modelo elegido (aún sin guardar), para marcarlo en la galería. Si no se pasa, se recuerda el último elegido. */
  elegidoId?: string | null
  /** líneas a bordo: si vienen, se revisa por medidas (motor de acomodo) si las cajas caben en cada modelo */
  lineas?: LineaCarga[]
  /** bloquea (aria-disabled, sigue enfocable) los modelos que no aguantan la carga. Nunca bloquea el modelo actual. */
  bloquearSiNoAguanta?: boolean
}

const SILUETA = { ancho: 220, alto: 84 }
/** % de uso a partir del cual se marca «casi lleno» */
const PCT_CASI_LLENO = 90
/** apilado supuesto cuando la línea no lo trae (el mismo que usa la página de Carga para su acomodo) */
const APILADO_DEFECTO = 5
const fmtM = (v: number) => Number(v).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtM3 = (v: number) => `${Number(v).toLocaleString('es-MX', { maximumFractionDigits: 1 })} m³`
const TIPO: Record<ModeloVehiculo['tipo'], string> = { camion: 'Camión', camioneta: 'Camioneta' }
const CARROCERIA: Record<ModeloVehiculo['carroceria'], string> = { van: 'Van (cuerpo integrado)', cabina: 'Cabina + caja seca' }
const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)

/** Convierte las líneas con medidas a cajas para el motor. Las líneas sin medidas no se pueden revisar por dimensiones. */
function itemsDeLineas(lineas: LineaCarga[]): ItemEmpaque[] {
  return lineas
    .filter((l) => n(l.largo_cm) > 0 && n(l.ancho_cm) > 0 && n(l.alto_cm) > 0 && n(l.cantidad) > 0)
    .map((l) => {
      const cantidad = Math.round(n(l.cantidad))
      return {
        sku: l.sku,
        descripcion: l.descripcion,
        largo_cm: n(l.largo_cm),
        ancho_cm: n(l.ancho_cm),
        alto_cm: n(l.alto_cm),
        peso_kg: n(l.peso_caja_kg) > 0 ? n(l.peso_caja_kg) : n(l.peso_kg) / cantidad,
        cantidad,
        apilable: l.apilable !== false,
        max_apilado: n(l.max_apilado) > 0 ? n(l.max_apilado) : l.apilable === false ? 1 : APILADO_DEFECTO,
        color: l.color,
      }
    })
}

function Uso({ etiqueta, pct }: { etiqueta: string; pct: number }) {
  const excede = pct > 100
  const alto = !excede && pct >= PCT_CASI_LLENO
  return (
    <div className={`vh3d-uso${excede ? ' vh3d-uso--excede' : alto ? ' vh3d-uso--alto' : ''}`}>
      <span className="vh3d-uso-texto">
        {excede && <AlertTriangle size={12} aria-hidden />}
        {alto && <Gauge size={12} aria-hidden />}
        {etiqueta}: {Number.isFinite(pct) ? `${Math.round(pct)}%` : '—'}
        {excede ? ' · excede' : alto ? ' · casi lleno' : ''}
      </span>
      <span className="vh3d-medidor" aria-hidden>
        <span style={{ width: `${Math.min(100, Math.max(0, Number.isFinite(pct) ? pct : 100))}%` }} />
      </span>
    </div>
  )
}

export default function SelectorModelo(props: SelectorModeloProps) {
  const { modelos, actualId, cargaKg, volumenM3, onElegir, ocupado = false, lineas, bloquearSiNoAguanta = false } = props
  const [eligiendo, setEligiendo] = useState<string | null>(null)
  const [elegidoLocal, setElegidoLocal] = useState<string | null>(null)
  const elegidoId = props.elegidoId !== undefined ? props.elegidoId : elegidoLocal
  const base = useId()
  const bloqueado = ocupado || eligiendo !== null
  const carga = Math.max(0, Number(cargaKg) || 0)
  const volumen = Math.max(0, Number(volumenM3) || 0)

  /** cajas que no caben por medidas en cada modelo (sin contar el peso: eso ya se revisa aparte) */
  const noCabenPorMedidas = useMemo(() => {
    const r = new Map<string, number>()
    if (!lineas?.length) return r
    const items = itemsDeLineas(lineas)
    if (!items.length) return r
    for (const m of modelos) {
      try {
        const res = empacar(
          {
            largo_cm: Math.round(n(m.largo_m) * 100),
            ancho_cm: Math.round(n(m.ancho_m) * 100),
            alto_cm: Math.round(n(m.alto_m) * 100),
            capacidad_kg: Number.POSITIVE_INFINITY,
          },
          items,
        )
        const faltan = res.no_colocadas.reduce((s, x) => s + x.cantidad, 0)
        if (faltan > 0) r.set(m.id, faltan)
      } catch (e) {
        console.error('SelectorModelo: no se pudo revisar el acomodo', e)
      }
    }
    return r
  }, [modelos, lineas])

  const elegir = async (id: string) => {
    setEligiendo(id)
    setElegidoLocal(id)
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
          const faltan = noCabenPorMedidas.get(m.id) ?? 0
          if (faltan > 0) razones.push(`${fmtNum(faltan)} ${faltan === 1 ? 'caja no cabe' : 'cajas no caben'} por medidas (acomodo demo)`)
          const noAguanta = razones.length > 0
          const restringido = bloquearSiNoAguanta && noAguanta && !esActual
          const idTitulo = `${base}-${m.id}-t`
          const idRazon = `${base}-${m.id}-r`
          const texto = restringido ? 'No disponible' : esElegido ? 'Elegido' : noAguanta ? 'Probar (no aguanta)' : 'Elegir'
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
                <div className="vh3d-usos" role="group" aria-label="Uso con la carga actual">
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
                    variante={esActual || noAguanta ? 'secundario' : 'primario'}
                    tam="sm"
                    className={`vh3d-modelo-boton${restringido ? ' vh3d-modelo-boton--restringido' : ''}`}
                    disabled={bloqueado}
                    aria-disabled={restringido || undefined}
                    cargando={eligiendo === m.id}
                    aria-describedby={noAguanta ? idRazon : undefined}
                    aria-label={`${texto}: ${m.nombre}${esActual ? ' (modelo actual)' : ''}`}
                    title={noAguanta ? `${restringido ? 'No disponible' : 'No aguanta'}: ${razones.join('; ')}` : undefined}
                    icono={esElegido ? <CheckCircle2 size={15} aria-hidden /> : noAguanta ? <AlertTriangle size={15} aria-hidden /> : undefined}
                    onClick={() => {
                      if (!restringido) void elegir(m.id)
                    }}
                  >
                    {texto}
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
