// Vista 1D del peso: medidores de peso/volumen vs capacidad y distribución a lo largo de la caja de carga.
// Sin librerías de gráficas: solo CSS. Todos los números con fmtKg / fmtPct / fmtNum.
import { useId, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, Crosshair, DoorOpen, OctagonAlert, PackageX, Truck } from 'lucide-react'
import type { ModeloVehiculo } from '../../lib/api'
import type { ResultadoEmpaque } from '../../lib/empaque'
import { fmtKg, fmtNum, fmtPct } from '../../lib/format'
import { EtiquetaDemo } from '../ui'
import './Peso1D.css'

/** Constantes de ajuste rápido (umbrales, escala y geometría aproximada de ejes para la estimación demo). */
const CONFIG = {
  /** % de capacidad a partir del cual se avisa "Cerca del límite" */
  umbralCercaPct: 90,
  /** marcas dibujadas sobre las barras (% de la capacidad) */
  marcasPct: [80, 100],
  /** la pista de peso muestra al menos hasta este % de la capacidad (deja ver la zona de exceso) */
  escalaPesoPct: 115,
  /** la pista de volumen muestra hasta este % (el volumen no puede exceder la caja) */
  escalaVolumenPct: 100,
  /** número de tramos de la tira longitudinal (debe coincidir con empaque.distribucion) */
  tramos: 10,
  /**
   * Geometría aproximada para estimar el reparto de la carga entre ejes (DEMO, no es una báscula).
   * delantero_m: posición del eje delantero en metros respecto a la pared frontal de la caja (negativo = bajo la cabina).
   * trasero_frac: posición del eje trasero (o centro del tándem) como fracción del largo interior de la caja.
   */
  ejes: {
    van: { delantero_m: -1.0, trasero_frac: { 2: 0.62, 3: 0.6 } as Record<number, number> },
    cabina: { delantero_m: -1.3, trasero_frac: { 2: 0.68, 3: 0.64 } as Record<number, number> },
  },
  /** decimales para metros y m³ */
  decimalesM: 2,
} as const

export interface Peso1DProps {
  empaque: ResultadoEmpaque
  capacidadKg: number
  volumenMaxM3: number
  largoCm: number
  modelo?: ModeloVehiculo | null
  /** Título opcional de la tarjeta (por defecto "Peso y espacio") */
  titulo?: string
  /** Oculta la tira longitudinal y el reparto entre ejes (solo medidores) */
  soloMedidores?: boolean
  className?: string
}

type Tono = 'normal' | 'cerca' | 'excede'

const r = (v: number, d = 0) => {
  const f = 10 ** d
  return Math.round(v * f) / f
}
const fmtM = (m: number) => `${fmtNum(r(m, CONFIG.decimalesM))} m`
const fmtM3 = (m3: number) => `${fmtNum(r(m3, CONFIG.decimalesM))} m³`
const kg = (v: number) => fmtKg(r(v, v !== 0 && Math.abs(v) < 10 ? 1 : 0))
const pct = (v: number) => fmtPct(r(v, 1))
const fin = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

