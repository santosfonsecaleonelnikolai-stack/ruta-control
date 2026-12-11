// CONTRATO: silueta lateral en SVG de un modelo (para galerías, sin WebGL), proporcional a sus dimensiones.
// Escala COMÚN por defecto (largoReferenciaM): un tortón se ve más largo que una van en la misma galería.
// Vista lateral con el frente a la IZQUIERDA (como el eje x del 3D: cabina en x<0, puertas en x=largo_m).
//
// Este archivo es además la FUENTE ÚNICA de la geometría del vehículo (MEDIDAS_VEHICULO, alturaPiso, disposicion,
// colorSeguro). ModeloVehiculo3D la importa de aquí: este módulo NO carga three.js, así la galería sigue ligera y
// la silueta y el 3D nunca se desfasan al ajustar medidas.
import { useId } from 'react'
import type { ModeloVehiculo } from '../../lib/api'
import { fmtKg, fmtNum } from '../../lib/format'

/* ─────────────── MEDIDAS geométricas compartidas con el 3D (ajustar aquí; en metros) ─────────────── */
/** Medidas de carrocería que usan TANTO ModeloVehiculo3D (vía su CONFIG) COMO esta silueta. */
export const MEDIDAS_VEHICULO = {
  /** grosor de paredes, techo y puertas de la caja */
  grosorPared: 0.04,
  /** grosor del piso de carga, por debajo de y=0 */
  grosorPiso: 0.06,
  /** hueco entre la cabina y la caja seca (carrocería 'cabina') */
  separacionCabina: 0.12,
  /** altura del piso de carga sobre el suelo, por clase de unidad */
  alturaPiso: { van: 0.55, camioneta: 0.8, camion: 1.05 },
  rueda: {
    radio: { van: 0.3, camioneta: 0.38, camion: 0.5 },
    ancho: { van: 0.2, camioneta: 0.21, camion: 0.27 },
  },
  /** carrocería 'van' (alturas sobre el suelo, largos en m) */
  van: { largoCabina: 1.65, cofre: 0.62, alturaCofre: 1.0, inclinacion: 0.72, despeje: 0.3, ejeDelantero: 0.66, ejeTraseroFrac: 0.6 },
  /** carrocería 'cabina' por tipo de unidad (alturas sobre el suelo) */
  cabina: {
    camioneta: { largo: 2.25, cofre: 0.95, alturaCofre: 1.2, alto: 2.15, inclinacion: 0.5, despeje: 0.48, ejeDelantero: 0.8, ancho: 2.0 },
    camion: { largo: 2.05, cofre: 0.42, alturaCofre: 1.45, alto: 2.9, inclinacion: 0.3, despeje: 0.6, ejeDelantero: 0.95, ancho: 2.45 },
  },
  /** posición del eje trasero como fracción del largo de la caja (carrocería 'cabina') */
  ejeTraseroFrac: 0.62,
  separacionTandem: 1.3,
  /** franja roja de marca: altura del centro como fracción de alto_m y alto de la franja */
  franja: { alturaRel: 0.3, alto: 0.16 },
  /** espejos laterales: largo del brazo, distancia del costado de la cabina al centro del espejo, ancho y alto */
  espejo: { brazo: 0.2, separacion: 0.22, ancho: 0.16, alto: { van: 0.2, camioneta: 0.2, camion: 0.38 } },
  /** faros: en van, distancia bajo el cofre; en cabina, fracción entre el despeje y el cofre */
  faro: { bajoCofreVan: 0.16, fraccionCabina: 0.35 },
}

export type ClaseVehiculo = 'van' | 'camioneta' | 'camion'

export function claseVehiculo(m: ModeloVehiculo): ClaseVehiculo {
  return m.carroceria === 'van' ? 'van' : m.tipo === 'camion' ? 'camion' : 'camioneta'
}

/** Altura del piso de carga sobre el suelo (m). */
export function alturaPiso(m: ModeloVehiculo): number {
  return MEDIDAS_VEHICULO.alturaPiso[claseVehiculo(m)]
}

/** El verde está prohibido por marca: un color verdoso del catálogo se sustituye por el respaldo (blanco).
 *  HSL calculado en sRGB (el espacio del hex), igual para el 3D y la silueta. */
