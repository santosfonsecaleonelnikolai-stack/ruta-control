// CONTRATO: vehículo 3D paramétrico (React Three Fiber) a partir de un ModeloVehiculo del catálogo.
// Convención en METROS: el interior de la caja de carga va de x=0 (pared frontal, junto a la cabina) a x=largo_m (puertas),
// de y=0 (piso de carga) a y=alto_m, y de z=-ancho_m/2 a z=+ancho_m/2. La cabina queda en x<0 y el suelo en y=-alturaPiso(modelo).
// Paredes, techo, piso y puertas quedan SIEMPRE por fuera de ese volumen interior.
import { memo, useEffect, useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import type { ThreeEvent } from '@react-three/fiber'
import type { ModeloVehiculo } from '../../lib/api'

/* ───────────────────────── CONFIG visual (ajustar aquí) ───────────────────────── */
export const CONFIG = {
  /** grosor de paredes, techo y puertas de la caja (m) */
  grosorPared: 0.04,
  /** grosor del piso de carga, por debajo de y=0 (m) */
  grosorPiso: 0.06,
  /** hueco entre la cabina y la caja seca (carrocería 'cabina') */
  separacionCabina: 0.12,
  /** opacidad de paredes/techo/puertas cuando transparente=true */
  opacidadTransparente: 0.16,
  /** opacidad de franja y rótulos cuando transparente=true */
  opacidadDetalleTransparente: 0.45,
  /** color de la caja seca en carrocería 'cabina' (null = usa modelo.color) */
  colorCajaSeca: '#f3f3f3' as string | null,
  colores: {
    marca: '#C41230',
    piso: '#a39787',
    pisoJunta: '#857a6e',
    marco: '#c9ccd1',
    chasis: '#2b2b2b',
    llanta: '#1c1c1c',
    rin: '#c9ccd1',
    rinCentro: '#8d9298',
    vidrio: '#25303b',
    defensa: '#5a5d61',
    cromo: '#d9dce0',
    parrilla: '#26282b',
    faro: '#fff6dc',
    calavera: '#C41230',
    direccional: '#f2a516',
    lodera: '#151515',
    bisagra: '#6b6f74',
    contorno: '#C41230',
    textoRotulo: '#171717',
  },
  /** emisivo rojo sutil sobre la carrocería cuando seleccionado=true */
  emisivoSeleccion: 0.2,
  puertas: {
    /** apertura máxima (rad) — ~250° abatidas hacia los lados */
    anguloAbierto: (250 * Math.PI) / 180,
    /** velocidad del lerp (1/s): más alto = más rápido */
    velocidad: 3.2,
  },
  rueda: {
    radio: { van: 0.3, camioneta: 0.38, camion: 0.5 },
    ancho: { van: 0.2, camioneta: 0.21, camion: 0.27 },
    segmentos: 28,
  },
  /** carrocería 'van' (alturas sobre el suelo, largos en m) */
  van: { largoCabina: 1.65, cofre: 0.62, alturaCofre: 1.0, inclinacion: 0.72, despeje: 0.3, ejeDelantero: 0.66, ejeTraseroFrac: 0.6 },
  /** carrocería 'cabina' por tipo de unidad (alturas sobre el suelo) */
  cabina: {
    camioneta: { largo: 2.25, cofre: 0.95, alturaCofre: 1.2, alto: 2.15, inclinacion: 0.5, despeje: 0.48, ejeDelantero: 0.8, ancho: 2.0 },
    camion: { largo: 2.05, cofre: 0.42, alturaCofre: 1.45, alto: 2.9, inclinacion: 0.3, despeje: 0.6, ejeDelantero: 0.95, ancho: 2.45 },
  },
  ejeTraseroFrac: 0.62,
  separacionTandem: 1.3,
  /** franja roja de marca: altura del centro como fracción de alto_m y alto de la franja (m) */
  franja: { alturaRel: 0.3, alto: 0.16 },
  rotulo: { texto: 'RUTA CONTROL', mostrar: true },
}

/** Altura del piso de carga sobre el suelo (m). */
export function alturaPiso(m: ModeloVehiculo): number {
  return m.carroceria === 'van' ? 0.55 : m.tipo === 'camion' ? 1.05 : 0.8
}

export interface ModeloVehiculo3DProps {
  modelo: ModeloVehiculo
  codigo: string
  /** paredes de la caja translúcidas para ver la carga */
  transparente?: boolean
  /** puertas traseras abiertas */
  puertasAbiertas?: boolean
  seleccionado?: boolean
  onClick?: () => void
  /** proyectar/recibir sombras (requiere shadows en el Canvas). Default true */
  sombras?: boolean
  /** rótulos con el código (costados, techo y placas). Default true */
  rotulos?: boolean
}

/* ───────────────────────── geometrías compartidas ───────────────────────── */
const GEO = {
  caja: new THREE.BoxGeometry(1, 1, 1),
  /** cilindro unitario (radio 1, alto 1) con eje en Z: para ruedas y ejes */
  cilZ: new THREE.CylinderGeometry(1, 1, 1, CONFIG.rueda.segmentos).rotateX(Math.PI / 2),
  /** cilindro unitario con eje en X: tanque de combustible */
  cilX: new THREE.CylinderGeometry(1, 1, 1, 20).rotateZ(Math.PI / 2),
  /** cilindro unitario con eje en Y: bisagras y barras de cierre */
  cilY: new THREE.CylinderGeometry(1, 1, 1, 10),
  plano: new THREE.PlaneGeometry(1, 1),
}

const std = (color: string, roughness = 0.5, metalness = 0.1, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra })

/** Materiales estáticos compartidos por todas las unidades. */
const MAT = {
  marco: std(CONFIG.colores.marco, 0.35, 0.6),
  chasis: std(CONFIG.colores.chasis, 0.7, 0.3),
  llanta: std(CONFIG.colores.llanta, 0.9, 0),
  rin: std(CONFIG.colores.rin, 0.3, 0.75),
  rinCentro: std(CONFIG.colores.rinCentro, 0.4, 0.6),
  vidrio: std(CONFIG.colores.vidrio, 0.12, 0.55, { side: THREE.DoubleSide }),
  defensa: std(CONFIG.colores.defensa, 0.5, 0.4),
  cromo: std(CONFIG.colores.cromo, 0.2, 0.85),
  parrilla: std(CONFIG.colores.parrilla, 0.6, 0.3),
  faro: std(CONFIG.colores.faro, 0.2, 0.1, { emissive: CONFIG.colores.faro, emissiveIntensity: 0.55 }),
  calavera: std(CONFIG.colores.calavera, 0.3, 0.1, { emissive: CONFIG.colores.calavera, emissiveIntensity: 0.45 }),
  direccional: std(CONFIG.colores.direccional, 0.3, 0.1, { emissive: CONFIG.colores.direccional, emissiveIntensity: 0.35 }),
  lodera: std(CONFIG.colores.lodera, 0.95, 0),
  bisagra: std(CONFIG.colores.bisagra, 0.4, 0.7),
}

/** El verde está prohibido por marca: un color verdoso del catálogo se sustituye por blanco. */
export function colorSeguro(hex: string | null | undefined, respaldo = '#ffffff'): string {
  const v = (hex ?? '').trim()
  if (!/^#?[0-9a-f]{6}$/i.test(v)) return respaldo
  const c = new THREE.Color(v.startsWith('#') ? v : `#${v}`)
  const hsl = { h: 0, s: 0, l: 0 }
  c.getHSL(hsl)
  const h = hsl.h * 360
  return h >= 70 && h <= 170 && hsl.s > 0.2 && hsl.l > 0.08 && hsl.l < 0.92 ? respaldo : `#${c.getHexString()}`
}

/* ───────────────────────── disposición paramétrica ───────────────────────── */
interface Eje { x: number; doble: boolean; delantero: boolean; z: number; zInt: number }
interface PerfilCabina {
  xr: number; xf: number; ancho: number; yb: number; yCofre: number; cofre: number; yTecho: number
  wsBase: [number, number]; wsTop: [number, number]; yCintura: number
}
export interface Disposicion {
  L: number; W: number; H: number; t: number; piso: number; hp: number; gY: number
  R: number; tw: number; mitadCaja: number; esVan: boolean; esCamion: boolean
  cab: PerfilCabina; ejes: Eje[]; rielZ: number; rielAlto: number
  /** caja envolvente exterior (m, coords del vehículo) */
  xMin: number; xMax: number; yMax: number; mitadMax: number
}

/** Medidas derivadas (posiciones de cabina, ejes, ruedas, envolvente). Útil para encuadrar cámaras. */
export function disposicion(m: ModeloVehiculo): Disposicion {
  const L = Math.max(0.5, Number(m.largo_m) || 0.5)
  const W = Math.max(0.5, Number(m.ancho_m) || 0.5)
  const H = Math.max(0.5, Number(m.alto_m) || 0.5)
  const t = CONFIG.grosorPared
  const piso = CONFIG.grosorPiso
  const hp = alturaPiso(m)
  const gY = -hp
  const esVan = m.carroceria === 'van'
  const esCamion = m.tipo === 'camion'
  const clase = esVan ? 'van' : esCamion ? 'camion' : 'camioneta'
  const R = esVan
    ? Math.min(CONFIG.rueda.radio.van, (hp - 0.02) / 2)
    : Math.min(CONFIG.rueda.radio[clase], (hp - piso - 0.04) / 2)
  const tw = CONFIG.rueda.ancho[clase]
  const mitadCaja = W / 2 + t

  let cab: PerfilCabina
  let ejeDel: number
  let fracTrasero: number
  if (esVan) {
    const c = CONFIG.van
    const xr = -t
    const xf = xr - c.largoCabina
    const yTecho = H + t
    const wsBase: [number, number] = [xf + c.cofre, gY + c.alturaCofre + 0.12]
    const yWsTop = Math.min(yTecho - 0.06, wsBase[1] + 1.05)
    const wsTop: [number, number] = [wsBase[0] + c.inclinacion, yWsTop]
    cab = { xr, xf, ancho: 2 * mitadCaja, yb: gY + c.despeje, yCofre: gY + c.alturaCofre, cofre: c.cofre, yTecho, wsBase, wsTop, yCintura: wsBase[1] + 0.04 }
    ejeDel = xf + c.ejeDelantero
    fracTrasero = c.ejeTraseroFrac
  } else {
    const c = CONFIG.cabina[esCamion ? 'camion' : 'camioneta']
    const xr = -t - CONFIG.separacionCabina
    const xf = xr - c.largo
    const ancho = Math.min(2 * mitadCaja, c.ancho)
    const yTecho = gY + c.alto
    const wsBase: [number, number] = [xf + c.cofre, gY + c.alturaCofre + 0.06]
    const wsTop: [number, number] = [wsBase[0] + c.inclinacion, yTecho - 0.08]
    cab = { xr, xf, ancho, yb: gY + c.despeje, yCofre: gY + c.alturaCofre, cofre: c.cofre, yTecho, wsBase, wsTop, yCintura: wsBase[1] + 0.06 }
    ejeDel = xf + c.ejeDelantero
    fracTrasero = CONFIG.ejeTraseroFrac
  }

  // ejes traseros (3 ejes = doble eje trasero / tándem)
  const nTras = Math.max(1, Math.round(Number(m.ejes) || 2) - 1)
  const sep = Math.max(CONFIG.separacionTandem, 2 * R + 0.25)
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

  return {
    L, W, H, t, piso, hp, gY, R, tw, mitadCaja, esVan, esCamion, cab, ejes,
    rielZ: Math.min(0.45, W * 0.22),
    rielAlto: esCamion ? 0.2 : 0.16,
    xMin: cab.xf - 0.14,
    xMax: L + t + 0.16,
    yMax: Math.max(H + t, cab.yTecho),
    mitadMax: Math.max(mitadCaja, cab.ancho / 2 + (esCamion ? 0.32 : 0.24)),
  }
}

/** Puntos (x,y) de un arco de salpicadera sobre una rueda, recortado en yTope. */
function arcoRueda(ax: number, cy: number, ra: number, yb: number, yTope: number): [number, number][] {
  const s = (yb - cy) / ra
  if (s >= 1 || s <= -1) return []
  const a0 = Math.asin(s)
  const pts: [number, number][] = []
  const n = 18
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((Math.PI - 2 * a0) * i) / n
    pts.push([ax + ra * Math.cos(a), Math.min(cy + ra * Math.sin(a), yTope)])
  }
  return pts
}