export default function Peso1D({
  empaque, capacidadKg, volumenMaxM3, largoCm, modelo, titulo = 'Peso y espacio', soloMedidores = false, className,
}: Peso1DProps) {
  const idBase = useId()
  const peso = Math.max(0, fin(empaque?.peso_kg))
  const vol = Math.max(0, fin(empaque?.volumen_m3))
  const cap = Math.max(0, fin(capacidadKg))
  const volMax = Math.max(0, fin(volumenMaxM3))
  const largo = Math.max(0, fin(largoCm))

  const pctPeso = cap > 0 ? (peso / cap) * 100 : peso > 0 ? Infinity : 0
  const pctVol = volMax > 0 ? (vol / volMax) * 100 : 0
  const excedeKg = Math.max(0, peso - cap)
  const excede = cap > 0 ? peso > cap : peso > 0
  const tono: Tono = excede ? 'excede' : pctPeso >= CONFIG.umbralCercaPct ? 'cerca' : 'normal'
  const tonoVol: Tono = vol > volMax && volMax > 0 ? 'excede' : pctVol >= CONFIG.umbralCercaPct ? 'cerca' : 'normal'
  const libreKg = Math.max(0, cap - peso)
  const libreM3 = Math.max(0, volMax - vol)
  const sinLugar = (empaque?.no_colocadas ?? []).reduce((s, n) => s + fin(n.cantidad), 0)

  const estado: { icono: ReactNode; texto: string; detalle: string } =
    tono === 'excede'
      ? {
          icono: <OctagonAlert aria-hidden />,
          texto: `Excede por ${kg(excedeKg)}`,
          detalle: cap > 0 ? `Lleva ${pct(pctPeso)} de la capacidad. Baja carga antes de salir.` : 'La unidad no tiene capacidad registrada.',
        }
      : tono === 'cerca'
        ? { icono: <AlertTriangle aria-hidden />, texto: 'Cerca del límite', detalle: `Lleva ${pct(pctPeso)} de la capacidad.` }
        : { icono: <CheckCircle2 aria-hidden />, texto: 'Dentro de capacidad', detalle: `Lleva ${pct(pctPeso)} de la capacidad.` }

  return (
    <section className={`p1d${className ? ` ${className}` : ''}`} aria-labelledby={`${idBase}-t`}>
      <header className="p1d__cab">
        <h3 id={`${idBase}-t`} className="p1d__titulo">{titulo}</h3>
        {modelo ? (
          <span className="p1d__modelo">
            <Truck aria-hidden /> {modelo.nombre}
          </span>
        ) : null}
      </header>

      <div className={`p1d-estado p1d-estado--${tono}`} role="status" aria-live="polite">
        {estado.icono}
        <div>
          <strong>{estado.texto}</strong>
          <span className="p1d-estado__detalle">{estado.detalle}</span>
        </div>
      </div>

      <Medidor
        id={`${idBase}-peso`}
        etiqueta="Peso a bordo"
        valor={peso}
        maximo={cap}
        escalaPct={CONFIG.escalaPesoPct}
        tono={tono}
        fmt={kg}
        conZonaExceso
      />
      <Medidor
        id={`${idBase}-vol`}
        etiqueta="Volumen ocupado"
        valor={vol}
        maximo={volMax}
        escalaPct={CONFIG.escalaVolumenPct}
        tono={tonoVol}
        fmt={fmtM3}
      />

      <p className="p1d-libre">
        <span className="p1d-libre__k">Aún caben:</span>{' '}
        <strong>{kg(libreKg)}</strong> · <strong>{fmtM3(libreM3)}</strong>
        <span className="p1d-libre__nota"> (volumen libre teórico; confirma en la vista 3D si cabe una caja más)</span>
      </p>

      {sinLugar > 0 ? (
        <p className="p1d-aviso">
          <PackageX aria-hidden /> {fmtNum(sinLugar)} {sinLugar === 1 ? 'caja quedó' : 'cajas quedaron'} sin lugar dentro de la caja de carga.
        </p>
      ) : null}

      {soloMedidores ? null : (
        <>
          <TiraLongitudinal idBase={idBase} empaque={empaque} largoCm={largo} peso={peso} modelo={modelo ?? null} />
        </>
      )}
    </section>
  )
}

/* ───────────────────────── Medidor (barra 1D con role="meter") ───────────────────────── */

function Medidor({
  id, etiqueta, valor, maximo, escalaPct, tono, fmt, conZonaExceso = false,
}: {
  id: string; etiqueta: string; valor: number; maximo: number; escalaPct: number; tono: Tono
  fmt: (v: number) => string; conZonaExceso?: boolean
}) {
  const escala = Math.max(maximo * (escalaPct / 100), valor * 1.02, 1e-9)
  const pos = (v: number) => Math.min(100, Math.max(0, (v / escala) * 100))
  const p = maximo > 0 ? (valor / maximo) * 100 : 0
  const dentro = Math.min(valor, maximo)
  const exceso = valor > maximo && maximo > 0
  const texto = maximo > 0
    ? `${fmt(valor)} de ${fmt(maximo)} (${pct(p)})${exceso ? `, excede por ${fmt(valor - maximo)}` : ''}`
    : `${fmt(valor)}; sin capacidad registrada`

  return (
    <div className={`p1d-med p1d-med--${tono}`}>
      <div className="p1d-med__cab">
        <span id={`${id}-l`} className="p1d-med__etq">{etiqueta}</span>
        <span className="p1d-med__val" aria-hidden>
          <strong>{fmt(valor)}</strong> de {maximo > 0 ? fmt(maximo) : '—'} · {maximo > 0 ? pct(p) : '—'}
        </span>
      </div>
      <div
        className="p1d-pista"
        role="meter"
        aria-labelledby={`${id}-l`}
        aria-valuemin={0}
        aria-valuemax={r(Math.max(maximo, valor), 2)}
        aria-valuenow={r(valor, 2)}
        aria-valuetext={texto}
      >
        {conZonaExceso && maximo > 0 ? (
          <span className="p1d-pista__zona" style={{ left: `${pos(maximo)}%`, width: `${100 - pos(maximo)}%` }} aria-hidden />
        ) : null}
        <span className="p1d-pista__relleno" style={{ width: `${pos(dentro)}%` }} aria-hidden />
        {exceso ? (
          <span
            className="p1d-pista__exceso"
            style={{ left: `${pos(maximo)}%`, width: `${pos(valor) - pos(maximo)}%` }}
            aria-hidden
          />
        ) : null}
        {maximo > 0
          ? CONFIG.marcasPct.map((m) => (
              <span key={m} className={`p1d-pista__marca${m === 100 ? ' p1d-pista__marca--max' : ''}`} style={{ left: `${pos((maximo * m) / 100)}%` }} aria-hidden />
            ))
          : null}
      </div>
      {maximo > 0 ? (
        <div className="p1d-escala" aria-hidden>
          <span style={{ left: 0 }} className="p1d-escala__ini">0</span>
          {CONFIG.marcasPct.map((m) => (
            <span key={m} style={{ left: `${pos((maximo * m) / 100)}%` }} className={m === 100 ? 'p1d-escala__max' : undefined}>
              {fmtPct(m)}
            </span>
          ))}
        </div>
      ) : null}
      <p className="p1d-sr">{etiqueta}: {texto}</p>
    </div>
  )
}