export function colorSeguro(hex: string | null | undefined, respaldo = '#ffffff'): string {
  const v = (hex ?? '').trim().replace(/^#/, '').toLowerCase()
  if (!/^[0-9a-f]{6}$/.test(v)) return respaldo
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

/* ───────────────────────── disposición paramétrica (sin three.js) ───────────────────────── */
export interface Eje { x: number; doble: boolean; delantero: boolean; z: number; zInt: number }
export interface PerfilCabina {
  xr: number; xf: number; ancho: number; yb: number; yCofre: number; cofre: number; yTecho: number
  wsBase: [number, number]; wsTop: [number, number]; yCintura: number
  /** altura del centro de los faros */
  yFaro: number
}
export interface Disposicion {
  L: number; W: number; H: number; t: number; piso: number; hp: number; gY: number
  R: number; tw: number; mitadCaja: number; esVan: boolean; esCamion: boolean
  cab: PerfilCabina; ejes: Eje[]; rielZ: number; rielAlto: number
  /** caja envolvente exterior (m, coords del vehículo), espejos incluidos */
  xMin: number; xMax: number; yMax: number; mitadMax: number
}

/** Medidas derivadas (posiciones de cabina, ejes, ruedas, envolvente). Útil para encuadrar cámaras. */
export function disposicion(m: ModeloVehiculo): Disposicion {
  const M = MEDIDAS_VEHICULO
  const L = Math.max(0.5, Number(m.largo_m) || 0.5)
  const W = Math.max(0.5, Number(m.ancho_m) || 0.5)
  const H = Math.max(0.5, Number(m.alto_m) || 0.5)
  const t = M.grosorPared
  const piso = M.grosorPiso
  const hp = alturaPiso(m)
  const gY = -hp
  const esVan = m.carroceria === 'van'
  const esCamion = m.tipo === 'camion'
  const clase = claseVehiculo(m)
  const R = esVan
    ? Math.min(M.rueda.radio.van, (hp - 0.02) / 2)
    : Math.min(M.rueda.radio[clase], (hp - piso - 0.04) / 2)
  const tw = M.rueda.ancho[clase]
  const mitadCaja = W / 2 + t

  let cab: PerfilCabina
  let ejeDel: number
  let fracTrasero: number
  if (esVan) {
    const c = M.van
    const xr = -t
    const xf = xr - c.largoCabina
    const yTecho = H + t
    const yb = gY + c.despeje
    const yCofre = gY + c.alturaCofre
    const wsBase: [number, number] = [xf + c.cofre, gY + c.alturaCofre + 0.12]
    const yWsTop = Math.min(yTecho - 0.06, wsBase[1] + 1.05)
    const wsTop: [number, number] = [wsBase[0] + c.inclinacion, yWsTop]
    cab = {
      xr, xf, ancho: 2 * mitadCaja, yb, yCofre, cofre: c.cofre, yTecho, wsBase, wsTop, yCintura: wsBase[1] + 0.04,
      yFaro: yCofre - M.faro.bajoCofreVan,
    }
    ejeDel = xf + c.ejeDelantero
    fracTrasero = c.ejeTraseroFrac
  } else {
    const c = M.cabina[esCamion ? 'camion' : 'camioneta']
    const xr = -t - M.separacionCabina
    const xf = xr - c.largo
    const ancho = Math.min(2 * mitadCaja, c.ancho)
    const yTecho = gY + c.alto
    const yb = gY + c.despeje
    const yCofre = gY + c.alturaCofre
    const wsBase: [number, number] = [xf + c.cofre, gY + c.alturaCofre + 0.06]
    const wsTop: [number, number] = [wsBase[0] + c.inclinacion, yTecho - 0.08]
    cab = {
      xr, xf, ancho, yb, yCofre, cofre: c.cofre, yTecho, wsBase, wsTop, yCintura: wsBase[1] + 0.06,
      yFaro: yb + (yCofre - yb) * M.faro.fraccionCabina,
    }
    ejeDel = xf + c.ejeDelantero
    fracTrasero = M.ejeTraseroFrac
  }

  // ejes traseros (3 ejes = doble eje trasero / tándem)
  const nTras = Math.max(1, Math.round(Number(m.ejes) || 2) - 1)
  const sep = Math.max(M.separacionTandem, 2 * R + 0.25)
  const centro = L * fracTrasero
  const xs: number[] = []
  for (let i = 0; i < nTras; i++) xs.push(centro + (i - (nTras - 1) / 2) * sep)
  const maxX = L + t - R - 0.25
  const corr = Math.min(0, maxX - xs[xs.length - 1])
  const doble = !esVan
  const zSimpleVan = mitadCaja - tw / 2 - 0.02
  const zExt = mitadCaja - tw / 2
  const zInt = zExt - tw - 0.025
  const ejes: Eje[] = [
    {
      x: ejeDel, doble: false, delantero: true,
      z: esVan ? zSimpleVan : cab.ancho / 2 - tw / 2 + 0.03,
      zInt: esVan ? zSimpleVan : cab.ancho / 2 - tw / 2 + 0.03,
    },
    ...xs.map((x) => ({ x: x + corr, doble, delantero: false, z: esVan ? zSimpleVan : zExt, zInt: esVan ? zSimpleVan : zInt })),
  ]

  // el espejo es lo más ancho de la unidad: su cara exterior define la envolvente lateral
  const alcanceEspejo = M.espejo.separacion + M.espejo.ancho / 2 + 0.02
  return {
    L, W, H, t, piso, hp, gY, R, tw, mitadCaja, esVan, esCamion, cab, ejes,
    rielZ: Math.min(0.45, W * 0.22),
    rielAlto: esCamion ? 0.2 : 0.16,
    xMin: cab.xf - 0.14,
    xMax: L + t + 0.16,
    yMax: Math.max(H + t, cab.yTecho),
    mitadMax: Math.max(mitadCaja, cab.ancho / 2 + alcanceEspejo),
  }
}

/* ───────────────────────── CONFIG visual de la silueta (ajustar aquí) ───────────────────────── */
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
  /** true: el SVG es decorativo (aria-hidden, sin title/desc). Úsalo cuando el texto de al lado ya nombra el modelo y sus datos. */
  decorativa?: boolean
  /** true (default): las medidas del catálogo son de referencia y la descripción accesible lo indica con «(demo)» */
  demo?: boolean
}

/** número con hasta 2 decimales, formato del proyecto */
const n2 = (v: number) => fmtNum(Math.round(v * 100) / 100)

export default function SiluetaVehiculo(props: SiluetaVehiculoProps) {
  const { modelo, destacado = false, escalaComun = true, className, decorativa = false, demo = true } = props
  const C = CONFIG_SILUETA
  const M = MEDIDAS_VEHICULO
  const w = props.ancho ?? 200
  const h = props.alto ?? 80
  const idBase = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const idTitulo = `sv-t-${idBase}`
  const idDesc = `sv-d-${idBase}`
  const idClip = `sv-c-${idBase}`

  const g = disposicion(modelo)
  const cab = g.cab
  const gY = g.gY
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
        [g.L + g.t, cab.yb], [cab.xf, cab.yb], [cab.xf, cab.yCofre - 0.1], [cab.xf + 0.1, cab.yCofre], cab.wsBase, cab.wsTop,
        [cab.wsTop[0] + 0.14, cab.yTecho], [g.L + g.t, cab.yTecho],
      ]
    : [
        [cab.xr, cab.yb], [cab.xf, cab.yb], [cab.xf, cab.yCofre - 0.1], [cab.xf + 0.1, cab.yCofre], cab.wsBase, cab.wsTop,
        [cab.wsTop[0] + 0.14, cab.yTecho], [cab.xr - 0.05, cab.yTecho], [cab.xr, cab.yTecho - 0.05],
      ]
  const dCuerpo = `M${pts.map(([x, y]) => `${f(X(x))},${f(Y(y))}`).join('L')}Z`

  const xWs = (y: number) => cab.wsBase[0] + ((cab.wsTop[0] - cab.wsBase[0]) * (y - cab.wsBase[1])) / (cab.wsTop[1] - cab.wsBase[1] || 1)
  const yv0 = cab.yCintura
  const yv1 = cab.wsTop[1] - 0.06
  const xvTras = cab.xr - 0.14
  const dVentana = `M${f(X(xvTras))},${f(Y(yv0))}L${f(X(xWs(yv0) + 0.1))},${f(Y(yv0))}L${f(X(xWs(yv1) + 0.1))},${f(Y(yv1))}L${f(X(xvTras))},${f(Y(yv1))}Z`

  const yFranja = g.H * M.franja.alturaRel
  const ra = g.R + 0.07
  const yRiel = -g.piso - 0.08
  const altoFaro = 0.15
  const volumen = Number(modelo.volumen_m3) || g.L * g.W * g.H
  const titulo = `${modelo.nombre}`
  const descripcion =
    `${g.esVan ? 'Van de cuerpo integrado' : 'Cabina con caja seca'}; caja interior ${n2(g.L)} × ${n2(g.W)} × ${n2(g.H)} m` +
    ` (${n2(volumen)} m³), carga útil ${fmtKg(Number(modelo.capacidad_kg))}, ${g.ejes.length} ejes` +
    (demo ? ' (demo)' : '') +
    (destacado ? '. Seleccionado.' : '.')

  const a11y = decorativa
    ? { 'aria-hidden': true as const, focusable: 'false' as const }
    : { role: 'img', 'aria-labelledby': idTitulo, 'aria-describedby': idDesc }

  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      {...a11y}
      className={className}
      style={{ display: 'block', maxWidth: '100%', height: 'auto' }}
    >
      {!decorativa && <title id={idTitulo}>{titulo}</title>}
      {!decorativa && <desc id={idDesc}>{descripcion}</desc>}
      <defs>
        <clipPath id={idClip}>
          <path d={dCuerpo} />
        </clipPath>
      </defs>

      {/* suelo */}
      <line x1={C.margen / 2} x2={w - C.margen / 2} y1={sueloPx + 0.5} y2={sueloPx + 0.5} stroke={destacado ? C.colores.marca : C.colores.suelo} strokeWidth={destacado ? 2 : 1} strokeDasharray={destacado ? undefined : '3 3'} />

      {/* chasis (cabina separada) */}
      {!g.esVan && (
        <rect x={f(X(cab.xf + 0.2))} y={f(Y(yRiel))} width={f((g.L + g.t - cab.xf - 0.2) * s)} height={Math.max(1, f(g.rielAlto * s))} fill={C.colores.chasis} />
      )}

      {/* caja de carga */}
      <rect
        x={f(X(-g.t))} y={f(Y(g.H + g.t))} width={f((g.L + 2 * g.t) * s)} height={f((g.H + g.t + g.piso) * s)}
        rx={Math.min(3, 0.05 * s)} fill={colorCaja} stroke={trazo} strokeOpacity={opTrazo} strokeWidth={anchoTrazo}
      />

      {/* cabina / cuerpo integrado */}
      <path d={dCuerpo} fill={colorCuerpo} stroke={trazo} strokeOpacity={opTrazo} strokeWidth={anchoTrazo} strokeLinejoin="round" />
      <path d={dVentana} fill={C.colores.vidrio} />
      <line x1={f(X(cab.wsBase[0]))} y1={f(Y(cab.wsBase[1]))} x2={f(X(cab.wsTop[0]))} y2={f(Y(cab.wsTop[1]))} stroke={C.colores.vidrio} strokeWidth={Math.max(1.2, 0.05 * s)} strokeLinecap="round" />
      {/* franja roja de marca */}
      <rect x={f(X(0.06))} y={f(Y(yFranja + M.franja.alto / 2))} width={f((g.L - 0.12) * s)} height={Math.max(1.2, f(M.franja.alto * s))} fill={C.colores.marca} />
      {/* costura de puertas traseras */}
      <line x1={f(X(g.L))} x2={f(X(g.L))} y1={f(Y(g.H))} y2={f(Y(0.02))} stroke={C.colores.trazo} strokeOpacity={0.35} strokeWidth={0.8} />

      {/* frente: faro (misma altura que en el 3D) y defensa; trasera: calavera */}
      <rect x={f(X(cab.xf) - Math.max(1, 0.04 * s))} y={f(Y(cab.yFaro + altoFaro / 2))} width={Math.max(1.5, f(0.05 * s))} height={Math.max(1.5, f(altoFaro * s))} fill={C.colores.faro} stroke={C.colores.trazo} strokeOpacity={0.4} strokeWidth={0.5} />
      <rect x={f(X(cab.xf - 0.12))} y={f(Y(cab.yb + 0.19))} width={f(0.14 * s)} height={Math.max(1.5, f(0.24 * s))} fill={C.colores.defensa} />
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