/** Perfil lateral (XY) de la cabina o del cuerpo de la van, extruido a lo ancho. */
function geometriaCuerpo(d: Disposicion): THREE.ExtrudeGeometry {
  const { cab, gY, R, piso, t, L, esVan } = d
  const ra = R + 0.07
  const yTope = esVan ? -piso - 0.006 : cab.yTecho - 0.3
  const xTrasera = esVan ? L + t : cab.xr
  const pts: [number, number][] = [[xTrasera, cab.yb]]
  // borde inferior hacia el frente, con salpicaderas sobre las ruedas que caen bajo este cuerpo
  const ejes = [...d.ejes].filter((e) => e.x - ra < xTrasera && e.x + ra > cab.xf).sort((a, b) => b.x - a.x)
  for (const e of ejes) pts.push(...arcoRueda(e.x, gY + R, ra, cab.yb, yTope))
  // frente: parrilla, cofre, parabrisas, techo
  pts.push(
    [cab.xf, cab.yb], [cab.xf, cab.yCofre - 0.1], [cab.xf + 0.1, cab.yCofre], cab.wsBase, cab.wsTop,
    [cab.wsTop[0] + 0.14, cab.yTecho],
  )
  if (esVan) pts.push([cab.xr, cab.yTecho], [cab.xr, -piso], [L + t, -piso])
  else pts.push([cab.xr - 0.05, cab.yTecho], [cab.xr, cab.yTecho - 0.05])
  // sin puntos repetidos (un segmento de largo 0 rompe el bisel de ExtrudeGeometry)
  const limpios = pts.filter((q, i) => {
    const prev = i === 0 ? pts[pts.length - 1] : pts[i - 1]
    return Math.hypot(q[0] - prev[0], q[1] - prev[1]) > 1e-3
  })
  const s = new THREE.Shape(limpios.map(([x, y]) => new THREE.Vector2(x, y)))
  const bisel = 0.02
  const g = new THREE.ExtrudeGeometry(s, {
    depth: cab.ancho - 2 * bisel, bevelEnabled: true, bevelThickness: bisel, bevelSize: bisel, bevelSegments: 2, curveSegments: 6,
  })
  g.translate(0, 0, -(cab.ancho / 2 - bisel))
  g.computeVertexNormals()
  return g
}

/** x del parabrisas a una altura y (interpolación lineal sobre su pendiente). */
function xParabrisas(c: PerfilCabina, y: number) {
  const k = (y - c.wsBase[1]) / (c.wsTop[1] - c.wsBase[1] || 1)
  return c.wsBase[0] + (c.wsTop[0] - c.wsBase[0]) * k
}

function geometriaVentanaLateral(c: PerfilCabina, xTrasera: number): THREE.ShapeGeometry {
  const y0 = c.yCintura
  const y1 = c.wsTop[1] - 0.06
  const s = new THREE.Shape()
  s.moveTo(xTrasera, y0)
  s.lineTo(xParabrisas(c, y0) + 0.1, y0)
  s.lineTo(xParabrisas(c, y1) + 0.1, y1)
  s.lineTo(xTrasera, y1)
  s.closePath()
  return new THREE.ShapeGeometry(s)
}

