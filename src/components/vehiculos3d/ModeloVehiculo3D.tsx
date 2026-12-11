// CONTRATO: vehículo 3D paramétrico (React Three Fiber) a partir de un ModeloVehiculo del catálogo.
// Convención en METROS: el interior de la caja de carga va de x=0 (pared frontal, junto a la cabina) a x=largo_m (puertas),
// de y=0 (piso de carga) a y=alto_m, y de z=-ancho_m/2 a z=+ancho_m/2. La cabina queda en x<0 y el suelo en y=-alturaPiso(modelo).
// Paredes, techo, piso y puertas quedan SIEMPRE por fuera de ese volumen interior.
// El MARCO (postes y largueros) también queda fuera: x∉(0,L) o |z|≥ancho/2 o y≥alto.
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import type { DependencyList, RefObject } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import type { ThreeEvent } from '@react-three/fiber'
import type { ModeloVehiculo } from '../../lib/api'
import { fmtKg, fmtNum } from '../../lib/format'
import { MEDIDAS_VEHICULO, alturaPiso, colorSeguro, disposicion } from './SiluetaVehiculo'
import type { Disposicion, PerfilCabina } from './SiluetaVehiculo'

// Geometría compartida con la silueta SVG de la galería: vive en SiluetaVehiculo.tsx (no carga three.js) y se reexporta aquí.
export { alturaPiso, colorSeguro, disposicion }
export type { Disposicion }

/* ───────────────────────── CONFIG visual (ajustar aquí) ───────────────────────── */
export const CONFIG = {
  /* Medidas geométricas (grosores, ALTURAS DE PISO, cabina, ruedas, ejes, franja, espejos, faros):
     se ajustan en MEDIDAS_VEHICULO de ./SiluetaVehiculo.tsx, fuente única del 3D y de la silueta.
     Aquí solo se leen (CONFIG.alturaPiso, CONFIG.cabina, CONFIG.rueda…). */
  ...MEDIDAS_VEHICULO,
  rueda: { ...MEDIDAS_VEHICULO.rueda, segmentos: 28 },
  /** opacidad de paredes/techo/puertas cuando transparente=true */
  opacidadTransparente: 0.16,
  /** modo transparente (ver y acomodar la carga): sin rótulos ni franjas que tapen las cajas */
  modoTransparente: {
    /** opacidad de la franja roja de marca (0 = oculta) */
    opacidadFranja: 0,
    /** mostrar los rótulos laterales en modo transparente */
    rotulosLaterales: false,
    /** opacidad de los rótulos laterales si rotulosLaterales=true */
    opacidadRotulos: 0.15,
  },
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
  /** opacidad de la plataforma roja en el suelo cuando seleccionado=true */
  opacidadPlataforma: 0.1,
  puertas: {
    /** apertura máxima (rad) — ~250° abatidas hacia los lados */
    anguloAbierto: (250 * Math.PI) / 180,
    /** velocidad del lerp (1/s): más alto = más rápido */
    velocidad: 3.2,
    /** paso máximo por cuadro (s): evita saltos tras un rato sin dibujar (frameloop="demand") */
    dtMax: 1 / 30,
  },
  rotulo: {
    texto: 'RUTA CONTROL',
    mostrar: true,
    /** tamaños de letra en px del lienzo de 1024 px de ancho */
    tamTitulo: 56,
    tamCodigo: 104,
    /** línea de capacidad (prop mostrarCapacidad) */
    tamCapacidad: 50,
    prefijoCapacidad: 'Carga útil',
    sufijoCapacidad: ' (demo)',
    /** ancho máximo del rótulo lateral (m) y fracción del largo de la caja */
    anchoMax: 2.8,
    anchoRel: 0.55,
  },
}

