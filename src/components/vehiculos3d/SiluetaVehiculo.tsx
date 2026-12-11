// CONTRATO: silueta lateral en SVG de un modelo (para galerías, sin WebGL), proporcional a sus dimensiones.
// Escala COMÚN por defecto (largoReferenciaM): un tortón se ve más largo que una van en la misma galería.
// Vista lateral con el frente a la IZQUIERDA (como el eje x del 3D: cabina en x<0, puertas en x=largo_m).
// Las medidas de cabina/ruedas replican las de ModeloVehiculo3D (no se importa ese módulo para no cargar three.js).
import { useId } from 'react'
import type { ModeloVehiculo } from '../../lib/api'

/* ───────────────────────── CONFIG visual (ajustar aquí) ───────────────────────── */
export const CONFIG_SILUETA = {
  /** metros que caben a lo ancho del SVG con escala común (≈ tortón completo + margen) */
  largoReferenciaM: 12.5,
  /** metros que caben a lo alto del SVG con escala común */
  altoReferenciaM: 4.1,
  margen: 6,
  colores: {
    marca: '#C41230',
    trazo: '#171717',
    suelo: '#d4d4d4',
    cajaSeca: '#f3f3f3',
    chasis: '#2b2b2b',
    vidrio: '#25303b',
    llanta: '#1c1c1c',
    rin: '#c9ccd1',
    centro: '#8d9298',
    defensa: '#5a5d61',
    faro: '#fff2c4',
    salpicadera: '#3a3a3a',
  },
  trazo: { normal: 1.1, destacado: 2.4 },
  // medidas espejo de ModeloVehiculo3D.CONFIG
  grosorPared: 0.04,
  grosorPiso: 0.06,
  separacionCabina: 0.12,
  rueda: { radio: { van: 0.3, camioneta: 0.38, camion: 0.5 } },
  van: { largoCabina: 1.65, cofre: 0.62, alturaCofre: 1.0, inclinacion: 0.72, despeje: 0.3, ejeDelantero: 0.66, ejeTraseroFrac: 0.6 },
  cabina: {
    camioneta: { largo: 2.25, cofre: 0.95, alturaCofre: 1.2, alto: 2.15, inclinacion: 0.5, despeje: 0.48, ejeDelantero: 0.8 },
    camion: { largo: 2.05, cofre: 0.42, alturaCofre: 1.45, alto: 2.9, inclinacion: 0.3, despeje: 0.6, ejeDelantero: 0.95 },
  },
  ejeTraseroFrac: 0.62,
  separacionTandem: 1.3,
  franja: { alturaRel: 0.3, alto: 0.16 },
}

export interface SiluetaVehiculoProps {
  modelo: ModeloVehiculo
  ancho?: number
  alto?: number
  destacado?: boolean
  /** true (default): misma escala para todos los modelos; false: ajusta el vehículo al recuadro */
  escalaComun?: boolean
  /** metros representados a lo ancho con escala común (default CONFIG_SILUETA.largoReferenciaM) */
  largoReferenciaM?: number
  className?: string
}

/** Igual que alturaPiso() de ModeloVehiculo3D (duplicado para no importar three.js). */
function alturaPisoLocal(m: ModeloVehiculo): number {
  return m.carroceria === 'van' ? 0.55 : m.tipo === 'camion' ? 1.05 : 0.8
}