/* ───────────────────────── Tira longitudinal + reparto entre ejes ───────────────────────── */

function TiraLongitudinal({
  idBase, empaque, largoCm, peso, modelo,
}: { idBase: string; empaque: ResultadoEmpaque; largoCm: number; peso: number; modelo: ModeloVehiculo | null }) {
  const n = CONFIG.tramos
  const dist = Array.from({ length: n }, (_, i) => Math.max(0, fin(empaque?.distribucion?.[i])))
  const totalDist = dist.reduce((s, v) => s + v, 0)
  const maxTramo = Math.max(...dist, 0)
  const largoM = largoCm / 100
  const tramoM = largoM / n

  // Centro de gravedad longitudinal (cm): del empaque; si no viene, se estima con la distribución por tramos.
  const cg = empaque?.centro_gravedad ?? null
  let cgX: number | null = cg && Number.isFinite(cg.x) ? cg.x : null
  if (cgX == null && totalDist > 0 && largoCm > 0) {
    cgX = dist.reduce((s, v, i) => s + v * ((i + 0.5) * (largoCm / n)), 0) / totalDist
  }
  const cgPct = cgX != null && largoCm > 0 ? Math.min(100, Math.max(0, (cgX / largoCm) * 100)) : null
  const idxMax = maxTramo > 0 ? dist.indexOf(maxTramo) : -1

  // Lateral (requiere ancho del modelo) y altura del CG.
  const anchoCm = modelo ? modelo.ancho_m * 100 : null
  const lateralCm = cg && anchoCm != null && Number.isFinite(cg.z) ? cg.z - anchoCm / 2 : null
  const alturaM = cg && Number.isFinite(cg.y) ? cg.y / 100 : null

  // Reparto estimado eje delantero / trasero (palanca simple sobre la carga útil; DEMO).
  const geo = CONFIG.ejes[modelo?.carroceria ?? 'cabina']
  const nEjes = modelo?.ejes ?? 2
  const xf = geo.delantero_m
  const xr = (geo.trasero_frac[nEjes] ?? geo.trasero_frac[2]) * largoM
  const cargaParaEjes = totalDist > 0 ? totalDist : peso
  let reparto: { del: number; tras: number; delKg: number; trasKg: number; trasEje: boolean } | null = null
  if (cgX != null && cargaParaEjes > 0 && xr > xf) {
    const bruto = (cgX / 100 - xf) / (xr - xf)
    const tras = Math.min(1, Math.max(0, bruto))
    reparto = { del: 1 - tras, tras, delKg: (1 - tras) * cargaParaEjes, trasKg: tras * cargaParaEjes, trasEje: bruto > 1 }
  }
  const ejeTrasPct = largoM > 0 ? Math.min(100, Math.max(0, (xr / largoM) * 100)) : null

  const sinCarga = totalDist <= 0 && cgX == null

  return (
    <div className="p1d-dist">
      <div className="p1d-dist__cab">
        <h4 id={`${idBase}-d`}>Distribución a lo largo de la caja</h4>
        {largoM > 0 ? <span className="p1d-dist__largo">Largo interior {fmtM(largoM)}</span> : null}
      </div>

      {sinCarga ? (
        <p className="p1d-vacio">Sin carga acomodada: agrega producto para ver la distribución.</p>
      ) : (
        <>
          <div className="p1d-tira-marco">
            <div className="p1d-tira__ext p1d-tira__ext--ini" aria-hidden>
              <Truck /> <span>Cabina</span>
            </div>
            <div
              className="p1d-tira"
              role="img"
              aria-labelledby={`${idBase}-d`}
              aria-describedby={`${idBase}-dt`}
              style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}
            >
              {dist.map((v, i) => {
                const h = maxTramo > 0 ? (v / maxTramo) * 100 : 0
                const rango = `${fmtM(i * tramoM)}–${fmtM((i + 1) * tramoM)}`
                return (
                  <div
                    key={i}
                    className={`p1d-tramo${i === idxMax ? ' p1d-tramo--max' : ''}`}
                    title={`Tramo ${i + 1} (${rango}): ${kg(v)}`}
                  >
                    <span className="p1d-tramo__kg">{v > 0 ? fmtNum(r(v)) : ''}</span>
                    <span className="p1d-tramo__barra" style={{ height: `${h}%` }} />
                    <span className="p1d-tramo__n">{i + 1}</span>
                  </div>
                )
              })}
              {cgPct != null ? (
                <div className="p1d-cg" style={{ left: `${cgPct}%` }} aria-hidden>
                  <span className="p1d-cg__etq">
                    <Crosshair /> CG
                  </span>
                </div>
              ) : null}
              {ejeTrasPct != null && ejeTrasPct > 0 && ejeTrasPct < 100 ? (
                <div className="p1d-eje" style={{ left: `${ejeTrasPct}%` }} aria-hidden title="Eje trasero (posición aproximada)">
                  <span className="p1d-eje__rueda" />
                </div>
              ) : null}
            </div>
            <div className="p1d-tira__ext p1d-tira__ext--fin" aria-hidden>
              <DoorOpen /> <span>Puertas</span>
            </div>
          </div>
          <div className="p1d-tira__leyenda" aria-hidden>
            <span><i className="p1d-ley p1d-ley--barra" /> kg por tramo</span>
            <span><i className="p1d-ley p1d-ley--cg" /> centro de gravedad</span>
            {ejeTrasPct != null && ejeTrasPct > 0 && ejeTrasPct < 100 ? (
              <span><i className="p1d-ley p1d-ley--eje" /> eje trasero (aprox.)</span>
            ) : null}
          </div>

          <ul className="p1d-datos">
            {cgX != null ? (
              <li>
                <span>Centro de gravedad</span>
                <strong>
                  {fmtM(cgX / 100)} desde la pared frontal
                  {alturaM != null ? ` · ${fmtM(alturaM)} sobre el piso` : ''}
                  {lateralCm != null
                    ? Math.abs(lateralCm) < 1
                      ? ' · centrado'
                      : ` · ${fmtNum(r(Math.abs(lateralCm)))} cm a la ${lateralCm > 0 ? 'derecha' : 'izquierda'}`
                    : ''}
                </strong>
              </li>
            ) : null}
            {idxMax >= 0 ? (
              <li>
                <span>Tramo más cargado</span>
                <strong>
                  {idxMax + 1} ({fmtM(idxMax * tramoM)}–{fmtM((idxMax + 1) * tramoM)}) · {kg(maxTramo)}
                </strong>
              </li>
            ) : null}
          </ul>

          <table className="p1d-sr" id={`${idBase}-dt`}>
            <caption>Kilos por tramo, de la cabina (tramo 1) a las puertas (tramo {n})</caption>
            <thead>
              <tr><th scope="col">Tramo</th><th scope="col">Desde la pared frontal</th><th scope="col">Peso</th></tr>
            </thead>
            <tbody>
              {dist.map((v, i) => (
                <tr key={i}>
                  <th scope="row">{i + 1}</th>
                  <td>{fmtM(i * tramoM)} a {fmtM((i + 1) * tramoM)}</td>
                  <td>{kg(v)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {reparto ? (
            <div className="p1d-ejes">
              <div className="p1d-ejes__cab">
                <h4 id={`${idBase}-e`}>Reparto de la carga entre ejes</h4>
                <EtiquetaDemo>Estimación (demo)</EtiquetaDemo>
              </div>
              <div
                className="p1d-ejes__barra"
                role="img"
                aria-labelledby={`${idBase}-e`}
                aria-describedby={`${idBase}-et`}
              >
                <span className="p1d-ejes__del" style={{ width: `${reparto.del * 100}%` }} />
                <span className="p1d-ejes__tras" style={{ width: `${reparto.tras * 100}%` }} />
              </div>
              <div className="p1d-ejes__val" id={`${idBase}-et`}>
                <span>
                  <strong>Eje delantero:</strong> {kg(reparto.delKg)} ({pct(reparto.del * 100)})
                </span>
                <span>
                  <strong>Eje{nEjes >= 3 ? 's' : ''} trasero{nEjes >= 3 ? 's (tándem)' : ''}:</strong> {kg(reparto.trasKg)} ({pct(reparto.tras * 100)})
                </span>
              </div>
              {reparto.trasEje ? (
                <p className="p1d-aviso">
                  <AlertTriangle aria-hidden /> El centro de gravedad queda detrás del eje trasero: el eje delantero se aligera. Recorre carga hacia la cabina.
                </p>
              ) : null}
              <p className="p1d-nota">
                Cálculo aproximado con la posición típica de los ejes para este tipo de unidad; solo considera la carga, no el peso del vehículo. No sustituye una báscula.
              </p>
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