export interface ModeloVehiculo3DProps {
  modelo: ModeloVehiculo
  codigo: string
  /** paredes de la caja translúcidas para ver la carga (oculta rótulos laterales y franja; ver CONFIG.modoTransparente) */
  transparente?: boolean
  /** puertas traseras abiertas */
  puertasAbiertas?: boolean
  seleccionado?: boolean
  onClick?: () => void
  /** proyectar/recibir sombras (requiere shadows en el Canvas). Default true */
  sombras?: boolean
  /** rótulos con el código (costados, techo y placas). Default true */
  rotulos?: boolean
  /** agrega al rótulo (costados y techo) la carga útil y el volumen del modelo. Default false.
   *  En modo transparente los rótulos laterales se ocultan: ahí la escena debe mostrar la capacidad en su propia UI. */
  mostrarCapacidad?: boolean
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

/** Materiales estáticos compartidos por todas las unidades (nunca se liberan). */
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
  piso: std(CONFIG.colores.piso, 0.85, 0.05),
  contorno: new THREE.LineBasicMaterial({ color: CONFIG.colores.contorno }),
  plataforma: new THREE.MeshBasicMaterial({ color: CONFIG.colores.marca, transparent: true, opacity: CONFIG.opacidadPlataforma, depthWrite: false }),
}

/* ───────────────────────── recursos con liberación segura ───────────────────────── */
interface Desechable { dispose(): void }
const esDesechable = (x: unknown): x is Desechable => !!x && typeof (x as { dispose?: unknown }).dispose === 'function'
/** Libera las geometrías, materiales y texturas que contenga el objeto. */
function liberarTodo(v: object) {
  for (const x of Object.values(v)) if (esDesechable(x)) x.dispose()
}
const porLiberar = new Map<object, ReturnType<typeof setTimeout>>()
/**
 * Crea recursos de three (memoizados por deps) y los libera al cambiar deps o al desmontar.
 * La liberación se difiere un tick: el desmontaje simulado de <StrictMode> (que R3F replica dentro del Canvas)
 * vuelve a montar enseguida y la cancela, así nunca se usa un recurso ya liberado.
 */
function useRecurso<T extends object>(crear: () => T, deps: DependencyList): T {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const valor = useMemo(crear, deps)
  useEffect(() => {
    const pendiente = porLiberar.get(valor)
    if (pendiente !== undefined) {
      clearTimeout(pendiente)
      porLiberar.delete(valor)
    }
    return () => {
      porLiberar.set(valor, setTimeout(() => { porLiberar.delete(valor); liberarTodo(valor) }, 0))
    }
  }, [valor])
  return valor
}