/** El verde está prohibido por marca: un color verdoso se sustituye por blanco. */
function colorSeguro(hex: string | null | undefined, respaldo = '#ffffff'): string {
  const v = (hex ?? '').trim().replace(/^#/, '')
  if (!/^[0-9a-f]{6}$/i.test(v)) return respaldo
  const r = parseInt(v.slice(0, 2), 16) / 255
  const g = parseInt(v.slice(2, 4), 16) / 255
  const b = parseInt(v.slice(4, 6), 16) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const dd = max - min
  if (dd < 1e-6) return `#${v}`
  const s = l > 0.5 ? dd / (2 - max - min) : dd / (max + min)
  let h = max === r ? (g - b) / dd + (g < b ? 6 : 0) : max === g ? (b - r) / dd + 2 : (r - g) / dd + 4
  h *= 60
  return h >= 70 && h <= 170 && s > 0.2 && l > 0.08 && l < 0.92 ? respaldo : `#${v}`
}

const n1 = (v: number) => (Math.round(v * 100) / 100).toLocaleString('es-MX')

interface Layout {
  L: number; W: number; H: number; t: number; piso: number; hp: number; R: number; esVan: boolean; esCamion: boolean
  xr: number; xf: number; yb: number; yCofre: number; yTecho: number; wsBase: [number, number]; wsTop: [number, number]
  yCintura: number; ejes: { x: number; delantero: boolean }[]; xMin: number; xMax: number; yMax: number
}

function calcular(m: ModeloVehiculo): Layout {
  const C = CONFIG_SILUETA
  const L = Math.max(0.5, Number(m.largo_m) || 0.5)
  const W = Math.max(0.5, Number(m.ancho_m) || 0.5)
  const H = Math.max(0.5, Number(m.alto_m) || 0.5)
  const t = C.grosorPared
  const piso = C.grosorPiso
  const hp = alturaPisoLocal(m)
  const gY = -hp
  const esVan = m.carroceria === 'van'
  const esCamion = m.tipo === 'camion'
  const clase = esVan ? 'van' : esCamion ? 'camion' : 'camioneta'
  const R = esVan ? Math.min(C.rueda.radio.van, (hp - 0.02) / 2) : Math.min(C.rueda.radio[clase], (hp - piso - 0.04) / 2)
  let xr: number, xf: number, yb: number, yCofre: number, yTecho: number, ejeDel: number, frac: number
  let wsBase: [number, number], wsTop: [number, number], yCintura: number
  if (esVan) {
    const c = C.van
    xr = -t
    xf = xr - c.largoCabina
    yTecho = H + t
    yb = gY + c.despeje
    yCofre = gY + c.alturaCofre
    wsBase = [xf + c.cofre, gY + c.alturaCofre + 0.12]
    wsTop = [wsBase[0] + c.inclinacion, Math.min(yTecho - 0.06, wsBase[1] + 1.05)]
    yCintura = wsBase[1] + 0.04
    ejeDel = xf + c.ejeDelantero
    frac = c.ejeTraseroFrac
  } else {
    const c = C.cabina[esCamion ? 'camion' : 'camioneta']
    xr = -t - C.separacionCabina
    xf = xr - c.largo
    yTecho = gY + c.alto
    yb = gY + c.despeje
    yCofre = gY + c.alturaCofre
    wsBase = [xf + c.cofre, gY + c.alturaCofre + 0.06]
    wsTop = [wsBase[0] + c.inclinacion, yTecho - 0.08]
    yCintura = wsBase[1] + 0.06
    ejeDel = xf + c.ejeDelantero
    frac = C.ejeTraseroFrac
  }
  const nTras = Math.max(1, Math.round(Number(m.ejes) || 2) - 1)
  const sep = Math.max(C.separacionTandem, 2 * R + 0.25)
  const xs: number[] = []
  for (let i = 0; i < nTras; i++) xs.push(L * frac + (i - (nTras - 1) / 2) * sep)
  const corr = Math.min(0, L + t - R - 0.25 - xs[xs.length - 1])
  return {
    L, W, H, t, piso, hp, R, esVan, esCamion, xr, xf, yb, yCofre, yTecho, wsBase, wsTop, yCintura,
    ejes: [{ x: ejeDel, delantero: true }, ...xs.map((x) => ({ x: x + corr, delantero: false }))],
    xMin: xf - 0.14, xMax: L + t + 0.16, yMax: Math.max(H + t, yTecho),
  }
}

export default function SiluetaVehiculo(props: SiluetaVehiculoProps) {
  const { modelo, destacado = false, escalaComun = true, className } = props
  const C = CONFIG_SILUETA
  const w = props.ancho ?? 200
  const h = props.alto ?? 80
  const idBase = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const idTitulo = `sv-t-${idBase}`
  const idDesc = `sv-d-${idBase}`
  const idClip = `sv-c-${idBase}`

  const g = calcular(modelo)
  const gY = -g.hp
  const largoTotal = g.xMax - g.xMin
  const altoTotal = g.yMax - gY
  const disponibleW = w - 2 * C.margen
  const disponibleH = h - 2 * C.margen
  const refL = escalaComun ? Math.max(props.largoReferenciaM ?? C.largoReferenciaM, largoTotal) : largoTotal
  const refH = escalaComun ? Math.max(C.altoReferenciaM, altoTotal) : altoTotal
  const s = Math.max(0.1, Math.min(disponibleW / refL, disponibleH / refH))
  const ox = (w - largoTotal * s) / 2
  const sueloPx = h - C.margen
  const X = (x: number) => ox + (x - g.xMin) * s
  const Y = (y: number) => sueloPx - (y - gY) * s
  const f = (v: number) => Math.round(v * 10) / 10

  const colorCuerpo = colorSeguro(modelo.color)
  const colorCaja = g.esVan ? colorCuerpo : C.colores.cajaSeca
  const trazo = destacado ? C.colores.marca : C.colores.trazo
  const anchoTrazo = destacado ? C.trazo.destacado : C.trazo.normal
  const opTrazo = destacado ? 1 : 0.55

  // perfil del cuerpo: cabina (carrocería 'cabina') o cuerpo integrado (van)
  const pts: [number, number][] = g.esVan
    ? [
        [g.L + g.t, g.yb], [g.xf, g.yb], [g.xf, g.yCofre - 0.1], [g.xf + 0.1, g.yCofre], g.wsBase, g.wsTop,
        [g.wsTop[0] + 0.14, g.yTecho], [g.L + g.t, g.yTecho],
      ]
    : [
        [g.xr, g.yb], [g.xf, g.yb], [g.xf, g.yCofre - 0.1], [g.xf + 0.1, g.yCofre], g.wsBase, g.wsTop,
        [g.wsTop[0] + 0.14, g.yTecho], [g.xr - 0.05, g.yTecho], [g.xr, g.yTecho - 0.05],
      ]
  const dCuerpo = `M${pts.map(([x, y]) => `${f(X(x))},${f(Y(y))}`).join('L')}Z`

  const xWs = (y: number) => g.wsBase[0] + ((g.wsTop[0] - g.wsBase[0]) * (y - g.wsBase[1])) / (g.wsTop[1] - g.wsBase[1] || 1)
  const yv0 = g.yCintura
  const yv1 = g.wsTop[1] - 0.06
  const xvTras = g.xr - 0.14
  const dVentana = `M${f(X(xvTras))},${f(Y(yv0))}L${f(X(xWs(yv0) + 0.1))},${f(Y(yv0))}L${f(X(xWs(yv1) + 0.1))},${f(Y(yv1))}L${f(X(xvTras))},${f(Y(yv1))}Z`

  const yFranja = g.H * C.franja.alturaRel
  const ra = g.R + 0.07
  const yRiel = -g.piso - 0.08
  const titulo = `${modelo.nombre}`
  const descripcion =
    `${g.esVan ? 'Van de cuerpo integrado' : 'Cabina con caja seca'}; caja interior ${n1(g.L)} × ${n1(g.W)} × ${n1(g.H)} m` +
    ` (${n1(Number(modelo.volumen_m3) || g.L * g.W * g.H)} m³), carga útil ${Number(modelo.capacidad_kg).toLocaleString('es-MX')} kg, ${g.ejes.length} ejes` +
    (destacado ? '. Seleccionado.' : '.')

  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-labelledby={idTitulo}
      aria-describedby={idDesc}
      className={className}
      style={{ display: 'block', maxWidth: '100%', height: 'auto' }}
    >
      <title id={idTitulo}>{titulo}</title>
      <desc id={idDesc}>{descripcion}</desc>
      <defs>
        <clipPath id={idClip}>
          <path d={dCuerpo} />
        </clipPath>
      </defs>

      {/* suelo */}
      <line x1={C.margen / 2} x2={w - C.margen / 2} y1={sueloPx + 0.5} y2={sueloPx + 0.5} stroke={destacado ? C.colores.marca : C.colores.suelo} strokeWidth={destacado ? 2 : 1} strokeDasharray={destacado ? undefined : '3 3'} />

      {/* chasis (cabina separada) */}
      {!g.esVan && (
        <rect x={f(X(g.xf + 0.2))} y={f(Y(yRiel))} width={f((g.L + g.t - g.xf - 0.2) * s)} height={Math.max(1, f(0.2 * s))} fill={C.colores.chasis} />
      )}

      {/* caja de carga */}
      <rect
        x={f(X(-g.t))} y={f(Y(g.H + g.t))} width={f((g.L + 2 * g.t) * s)} height={f((g.H + g.t + g.piso) * s)}
        rx={Math.min(3, 0.05 * s)} fill={colorCaja} stroke={trazo} strokeOpacity={opTrazo} strokeWidth={anchoTrazo}
      />

      {/* cabina / cuerpo integrado */}
      <path d={dCuerpo} fill={colorCuerpo} stroke={trazo} strokeOpacity={opTrazo} strokeWidth={anchoTrazo} strokeLinejoin="round" />
      <path d={dVentana} fill={C.colores.vidrio} />
      <line x1={f(X(g.wsBase[0]))} y1={f(Y(g.wsBase[1]))} x2={f(X(g.wsTop[0]))} y2={f(Y(g.wsTop[1]))} stroke={C.colores.vidrio} strokeWidth={Math.max(1.2, 0.05 * s)} strokeLinecap="round" />
      {/* franja roja de marca */}
      <rect x={f(X(0.06))} y={f(Y(yFranja + C.franja.alto / 2))} width={f((g.L - 0.12) * s)} height={Math.max(1.2, f(C.franja.alto * s))} fill={C.colores.marca} />
      {/* costura de puertas traseras */}
      <line x1={f(X(g.L))} x2={f(X(g.L))} y1={f(Y(g.H))} y2={f(Y(0.02))} stroke={C.colores.trazo} strokeOpacity={0.35} strokeWidth={0.8} />

      {/* frente: faro y defensa; trasera: calavera */}
      <rect x={f(X(g.xf) - Math.max(1, 0.04 * s))} y={f(Y(g.yCofre - (g.esVan ? 0.1 : 0.45)))} width={Math.max(1.5, f(0.05 * s))} height={Math.max(1.5, f(0.15 * s))} fill={C.colores.faro} stroke={C.colores.trazo} strokeOpacity={0.4} strokeWidth={0.5} />
      <rect x={f(X(g.xf - 0.12))} y={f(Y(g.yb + 0.19))} width={f(0.14 * s)} height={Math.max(1.5, f(0.24 * s))} fill={C.colores.defensa} />
      <rect
        x={f(X(g.L + g.t))} y={f(Y(g.esVan ? gY + 0.52 : -g.piso))} width={Math.max(1.5, f(0.1 * s))} height={Math.max(1.5, f((g.esVan ? 0.2 : 0.22) * s))}
        fill={g.esVan ? C.colores.defensa : C.colores.chasis}
      />
      <rect x={f(X(g.L + g.t) + Math.max(1, 0.06 * s))} y={f(Y(g.esVan ? gY + 0.47 : -g.piso - 0.06))} width={Math.max(1.2, f(0.04 * s))} height={Math.max(1.2, f(0.1 * s))} fill={C.colores.marca} />

      {/* salpicaderas (recortadas al cuerpo) y ruedas */}
      <g clipPath={`url(#${idClip})`}>
        {g.ejes.map((e, i) => (
          <circle key={`a${i}`} cx={f(X(e.x))} cy={f(Y(gY + g.R))} r={f(ra * s)} fill={C.colores.salpicadera} />
        ))}
      </g>
      {g.ejes.map((e, i) => (
        <g key={`r${i}`}>
          <circle cx={f(X(e.x))} cy={f(Y(gY + g.R))} r={f(g.R * s)} fill={C.colores.llanta} />
          <circle cx={f(X(e.x))} cy={f(Y(gY + g.R))} r={f(g.R * 0.6 * s)} fill={C.colores.rin} />
          <circle cx={f(X(e.x))} cy={f(Y(gY + g.R))} r={Math.max(0.8, f(g.R * 0.18 * s))} fill={C.colores.centro} />
        </g>
      ))}
    </svg>
  )
}