/* ───────────────────────── texturas de rótulos (canvas, sin red) ───────────────────────── */
function texturaCanvas(w: number, h: number, dibujar: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const cv = document.createElement('canvas')
  cv.width = w
  cv.height = h
  const ctx = cv.getContext('2d')
  if (!ctx) return null
  dibujar(ctx)
  const tex = new THREE.CanvasTexture(cv)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

function rectRedondeado(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

const FUENTE = 'system-ui, "Segoe UI", Roboto, Arial, sans-serif'

function texturaRotulo(codigo: string) {
  return texturaCanvas(1024, 224, (ctx) => {
    ctx.fillStyle = 'rgba(255,255,255,0.94)'
    rectRedondeado(ctx, 4, 4, 1016, 216, 28)
    ctx.fill()
    ctx.fillStyle = CONFIG.colores.marca
    rectRedondeado(ctx, 4, 4, 40, 216, 20)
    ctx.fill()
    ctx.fillRect(24, 4, 20, 216)
    ctx.fillStyle = CONFIG.colores.marca
    ctx.font = `800 56px ${FUENTE}`
    ctx.textBaseline = 'middle'
    ctx.fillText(CONFIG.rotulo.texto, 78, 66)
    ctx.fillStyle = CONFIG.colores.textoRotulo
    ctx.font = `800 104px ${FUENTE}`
    ctx.fillText(codigo.toUpperCase(), 76, 152, 920)
  })
}

function texturaPlaca(codigo: string) {
  return texturaCanvas(256, 128, (ctx) => {
    ctx.fillStyle = '#ffffff'
    rectRedondeado(ctx, 2, 2, 252, 124, 14)
    ctx.fill()
    ctx.lineWidth = 6
    ctx.strokeStyle = CONFIG.colores.textoRotulo
    rectRedondeado(ctx, 5, 5, 246, 118, 12)
    ctx.stroke()
    ctx.fillStyle = CONFIG.colores.marca
    ctx.fillRect(5, 5, 246, 26)
    ctx.fillStyle = '#ffffff'
    ctx.font = `700 18px ${FUENTE}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('MÉXICO', 128, 19)
    ctx.fillStyle = CONFIG.colores.textoRotulo
    ctx.font = `800 52px ${FUENTE}`
    ctx.fillText(codigo.toUpperCase(), 128, 82, 232)
  })
}

function texturaPiso() {
  return texturaCanvas(256, 256, (ctx) => {
    ctx.fillStyle = CONFIG.colores.piso
    ctx.fillRect(0, 0, 256, 256)
    ctx.strokeStyle = CONFIG.colores.pisoJunta
    ctx.lineWidth = 3
    for (let i = 0; i <= 4; i++) {
      ctx.beginPath()
      ctx.moveTo(0, i * 64)
      ctx.lineTo(256, i * 64)
      ctx.stroke()
    }
    ctx.lineWidth = 2
    for (let i = 0; i < 4; i++) {
      const x = (i % 2) * 128 + 40
      ctx.beginPath()
      ctx.moveTo(x, i * 64)
      ctx.lineTo(x, i * 64 + 64)
      ctx.stroke()
    }
  })
}

/* ───────────────────────── piezas ───────────────────────── */
type V3 = [number, number, number]
interface Sombra { castShadow?: boolean; receiveShadow?: boolean }

/** Caja de tamaño s centrada en p (usa la geometría unitaria compartida). */
function Pieza({ p, s, m, r, sh }: { p: V3; s: V3; m: THREE.Material; r?: V3; sh?: Sombra }) {
  return <mesh geometry={GEO.caja} material={m} position={p} scale={s} rotation={r} {...sh} />
}

function Rueda({ x, y, z, R, tw, sh, interior }: { x: number; y: number; z: number; R: number; tw: number; sh: Sombra; interior?: boolean }) {
  return (
    <group position={[x, y, z]}>
      <mesh geometry={GEO.cilZ} material={MAT.llanta} scale={[R, R, tw]} {...sh} />
      {!interior && (
        <>
          <mesh geometry={GEO.cilZ} material={MAT.rin} scale={[R * 0.6, R * 0.6, tw + 0.012]} />
          <mesh geometry={GEO.cilZ} material={MAT.rinCentro} scale={[R * 0.42, R * 0.42, tw + 0.018]} />
          <mesh geometry={GEO.cilZ} material={MAT.cromo} scale={[R * 0.16, R * 0.16, tw + 0.05]} />
        </>
      )}
    </group>
  )
}

/** Hoja de puerta trasera abatible. lado=+1 hoja en z>0 (bisagra en +z), lado=-1 en z<0. */
function HojaPuerta({ d, lado, refGrupo, matPuerta, matFranja, sh }: {
  d: Disposicion; lado: 1 | -1; refGrupo: RefObject<THREE.Group | null>; matPuerta: THREE.Material; matFranja: THREE.Material; sh: Sombra
}) {
  const { L, H, t, mitadCaja } = d
  const anchoHoja = mitadCaja - 0.004
  const altoHoja = H + t
  const zc = (-lado * anchoHoja) / 2
  const yFr = H * CONFIG.franja.alturaRel
  return (
    <group ref={refGrupo} position={[L + t, 0, lado * mitadCaja]}>
      <Pieza p={[-t / 2, altoHoja / 2, zc]} s={[t, altoHoja, anchoHoja]} m={matPuerta} sh={sh} />
      <Pieza p={[0.004, yFr, zc]} s={[0.006, CONFIG.franja.alto, anchoHoja]} m={matFranja} />
      {/* bisagras */}
      {[0.15, 0.5, 0.85].map((k) => (
        <mesh key={k} geometry={GEO.cilY} material={MAT.bisagra} position={[0.012, altoHoja * k, 0]} scale={[0.022, 0.12, 0.022]} />
      ))}
      {/* barras de cierre y manija */}
      {[0.3, 0.72].map((k) => (
        <mesh key={k} geometry={GEO.cilY} material={MAT.marco} position={[0.016, altoHoja / 2, -lado * anchoHoja * k]} scale={[0.013, altoHoja - 0.1, 0.013]} />
      ))}
      <Pieza p={[0.03, altoHoja * 0.45, -lado * anchoHoja * 0.72]} s={[0.025, 0.04, 0.16]} m={MAT.cromo} />
    </group>
  )
}

/* ───────────────────────── componente ───────────────────────── */
function ModeloVehiculo3D(props: ModeloVehiculo3DProps) {
  const { modelo, codigo, transparente = false, puertasAbiertas = false, seleccionado = false, onClick } = props
  const sombras = props.sombras ?? true
  const rotulos = (props.rotulos ?? true) && CONFIG.rotulo.mostrar
  const d = useMemo(() => disposicion(modelo), [modelo])
  const { L, W, H, t, piso, gY, R, tw, mitadCaja, cab, esVan, esCamion } = d

  const colorCuerpo = colorSeguro(modelo.color)
  const colorCaja = esVan ? colorCuerpo : colorSeguro(CONFIG.colorCajaSeca ?? modelo.color)

  /* geometrías dependientes de medidas (memoizadas y liberadas) */
  const geos = useMemo(() => {
    const cuerpo = geometriaCuerpo(d)
    const ventana = geometriaVentanaLateral(cab, cab.xr - 0.14)
    const env = new THREE.BoxGeometry(d.xMax - d.xMin + 0.06, d.yMax - d.gY + 0.06, 2 * d.mitadMax + 0.06)
    const contorno = new THREE.EdgesGeometry(env)
    env.dispose()
    return { cuerpo, ventana, contorno }
  }, [d, cab])
  useEffect(() => () => { geos.cuerpo.dispose(); geos.ventana.dispose(); geos.contorno.dispose() }, [geos])

  /* materiales dinámicos (color del modelo, transparencia, selección) */
  const mats = useMemo(() => {
    const em = seleccionado ? { emissive: new THREE.Color(CONFIG.colores.marca), emissiveIntensity: CONFIG.emisivoSeleccion } : {}
    const transp = transparente
      ? { transparent: true, opacity: CONFIG.opacidadTransparente, depthWrite: false, side: THREE.DoubleSide }
      : {}
    const detalle = transparente ? { transparent: true, opacity: CONFIG.opacidadDetalleTransparente, depthWrite: false } : {}
    const pisoTex = texturaPiso()
    if (pisoTex) {
      pisoTex.wrapS = pisoTex.wrapT = THREE.RepeatWrapping
      pisoTex.repeat.set(L / 1.2, W / 0.6)
    }
    return {
      cuerpo: std(colorCuerpo, 0.42, 0.2, em),
      pared: std(colorCaja, 0.5, esVan ? 0.2 : 0.1, { ...em, ...transp }),
      marcoCaja: esVan ? std(colorCuerpo, 0.42, 0.2, em) : MAT.marco,
      franja: std(CONFIG.colores.marca, 0.45, 0.1, detalle),
      piso: std(CONFIG.colores.piso, 0.85, 0.05),
      pisoSup: new THREE.MeshStandardMaterial({ map: pisoTex, color: pisoTex ? '#ffffff' : CONFIG.colores.piso, roughness: 0.85, metalness: 0.05 }),
      contorno: new THREE.LineBasicMaterial({ color: CONFIG.colores.contorno }),
      plataforma: new THREE.MeshBasicMaterial({ color: CONFIG.colores.marca, transparent: true, opacity: 0.1, depthWrite: false }),
    }
  }, [colorCuerpo, colorCaja, transparente, seleccionado, esVan, L, W])
  useEffect(
    () => () => {
      mats.pisoSup.map?.dispose()
      for (const [k, m] of Object.entries(mats)) if (!(k === 'marcoCaja' && m === MAT.marco)) m.dispose()
    },
    [mats],
  )

  /* rótulos con el código */
  const tex = useMemo(() => (rotulos ? { rotulo: texturaRotulo(codigo), placa: texturaPlaca(codigo) } : null), [codigo, rotulos])
  const matsTex = useMemo(() => {
    if (!tex) return null
    const op = transparente ? { transparent: true, opacity: CONFIG.opacidadDetalleTransparente + 0.2, depthWrite: false } : { transparent: true }
    return {
      rotulo: tex.rotulo ? new THREE.MeshStandardMaterial({ map: tex.rotulo, roughness: 0.6, ...op }) : null,
      placa: tex.placa ? new THREE.MeshStandardMaterial({ map: tex.placa, roughness: 0.5, transparent: true }) : null,
    }
  }, [tex, transparente])
  useEffect(() => () => { tex?.rotulo?.dispose(); tex?.placa?.dispose() }, [tex])
  useEffect(() => () => { matsTex?.rotulo?.dispose(); matsTex?.placa?.dispose() }, [matsTex])

  /* puertas: lerp suave hacia el ángulo objetivo */
  const hojaIzq = useRef<THREE.Group>(null) // z<0
  const hojaDer = useRef<THREE.Group>(null) // z>0
  const objetivo = puertasAbiertas ? CONFIG.puertas.anguloAbierto : 0
  const angulo = useRef(objetivo)
  const invalidate = useThree((s) => s.invalidate)
  useEffect(() => { invalidate() }, [puertasAbiertas, invalidate])
  useFrame((_, dt) => {
    const dif = objetivo - angulo.current
    if (Math.abs(dif) > 1e-4) {
      angulo.current += dif * (1 - Math.exp(-CONFIG.puertas.velocidad * Math.min(dt, 0.1)))
      if (Math.abs(objetivo - angulo.current) < 2e-3) angulo.current = objetivo
      invalidate()
    }
    if (hojaDer.current) hojaDer.current.rotation.y = -angulo.current
    if (hojaIzq.current) hojaIzq.current.rotation.y = angulo.current
  })

  /* cursor de mano si es clicable */
  useEffect(() => () => { if (onClick) document.body.style.cursor = '' }, [onClick])
  const eventos = onClick
    ? {
        onClick: (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); onClick() },
        onPointerOver: (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); document.body.style.cursor = 'pointer' },
        onPointerOut: () => { document.body.style.cursor = '' },
      }
    : {}

  const shOp: Sombra = sombras ? { castShadow: true, receiveShadow: true } : {}
  const shPared: Sombra = sombras && !transparente ? { castShadow: true, receiveShadow: true } : {}
  const yFr = H * CONFIG.franja.alturaRel
  const lados = [1, -1] as const

  /* ── caja de carga (común a van y cabina) ── */
  const caja = (
    <group>
      {/* piso de carga: losa opaca + superficie con tablones (siempre visible) */}
      <Pieza p={[L / 2, -piso / 2, 0]} s={[L + 2 * t, piso, 2 * mitadCaja]} m={mats.piso} sh={shOp} />
      <mesh geometry={GEO.plano} material={mats.pisoSup} position={[L / 2, 0.0008, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[L, W, 1]} receiveShadow={sombras} />
      {/* paredes laterales, frontal y techo (fuera del volumen interior) */}
      {lados.map((k) => (
        <Pieza key={`pl${k}`} p={[(L - t) / 2, H / 2, k * (W / 2 + t / 2)]} s={[L + t, H, t]} m={mats.pared} sh={shPared} />
      ))}
      <Pieza p={[-t / 2, H / 2, 0]} s={[t, H, W]} m={mats.pared} sh={shPared} />
      <Pieza p={[(L - t) / 2, H + t / 2, 0]} s={[L + t, t, 2 * mitadCaja]} m={mats.pared} sh={shPared} />
      {/* marco: postes y largueros superiores (definen la caja aun en modo transparente) */}
      {lados.map((k) => (
        <group key={`mc${k}`}>
          <Pieza p={[-t / 2, (H + t) / 2, k * (mitadCaja - 0.005)]} s={[t + 0.012, H + t, 0.03]} m={mats.marcoCaja} />
          <Pieza p={[L - 0.025, (H + t) / 2, k * (mitadCaja - t / 2)]} s={[0.05, H + t, t + 0.012]} m={mats.marcoCaja} />
          <Pieza p={[(L - t) / 2, H + t / 2, k * (mitadCaja - 0.005)]} s={[L + t, t + 0.012, 0.03]} m={mats.marcoCaja} />
          <Pieza p={[(L - t) / 2, -0.012, k * (mitadCaja + 0.004)]} s={[L + t, 0.03, 0.012]} m={mats.marcoCaja} />
        </group>
      ))}
      <Pieza p={[L - 0.025, H + t / 2 + 0.003, 0]} s={[0.05, t + 0.006, 2 * mitadCaja]} m={mats.marcoCaja} />
      <Pieza p={[-t / 2, H + t / 2 + 0.003, 0]} s={[t + 0.006, t + 0.006, 2 * mitadCaja]} m={mats.marcoCaja} />
      {/* franja roja de marca a lo largo de la caja */}
      {lados.map((k) => (
        <Pieza key={`fr${k}`} p={[L / 2, yFr, k * (mitadCaja + 0.004)]} s={[L - 0.12, CONFIG.franja.alto, 0.006]} m={mats.franja} />
      ))}
      {/* puertas traseras de dos hojas */}
      <HojaPuerta d={d} lado={1} refGrupo={hojaDer} matPuerta={mats.pared} matFranja={mats.franja} sh={shPared} />
      <HojaPuerta d={d} lado={-1} refGrupo={hojaIzq} matPuerta={mats.pared} matFranja={mats.franja} sh={shPared} />
      {/* rotulación */}
      {matsTex?.rotulo && (() => {
        const ancho = Math.min(L * 0.55, 2.8)
        const alto = (ancho * 224) / 1024
        const y = Math.min(H - alto / 2 - 0.08, H * 0.68)
        return lados.map((k) => (
          <mesh key={`ro${k}`} geometry={GEO.plano} material={matsTex.rotulo!} position={[L * 0.08 + ancho / 2, y, k * (mitadCaja + 0.008)]} rotation={[0, k === 1 ? 0 : Math.PI, 0]} scale={[ancho, alto, 1]} />
        ))
      })()}
      {matsTex?.rotulo && !transparente && (() => {
        const ancho = Math.min(L * 0.7, 3.2, W * 2.2)
        return (
          <mesh geometry={GEO.plano} material={matsTex.rotulo} position={[L / 2, H + t + 0.004, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[ancho, (ancho * 224) / 1024, 1]} />
        )
      })()}
    </group>
  )

  /* ── trasera: defensa, calaveras, placa ── */
  const yDefTras = esVan ? gY + 0.42 : Math.max(gY + 0.5, -piso - 0.6)
  const trasera = (
    <group>
      {esVan ? (
        <Pieza p={[L + t + 0.05, yDefTras, 0]} s={[0.1, 0.2, 2 * mitadCaja]} m={MAT.defensa} sh={shOp} />
      ) : (
        <>
          {/* travesaño trasero bajo la caja: calaveras y placa */}
          <Pieza p={[L + t - 0.03, -piso - 0.11, 0]} s={[0.1, 0.22, 2 * mitadCaja]} m={MAT.chasis} sh={shOp} />
          {/* barra antiempotramiento */}
          <Pieza p={[L + t + 0.03, yDefTras, 0]} s={[0.1, 0.12, 2 * mitadCaja * 0.86]} m={MAT.defensa} sh={shOp} />
          {lados.map((k) => (
            <Pieza key={`sb${k}`} p={[L + t - 0.02, (yDefTras + -piso - 0.22) / 2, k * mitadCaja * 0.6]} s={[0.06, Math.max(0.01, -piso - 0.22 - yDefTras), 0.06]} m={MAT.chasis} />
          ))}
        </>
      )}
      {lados.map((k) => (
        <group key={`ct${k}`}>
          <Pieza p={[L + t + (esVan ? 0.105 : 0.025), esVan ? yDefTras : -piso - 0.11, k * (mitadCaja - 0.14)]} s={[0.02, 0.1, 0.2]} m={MAT.calavera} />
          <Pieza p={[L + t + (esVan ? 0.105 : 0.025), esVan ? yDefTras : -piso - 0.11, k * (mitadCaja - 0.3)]} s={[0.02, 0.1, 0.1]} m={MAT.direccional} />
        </group>
      ))}
      {matsTex?.placa && (
        <mesh geometry={GEO.plano} material={matsTex.placa} position={[L + t + (esVan ? 0.104 : 0.024), esVan ? yDefTras : -piso - 0.11, 0]} rotation={[0, Math.PI / 2, 0]} scale={[0.32, 0.16, 1]} />
      )}
    </group>
  )

  /* ── cabina / frente ── */
  const xParaInf = xParabrisas(cab, cab.yCintura)
  const wsDx = cab.wsTop[0] - cab.wsBase[0]
  const wsDy = cab.wsTop[1] - cab.wsBase[1]
  const wsLen = Math.hypot(wsDx, wsDy)
  const wsN: [number, number] = [-wsDy / wsLen, wsDx / wsLen]
  const wsOff = 0.034
  const frenteX = cab.xf - 0.02
  const yFaro = esVan ? cab.yCofre - 0.16 : cab.yb + (cab.yCofre - cab.yb) * 0.35
  const parrillaY0 = esVan ? cab.yb + 0.24 : cab.yb + 0.22
  const parrillaY1 = cab.yCofre - (esVan ? 0.12 : 0.1)
  const anchoParrilla = cab.ancho * (esVan ? 0.42 : esCamion ? 0.6 : 0.5)
  const espejoAlto = esCamion ? 0.38 : 0.2
  const ejeDel = d.ejes.find((e) => e.delantero)
  // costuras de puerta por encima de la salpicadera; escalón detrás de la rueda delantera
  const yCost0 = Math.max(cab.yb + 0.05, gY + 2 * R + 0.12)
  const altoCost = Math.max(0.05, cab.yCintura - yCost0)
  const xEscalon = Math.min(cab.xr - 0.27, Math.max((xParaInf + cab.xr) / 2, (ejeDel?.x ?? cab.xf) + R + 0.37))
  const cabina = (
    <group>
      <mesh geometry={geos.cuerpo} material={mats.cuerpo} {...shOp} />
      {/* parabrisas */}
      <Pieza
        p={[(cab.wsBase[0] + cab.wsTop[0]) / 2 + wsN[0] * wsOff, (cab.wsBase[1] + cab.wsTop[1]) / 2 + wsN[1] * wsOff, 0]}
        s={[0.02, wsLen - 0.1, cab.ancho - 0.2]}
        r={[0, 0, Math.atan2(-wsDx, wsDy)]}
        m={MAT.vidrio}
      />
      {/* ventanas laterales, costuras de puerta y manijas */}
      {lados.map((k) => (
        <group key={`vl${k}`}>
          <mesh geometry={geos.ventana} material={MAT.vidrio} position={[0, 0, k * (cab.ancho / 2 + 0.004)]} />
          <Pieza p={[xParaInf + 0.03, yCost0 + altoCost / 2, k * (cab.ancho / 2 + 0.003)]} s={[0.012, altoCost, 0.004]} m={MAT.parrilla} />
          <Pieza p={[cab.xr - 0.1, yCost0 + altoCost / 2, k * (cab.ancho / 2 + 0.003)]} s={[0.012, altoCost, 0.004]} m={MAT.parrilla} />
          <Pieza p={[cab.xr - 0.32, cab.yCintura - 0.12, k * (cab.ancho / 2 + 0.012)]} s={[0.14, 0.035, 0.02]} m={MAT.cromo} />
          {/* espejo con brazo */}
          <Pieza p={[xParaInf + 0.06, cab.yCintura + 0.1, k * (cab.ancho / 2 + 0.1)]} s={[0.03, 0.03, 0.2]} m={MAT.chasis} />
          <Pieza p={[xParaInf + 0.06, cab.yCintura + 0.1 + espejoAlto / 2 - 0.06, k * (cab.ancho / 2 + 0.22)]} s={[0.06, espejoAlto, 0.16]} m={MAT.chasis} sh={shOp} />
          <Pieza p={[xParaInf + 0.095, cab.yCintura + 0.1 + espejoAlto / 2 - 0.06, k * (cab.ancho / 2 + 0.22)]} s={[0.01, espejoAlto - 0.04, 0.13]} m={MAT.cromo} />
          {/* faro y direccional */}
          <Pieza p={[frenteX - 0.01, yFaro, k * (cab.ancho / 2 - 0.26)]} s={[0.04, 0.15, 0.3]} m={MAT.faro} />
          <Pieza p={[frenteX - 0.01, yFaro, k * (cab.ancho / 2 - 0.07)]} s={[0.04, 0.15, 0.08]} m={MAT.direccional} />
          {/* escalón (solo cabina separada) */}
          {!esVan && (
            <Pieza p={[xEscalon, cab.yb - 0.18, k * (cab.ancho / 2 - 0.06)]} s={[0.5, 0.05, 0.24]} m={MAT.marco} sh={shOp} />
          )}
          {!esVan && (
            <Pieza p={[xEscalon, cab.yb - 0.09, k * (cab.ancho / 2 - 0.14)]} s={[0.04, 0.18, 0.04]} m={MAT.chasis} />
          )}
        </group>
      ))}
      {/* parrilla con barras */}
      <Pieza p={[frenteX - 0.005, (parrillaY0 + parrillaY1) / 2, 0]} s={[0.03, parrillaY1 - parrillaY0, anchoParrilla]} m={MAT.parrilla} />
      {[0.25, 0.5, 0.75].map((k) => (
        <Pieza key={`pb${k}`} p={[frenteX - 0.022, parrillaY0 + (parrillaY1 - parrillaY0) * k, 0]} s={[0.012, 0.025, anchoParrilla - 0.04]} m={MAT.cromo} />
      ))}
      {/* defensa delantera y placa */}
      <Pieza p={[cab.xf - 0.06, cab.yb + 0.07, 0]} s={[0.12, 0.24, cab.ancho + 0.06]} m={esCamion ? MAT.cromo : MAT.defensa} sh={shOp} />
      {matsTex?.placa && (
        <mesh geometry={GEO.plano} material={matsTex.placa} position={[cab.xf - 0.123, cab.yb + 0.07, 0]} rotation={[0, -Math.PI / 2, 0]} scale={[0.3, 0.15, 1]} />
      )}
      {/* luces de gálibo en el techo (camión) */}
      {esCamion &&
        [-0.3, 0, 0.3].map((k) => (
          <Pieza key={`gl${k}`} p={[cab.wsTop[0] + 0.16, cab.yTecho + 0.025, k * cab.ancho]} s={[0.06, 0.05, 0.1]} m={MAT.direccional} />
        ))}
    </group>
  )

  /* ── chasis, ejes, ruedas, loderas ── */
  const yRielSup = -piso - 0.08
  const yRielInf = yRielSup - d.rielAlto
  const xRiel0 = cab.xf + 0.2
  const xRiel1 = L + t
  const travesanos: number[] = []
  if (!esVan) for (let x = 0.15; x < L; x += 0.6) travesanos.push(x)
  const ejeTrasero = d.ejes.filter((e) => !e.delantero)
  const primerTras = Math.min(...ejeTrasero.map((e) => e.x))
  const rTanque = Math.min(esCamion ? 0.25 : 0.2, (d.hp - piso - 0.3) / 2)
  const largoTanque = Math.min(1.0, primerTras - R - 0.25 - 0.25)
  const tren = (
    <group>
      {!esVan && (
        <>
          {lados.map((k) => (
            <Pieza key={`ri${k}`} p={[(xRiel0 + xRiel1) / 2, (yRielSup + yRielInf) / 2, k * d.rielZ]} s={[xRiel1 - xRiel0, d.rielAlto, 0.1]} m={MAT.chasis} sh={shOp} />
          ))}
          {travesanos.map((x) => (
            <Pieza key={`tv${x}`} p={[x, (yRielSup - piso) / 2, 0]} s={[0.07, -piso - yRielSup, 2 * mitadCaja - 0.04]} m={MAT.chasis} />
          ))}
          {largoTanque > 0.4 && rTanque > 0.1 && (
            <group>
              <mesh geometry={GEO.cilX} material={MAT.cromo} position={[0.2 + largoTanque / 2, yRielSup - 0.06 - rTanque, -(d.rielZ + 0.07 + rTanque)]} scale={[largoTanque, rTanque, rTanque]} {...shOp} />
              <Pieza p={[0.2 + 0.35, yRielSup - 0.06 - rTanque, d.rielZ + 0.07 + 0.2]} s={[0.5, Math.min(0.4, 2 * rTanque), 0.4]} m={MAT.chasis} sh={shOp} />
            </group>
          )}
        </>
      )}
      {d.ejes.map((e, i) => {
        const yC = gY + R
        const zIntCara = (e.doble ? e.zInt : e.z) - tw / 2 + 0.02
        const ySusp = e.delantero ? cab.yb : esVan ? -piso : yRielInf
        const altoSusp = ySusp - (yC + 0.06)
        const xLod = e.x + R + 0.1
        const anchoLod = e.doble ? 2 * tw + 0.05 : tw + 0.06
        const zLod = e.doble ? (e.z + e.zInt) / 2 : e.z
        const yLodTop = e.delantero ? cab.yb : esVan ? cab.yb : yRielInf
        const esUltimo = !e.delantero && e.x === Math.max(...ejeTrasero.map((q) => q.x))
        return (
          <group key={`ej${i}`}>
            <mesh geometry={GEO.cilZ} material={MAT.chasis} position={[e.x, yC, 0]} scale={[0.055, 0.055, 2 * zIntCara]} />
            {!e.delantero && <Pieza p={[e.x, yC, 0]} s={[0.26, 0.24, 0.3]} m={MAT.chasis} />}
            {altoSusp > 0.03 &&
              lados.map((k) => (
                <Pieza key={`su${k}`} p={[e.x, yC + 0.06 + altoSusp / 2, k * (esVan ? zIntCara - 0.1 : d.rielZ)]} s={[0.7, altoSusp, 0.08]} m={MAT.chasis} />
              ))}
            {lados.map((k) => (
              <group key={`ru${k}`}>
                <Rueda x={e.x} y={yC} z={k * e.z} R={R} tw={tw} sh={shOp} />
                {e.doble && <Rueda x={e.x} y={yC} z={k * e.zInt} R={R} tw={tw} sh={shOp} interior />}
                {(e.delantero ? !esVan : esUltimo) && yLodTop - (gY + 0.12) > 0.1 && (
                  <Pieza p={[xLod, (yLodTop + gY + 0.12) / 2, k * zLod]} s={[0.015, yLodTop - (gY + 0.12), anchoLod]} m={MAT.lodera} sh={shOp} />
                )}
              </group>
            ))}
          </group>
        )
      })}
    </group>
  )

  /* ── selección: contorno rojo y plataforma en el suelo ── */
  const cx = (d.xMin + d.xMax) / 2
  const seleccion = seleccionado && (
    <group>
      <lineSegments geometry={geos.contorno} material={mats.contorno} position={[cx, (gY + d.yMax) / 2, 0]} />
      <mesh geometry={GEO.plano} material={mats.plataforma} position={[cx, gY + 0.004, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[d.xMax - d.xMin + 0.6, 2 * d.mitadMax + 0.6, 1]} />
    </group>
  )

  return (
    <group name={`vehiculo-${codigo}`} userData={{ codigo, modeloId: modelo.id }} {...eventos}>
      {caja}
      {trasera}
      {cabina}
      {tren}
      {seleccion}
    </group>
  )
}

export default memo(ModeloVehiculo3D)