/** Activa/desactiva transparencia en un material existente (recompila solo si cambia de verdad). */
function aplicarTransparencia(m: THREE.Material, activa: boolean, opacidad: number, dobleCara: boolean) {
  const side = activa && dobleCara ? THREE.DoubleSide : THREE.FrontSide
  if (m.transparent !== activa || m.side !== side) m.needsUpdate = true
  m.transparent = activa
  m.opacity = activa ? opacidad : 1
  m.depthWrite = !activa
  m.side = side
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

/** Línea de capacidad del rótulo: carga útil y volumen del modelo, con el formato del proyecto. */
function lineaCapacidad(m: ModeloVehiculo): string {
  const R = CONFIG.rotulo
  const vol = Number(m.volumen_m3) || Number(m.largo_m) * Number(m.ancho_m) * Number(m.alto_m)
  return `${R.prefijoCapacidad} ${fmtKg(Number(m.capacidad_kg))} · ${fmtNum(Math.round(vol * 10) / 10)} m³${R.sufijoCapacidad}`
}

/** Rótulo lateral 1024 px de ancho; con `linea` (capacidad) crece a 3 renglones. Devuelve la textura y su relación alto/ancho. */
function texturaRotulo(codigo: string, linea: string | null) {
  const R = CONFIG.rotulo
  const alto = linea ? 300 : 224
  const tex = texturaCanvas(1024, alto, (ctx) => {
    ctx.fillStyle = 'rgba(255,255,255,0.94)'
    rectRedondeado(ctx, 4, 4, 1016, alto - 8, 28)
    ctx.fill()
    ctx.fillStyle = CONFIG.colores.marca
    rectRedondeado(ctx, 4, 4, 40, alto - 8, 20)
    ctx.fill()
    ctx.fillRect(24, 4, 20, alto - 8)
    ctx.fillStyle = CONFIG.colores.marca
    ctx.font = `800 ${R.tamTitulo}px ${FUENTE}`
    ctx.textBaseline = 'middle'
    ctx.fillText(R.texto, 78, 66, 920)
    ctx.fillStyle = CONFIG.colores.textoRotulo
    ctx.font = `800 ${R.tamCodigo}px ${FUENTE}`
    ctx.fillText(codigo.toUpperCase(), 76, 152, 920)
    if (linea) {
      ctx.font = `700 ${R.tamCapacidad}px ${FUENTE}`
      ctx.fillText(linea, 78, 244, 920)
    }
  })
  return { tex, aspecto: alto / 1024 }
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

/** Hoja de puerta trasera abatible. lado=+1 hoja en z>0 (bisagra en +z), lado=-1 en z<0. matFranja=null: sin franja. */
function HojaPuerta({ d, lado, refGrupo, matPuerta, matFranja, sh }: {
  d: Disposicion; lado: 1 | -1; refGrupo: RefObject<THREE.Group | null>; matPuerta: THREE.Material; matFranja: THREE.Material | null; sh: Sombra
}) {
  const { L, H, t, mitadCaja } = d
  const anchoHoja = mitadCaja - 0.004
  const altoHoja = H + t
  const zc = (-lado * anchoHoja) / 2
  const yFr = H * CONFIG.franja.alturaRel
  return (
    <group ref={refGrupo} position={[L + t, 0, lado * mitadCaja]}>
      <Pieza p={[-t / 2, altoHoja / 2, zc]} s={[t, altoHoja, anchoHoja]} m={matPuerta} sh={sh} />
      {matFranja && <Pieza p={[0.004, yFr, zc]} s={[0.006, CONFIG.franja.alto, anchoHoja]} m={matFranja} />}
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
  const { modelo, codigo, transparente = false, puertasAbiertas = false, seleccionado = false, onClick, mostrarCapacidad = false } = props
  const sombras = props.sombras ?? true
  const rotulos = (props.rotulos ?? true) && CONFIG.rotulo.mostrar
  const d = useMemo(() => disposicion(modelo), [modelo])
  const { L, W, H, t, piso, gY, R, tw, mitadCaja, cab, esVan, esCamion } = d
  const invalidate = useThree((s) => s.invalidate)
  const gl = useThree((s) => s.gl)

  const colorCuerpo = colorSeguro(modelo.color)
  const colorCaja = esVan ? colorCuerpo : colorSeguro(CONFIG.colorCajaSeca ?? modelo.color)

  /* geometrías dependientes de medidas */
  const geos = useRecurso(() => {
    const cuerpo = geometriaCuerpo(d)
    const ventana = geometriaVentanaLateral(d.cab, d.cab.xr - 0.14)
    const env = new THREE.BoxGeometry(d.xMax - d.xMin + 0.06, d.yMax - d.gY + 0.06, 2 * d.mitadMax + 0.06)
    const contorno = new THREE.EdgesGeometry(env)
    env.dispose()
    return { cuerpo, ventana, contorno }
  }, [d])

  /* piso con tablones: solo depende del largo y ancho de la caja (no se rehace al seleccionar) */
  const pisoSup = useRecurso(() => {
    const textura = texturaPiso()
    if (textura) {
      textura.wrapS = textura.wrapT = THREE.RepeatWrapping
      textura.repeat.set(L / 1.2, W / 0.6)
    }
    const material = new THREE.MeshStandardMaterial({ map: textura, color: textura ? '#ffffff' : CONFIG.colores.piso, roughness: 0.85, metalness: 0.05 })
    return { textura, material }
  }, [L, W])

  /* materiales por color del modelo; selección y transparencia se aplican MUTÁNDOLOS (sin recrearlos ni rehacer texturas) */
  const mats = useRecurso(
    () => ({
      cuerpo: std(colorCuerpo, 0.42, 0.2),
      pared: std(colorCaja, 0.5, esVan ? 0.2 : 0.1),
      marcoVan: esVan ? std(colorCuerpo, 0.42, 0.2) : null,
      franja: std(CONFIG.colores.marca, 0.45, 0.1),
    }),
    [colorCuerpo, colorCaja, esVan],
  )
  const marcoCaja = mats.marcoVan ?? MAT.marco
  useLayoutEffect(() => {
    const intensidad = seleccionado ? CONFIG.emisivoSeleccion : 0
    for (const m of [mats.cuerpo, mats.pared, mats.marcoVan]) {
      if (!m) continue
      m.emissive.set(CONFIG.colores.marca)
      m.emissiveIntensity = intensidad
    }
    aplicarTransparencia(mats.pared, transparente, CONFIG.opacidadTransparente, true)
    aplicarTransparencia(mats.franja, transparente, CONFIG.modoTransparente.opacidadFranja, false)
    invalidate()
  }, [mats, seleccionado, transparente, invalidate])

  /* rótulos con el código (y, si se pide, la capacidad) */
  const capacidad = mostrarCapacidad ? lineaCapacidad(modelo) : null
  const rot = useRecurso(() => {
    if (!rotulos) return { aspecto: 224 / 1024, rotulo: null, placa: null, matRotulo: null, matPlaca: null }
    const r = texturaRotulo(codigo, capacidad)
    const placa = texturaPlaca(codigo)
    return {
      aspecto: r.aspecto,
      rotulo: r.tex,
      placa,
      matRotulo: r.tex ? new THREE.MeshStandardMaterial({ map: r.tex, roughness: 0.6, transparent: true }) : null,
      matPlaca: placa ? new THREE.MeshStandardMaterial({ map: placa, roughness: 0.5, transparent: true }) : null,
    }
  }, [codigo, rotulos, capacidad])
  useLayoutEffect(() => {
    if (!rot.matRotulo) return
    rot.matRotulo.opacity = transparente ? CONFIG.modoTransparente.opacidadRotulos : 1
    rot.matRotulo.depthWrite = !transparente
    invalidate()
  }, [rot, transparente, invalidate])

  /* puertas: lerp suave hacia el ángulo objetivo */
  const hojaIzq = useRef<THREE.Group>(null) // z<0
  const hojaDer = useRef<THREE.Group>(null) // z>0
  const objetivo = puertasAbiertas ? CONFIG.puertas.anguloAbierto : 0
  const angulo = useRef(objetivo)
  /** con frameloop="demand" el primer delta tras un rato sin dibujar trae todo el reposo: ese paso usa un cuadro nominal */
  const primerPaso = useRef(true)
  useEffect(() => {
    primerPaso.current = true
    invalidate()
  }, [puertasAbiertas, invalidate])
  useFrame((_, delta) => {
    const dif = objetivo - angulo.current
    if (Math.abs(dif) > 1e-4) {
      const dt = primerPaso.current ? 1 / 60 : Math.min(delta, CONFIG.puertas.dtMax)
      primerPaso.current = false
      angulo.current += dif * (1 - Math.exp(-CONFIG.puertas.velocidad * dt))
      if (Math.abs(objetivo - angulo.current) < 2e-3) angulo.current = objetivo
      invalidate()
    }
    if (hojaDer.current) hojaDer.current.rotation.y = -angulo.current
    if (hojaIzq.current) hojaIzq.current.rotation.y = angulo.current
  })

  /* cursor de mano si es clicable: sobre el lienzo de este Canvas y solo si este componente lo puso */
  const cursorPuesto = useRef(false)
  const ponerCursor = (activo: boolean) => {
    if (cursorPuesto.current === activo) return
    cursorPuesto.current = activo
    gl.domElement.style.cursor = activo ? 'pointer' : ''
  }
  const clicable = !!onClick
  useEffect(() => {
    if (!clicable && cursorPuesto.current) {
      cursorPuesto.current = false
      gl.domElement.style.cursor = ''
    }
  }, [clicable, gl])
  useEffect(
    () => () => {
      if (cursorPuesto.current) {
        cursorPuesto.current = false
        gl.domElement.style.cursor = ''
      }
    },
    [gl],
  )
  const eventos = onClick
    ? {
        onClick: (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); onClick() },
        onPointerOver: (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); ponerCursor(true) },
        onPointerOut: () => { ponerCursor(false) },
      }
    : {}

  const shOp: Sombra = sombras ? { castShadow: true, receiveShadow: true } : {}
  const shPared: Sombra = sombras && !transparente ? { castShadow: true, receiveShadow: true } : {}
  const yFr = H * CONFIG.franja.alturaRel
  const lados = [1, -1] as const
  /* modo transparente: nada que tape la carga (franja y rótulos según CONFIG.modoTransparente) */
  const matFranja = !transparente || CONFIG.modoTransparente.opacidadFranja > 0 ? mats.franja : null
  const rotulosLaterales = !!rot.matRotulo && (!transparente || CONFIG.modoTransparente.rotulosLaterales)
  const rotuloTecho = !!rot.matRotulo && !transparente
  /** grosor del marco: sobresale 12 mm por fuera de la pared, nunca hacia el interior */
  const gMarco = t + 0.012

  /* ── caja de carga (común a van y cabina) ── */
  const caja = (
    <group>
      {/* piso de carga: losa opaca + superficie con tablones (siempre visible) */}
      <Pieza p={[L / 2, -piso / 2, 0]} s={[L + 2 * t, piso, 2 * mitadCaja]} m={MAT.piso} sh={shOp} />
      <mesh geometry={GEO.plano} material={pisoSup.material} position={[L / 2, 0.0008, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[L, W, 1]} receiveShadow={sombras} />
      {/* paredes laterales, frontal y techo (fuera del volumen interior) */}
      {lados.map((k) => (
        <Pieza key={`pl${k}`} p={[(L - t) / 2, H / 2, k * (W / 2 + t / 2)]} s={[L + t, H, t]} m={mats.pared} sh={shPared} />
      ))}
      <Pieza p={[-t / 2, H / 2, 0]} s={[t, H, W]} m={mats.pared} sh={shPared} />
      <Pieza p={[(L - t) / 2, H + t / 2, 0]} s={[L + t, t, 2 * mitadCaja]} m={mats.pared} sh={shPared} />
      {/* marco: postes y largueros (definen la caja aun en modo transparente). Todos con |z|≥W/2, y≥H o x∉(0,L) */}
      {lados.map((k) => (
        <group key={`mc${k}`}>
          {/* poste frontal: z de W/2+0.02 a W/2+0.05 */}
          <Pieza p={[-t / 2, (H + t) / 2, k * (mitadCaja - 0.005)]} s={[t + 0.012, H + t, 0.03]} m={marcoCaja} />
          {/* poste trasero: cara interior justo en z=±W/2 */}
          <Pieza p={[L - 0.025, (H + t) / 2, k * (W / 2 + gMarco / 2)]} s={[0.05, H + t, gMarco]} m={marcoCaja} />
          {/* larguero superior y zócalo: por fuera de las paredes laterales */}
          <Pieza p={[(L - t) / 2, H + t / 2, k * (mitadCaja - 0.005)]} s={[L + t, gMarco, 0.03]} m={marcoCaja} />
          <Pieza p={[(L - t) / 2, -0.012, k * (mitadCaja + 0.004)]} s={[L + t, 0.03, 0.012]} m={marcoCaja} />
        </group>
      ))}
      {/* cabezales trasero y frontal: por encima del techo interior (y≥H) */}
      <Pieza p={[L - 0.025, H + t / 2 + 0.003, 0]} s={[0.05, t + 0.006, 2 * mitadCaja]} m={marcoCaja} />
      <Pieza p={[-t / 2, H + t / 2 + 0.003, 0]} s={[t + 0.006, t + 0.006, 2 * mitadCaja]} m={marcoCaja} />
      {/* franja roja de marca a lo largo de la caja */}
      {matFranja &&
        lados.map((k) => (
          <Pieza key={`fr${k}`} p={[L / 2, yFr, k * (mitadCaja + 0.004)]} s={[L - 0.12, CONFIG.franja.alto, 0.006]} m={matFranja} />
        ))}
      {/* puertas traseras de dos hojas */}
      <HojaPuerta d={d} lado={1} refGrupo={hojaDer} matPuerta={mats.pared} matFranja={matFranja} sh={shPared} />
      <HojaPuerta d={d} lado={-1} refGrupo={hojaIzq} matPuerta={mats.pared} matFranja={matFranja} sh={shPared} />
      {/* rotulación lateral: por encima de la franja */}
      {rotulosLaterales && rot.matRotulo && (() => {
        const Ro = CONFIG.rotulo
        const sobreFranja = yFr + CONFIG.franja.alto / 2 + 0.03
        const libre = H - 0.08 - sobreFranja
        const ancho = Math.max(0.2, Math.min(L * Ro.anchoRel, Ro.anchoMax, libre / rot.aspecto))
        const alto = ancho * rot.aspecto
        const y = Math.max(sobreFranja + alto / 2, Math.min(H - alto / 2 - 0.08, H * 0.68))
        return lados.map((k) => (
          <mesh key={`ro${k}`} geometry={GEO.plano} material={rot.matRotulo!} position={[L * 0.08 + ancho / 2, y, k * (mitadCaja + 0.008)]} rotation={[0, k === 1 ? 0 : Math.PI, 0]} scale={[ancho, alto, 1]} />
        ))
      })()}
      {rotuloTecho && rot.matRotulo && (() => {
        const ancho = Math.min(L * 0.7, 3.2, W * 2.2)
        return (
          <mesh geometry={GEO.plano} material={rot.matRotulo} position={[L / 2, H + t + 0.004, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[ancho, ancho * rot.aspecto, 1]} />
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
      {rot.matPlaca && (
        <mesh geometry={GEO.plano} material={rot.matPlaca} position={[L + t + (esVan ? 0.104 : 0.024), esVan ? yDefTras : -piso - 0.11, 0]} rotation={[0, Math.PI / 2, 0]} scale={[0.32, 0.16, 1]} />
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
  const yFaro = cab.yFaro
  const parrillaY0 = esVan ? cab.yb + 0.24 : cab.yb + 0.22
  const parrillaY1 = cab.yCofre - (esVan ? 0.12 : 0.1)
  const anchoParrilla = cab.ancho * (esVan ? 0.42 : esCamion ? 0.6 : 0.5)
  const ES = CONFIG.espejo
  const espejoAlto = ES.alto[esVan ? 'van' : esCamion ? 'camion' : 'camioneta']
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
          <Pieza p={[xParaInf + 0.06, cab.yCintura + 0.1, k * (cab.ancho / 2 + ES.brazo / 2)]} s={[0.03, 0.03, ES.brazo]} m={MAT.chasis} />
          <Pieza p={[xParaInf + 0.06, cab.yCintura + 0.1 + espejoAlto / 2 - 0.06, k * (cab.ancho / 2 + ES.separacion)]} s={[0.06, espejoAlto, ES.ancho]} m={MAT.chasis} sh={shOp} />
          <Pieza p={[xParaInf + 0.095, cab.yCintura + 0.1 + espejoAlto / 2 - 0.06, k * (cab.ancho / 2 + ES.separacion)]} s={[0.01, espejoAlto - 0.04, ES.ancho - 0.03]} m={MAT.cromo} />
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
      {rot.matPlaca && (
        <mesh geometry={GEO.plano} material={rot.matPlaca} position={[cab.xf - 0.123, cab.yb + 0.07, 0]} rotation={[0, -Math.PI / 2, 0]} scale={[0.3, 0.15, 1]} />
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
      <lineSegments geometry={geos.contorno} material={MAT.contorno} position={[cx, (gY + d.yMax) / 2, 0]} />
      <mesh geometry={GEO.plano} material={MAT.plataforma} position={[cx, gY + 0.004, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[d.xMax - d.xMin + 0.6, 2 * d.mitadMax + 0.6, 1]} />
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
