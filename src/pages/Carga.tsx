// Carga 3D (/carga y /carga/:codigo): patio de la flota en 3D y plan de carga por unidad.
// El acomodo (empaque) se calcula en el navegador a partir de las líneas guardadas; todo lo que cambia la carga
// o el modelo pasa por las RPC de apiCarga (Supabase), así que sobrevive a recargar la página.
import { Component, Suspense, lazy, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft, Box, Boxes, CircleCheck, CircleX, ClipboardList, ExternalLink, FlaskConical, Info, Lock, MonitorX, Package,
  PackageCheck, PackageMinus, PackagePlus, PackageX, RefreshCw, RotateCcw, Ruler, Save, Truck, TriangleAlert, Undo2, User,
  Warehouse, Weight,
} from 'lucide-react'
import {
  apiCarga, type LineaCarga, type ModeloVehiculo, type PlanCarga, type Producto, type TipoUnidad, type UnidadPatio,
} from '../lib/api'
import {
  empacar, probarCajaExtra, type Contenedor, type ItemEmpaque, type PruebaCaja, type ResultadoEmpaque,
} from '../lib/empaque'
import { fmtKg, fmtNum, fmtPct } from '../lib/format'
import { useCarga } from '../lib/useCarga'
import { useSesion } from '../lib/session'
import {
  Boton, Campo, Cargando, Chip, EncabezadoPagina, ErrorCaja, EtiquetaDemo, Modal, Tarjeta, UnidadChip, Vacio,
} from '../components/ui'
import { RequiereDemo } from '../components/Guardas'
import Peso1D from '../components/carga3d/Peso1D'
import SelectorModelo from '../components/vehiculos3d/SelectorModelo'
import './Carga.css'

// Los componentes con Canvas (WebGL) se cargan aparte para no pesar en el resto de la app.
const EscenaCarga3D = lazy(() => import('../components/carga3d/EscenaCarga3D'))
const PatioFlota3D = lazy(() => import('../components/vehiculos3d/PatioFlota3D'))

/** Ajustes rápidos de la página (alturas de las vistas 3D, caja por defecto). */
const CONFIG = {
  altoPatio: 'clamp(300px, 46vh, 440px)',
  altoEscena: 'clamp(320px, 58vh, 600px)',
  /** caja supuesta cuando una línea no trae medidas (cm) */
  cajaDefecto: { largo_cm: 40, ancho_cm: 30, alto_cm: 30 },
  /** apilado máximo cuando la línea no lo trae */
  apiladoDefecto: 5,
  /** % de capacidad a partir del cual se avisa «casi llena» */
  pctCasiLlena: 90,
}

const nombreTipo = (t: TipoUnidad) => (t === 'camioneta' ? 'Camioneta' : 'Camión')
const pct = (v: number, max: number) => (max > 0 ? (v / max) * 100 : 0)
const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))
const fmtM = (v: number) => `${v.toLocaleString('es-MX', { maximumFractionDigits: 2 })} m`
const fmtM3 = (v: number) => `${v.toLocaleString('es-MX', { maximumFractionDigits: 2 })} m³`
const sumaFuera = (r: ResultadoEmpaque | null) => (r ? r.no_colocadas.reduce((s, n) => s + n.cantidad, 0) : 0)
const rutaCarga = (codigo: string) => `/carga/${encodeURIComponent(codigo)}`
/** bitácora de movimientos de inventario (cada subir/bajar carga deja ahí su movimiento) */
const RUTA_REGISTRO = '/inventario?pestana=registro'

// ---------------------------------------------------------------------
// Conversión de datos a entradas del motor de acomodo
// ---------------------------------------------------------------------

function tieneMedidas(l: LineaCarga) {
  return num(l.largo_cm) > 0 && num(l.ancho_cm) > 0 && num(l.alto_cm) > 0
}

function itemDeLinea(l: LineaCarga): ItemEmpaque {
  const medidas = tieneMedidas(l)
  const cantidad = Math.max(0, Math.round(num(l.cantidad)))
  const pesoCaja = num(l.peso_caja_kg) > 0 ? num(l.peso_caja_kg) : cantidad > 0 ? num(l.peso_kg) / cantidad : 0
  return {
    sku: l.sku,
    descripcion: l.descripcion,
    largo_cm: medidas ? num(l.largo_cm) : CONFIG.cajaDefecto.largo_cm,
    ancho_cm: medidas ? num(l.ancho_cm) : CONFIG.cajaDefecto.ancho_cm,
    alto_cm: medidas ? num(l.alto_cm) : CONFIG.cajaDefecto.alto_cm,
    peso_kg: pesoCaja,
    cantidad,
    apilable: l.apilable !== false,
    max_apilado: num(l.max_apilado) > 0 ? num(l.max_apilado) : l.apilable === false ? 1 : CONFIG.apiladoDefecto,
    color: l.color,
  }
}

function itemDeProducto(p: Producto, cantidad: number): ItemEmpaque {
  const medidas = num(p.largo_cm) > 0 && num(p.ancho_cm) > 0 && num(p.alto_cm) > 0
  return {
    sku: p.sku,
    descripcion: p.descripcion,
    largo_cm: medidas ? num(p.largo_cm) : CONFIG.cajaDefecto.largo_cm,
    ancho_cm: medidas ? num(p.ancho_cm) : CONFIG.cajaDefecto.ancho_cm,
    alto_cm: medidas ? num(p.alto_cm) : CONFIG.cajaDefecto.alto_cm,
    peso_kg: num(p.peso_kg),
    cantidad,
    apilable: p.apilable !== false,
    max_apilado: num(p.max_apilado) > 0 ? num(p.max_apilado) : p.apilable === false ? 1 : CONFIG.apiladoDefecto,
    color: p.color,
  }
}

function contenedorDe(m: ModeloVehiculo, capacidadKg: number): Contenedor {
  return {
    largo_cm: Math.round(num(m.largo_m) * 100),
    ancho_cm: Math.round(num(m.ancho_m) * 100),
    alto_cm: Math.round(num(m.alto_m) * 100),
    capacidad_kg: capacidadKg,
  }
}

/** empacar() sin tumbar la página si el motor falla: deja todo como «no colocado». */
function empacarSeguro(c: Contenedor, items: ItemEmpaque[]): ResultadoEmpaque {
  try {
    return empacar(c, items)
  } catch (e) {
    console.error('Error en el acomodo de carga', e)
    const peso = items.reduce((s, i) => s + i.peso_kg * i.cantidad, 0)
    return {
      colocadas: [], no_colocadas: items.map((i) => ({ sku: i.sku, cantidad: i.cantidad })), peso_kg: peso, volumen_m3: 0,
      pct_peso: pct(peso, c.capacidad_kg), pct_volumen: 0, excede_peso: peso > c.capacidad_kg, centro_gravedad: null,
      distribucion: Array(10).fill(0),
    }
  }
}

function probarSeguro(c: Contenedor, items: ItemEmpaque[], extra: ItemEmpaque): PruebaCaja | null {
  try {
    return probarCajaExtra(c, items, { ...extra, cantidad: 1 })
  } catch (e) {
    console.error('Error al probar la caja extra', e)
    return null
  }
}

/** Unidad sin modelo asignado: se usa como referencia el modelo del catálogo más parecido (o una caja genérica). */
function modeloReferencia(modelos: ModeloVehiculo[], tipo: TipoUnidad, capacidad: number): ModeloVehiculo {
  const mismos = modelos.filter((m) => m.tipo === tipo)
  const lista = mismos.length ? mismos : modelos
  if (lista.length) {
    return [...lista].sort((a, b) => Math.abs(a.capacidad_kg - capacidad) - Math.abs(b.capacidad_kg - capacidad))[0]
  }
  const [l, a, h] = tipo === 'camion' ? [6, 2.4, 2.3] : [3.2, 1.7, 1.6]
  return {
    id: 'generico', nombre: tipo === 'camion' ? 'Caja genérica de camión' : 'Caja genérica de camioneta', tipo,
    descripcion: 'Medidas de referencia: la unidad no tiene modelo asignado.', capacidad_kg: capacidad || 1000,
    largo_m: l, ancho_m: a, alto_m: h, volumen_m3: l * a * h, carroceria: tipo === 'camion' ? 'cabina' : 'van', ejes: 2,
    color: '#ffffff',
  }
}

// ---------------------------------------------------------------------
// Piezas comunes
// ---------------------------------------------------------------------

/** Atrapa fallas de la vista 3D (sin WebGL, error al cargar el módulo) y deja funcionando el resto de la página. */
class Limite3D extends Component<{ children: ReactNode }, { error: string | null }> {
  state: { error: string | null } = { error: null }
  static getDerivedStateFromError(e: unknown) {
    return { error: msg(e) }
  }
  componentDidCatch(e: unknown) {
    console.error('Falla en la vista 3D de carga', e)
  }
  render() {
    const { error } = this.state
    if (error) {
      // un módulo lazy que no cargó queda rechazado en caché: solo se recupera recargando la página
      const esModulo = /dynamically imported module|module script|requested module|export named|chunk|import/i.test(error)
      return (
        <div className="cg-sin3d" role="alert">
          <MonitorX size={28} aria-hidden />
          <strong>No se pudo mostrar la vista 3D</strong>
          <span>
            {esModulo
              ? 'La vista 3D no terminó de cargar (se cortó la conexión o el código se está actualizando).'
              : 'Puede que este navegador o equipo no tenga WebGL disponible, o que la escena haya fallado.'}{' '}
            El peso, la lista de carga y la prueba de «¿cabe una caja más?» siguen funcionando.
          </span>
          <small className="cg-sin3d-detalle">Detalle: {error}</small>
          <div className="cg-sin3d-acciones">
            <Boton variante="secundario" tam="sm" icono={<RotateCcw size={14} aria-hidden />} onClick={() => this.setState({ error: null })}>
              Reintentar
            </Boton>
            {esModulo && (
              <Boton variante="fantasma" tam="sm" icono={<RefreshCw size={14} aria-hidden />} onClick={() => window.location.reload()}>
                Recargar la página
              </Boton>
            )}
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

function Vista3D({ children, alto }: { children: ReactNode; alto: string }) {
  return (
    <Limite3D>
      <Suspense
        fallback={
          <div className="cg-cargando3d" style={{ minHeight: alto }}>
            <Cargando texto="Cargando vista 3D…" />
          </div>
        }
      >
        {children}
      </Suspense>
    </Limite3D>
  )
}

function NivelChip({ p }: { p: number }) {
  if (p > 100) return <Chip tono="rojo" icono={<TriangleAlert aria-hidden />}>Excede capacidad</Chip>
  if (p >= CONFIG.pctCasiLlena) return <Chip tono="alerta" icono={<Weight aria-hidden />}>Casi llena</Chip>
  if (p > 0) return <Chip tono="suave" icono={<Boxes aria-hidden />}>Con carga</Chip>
  return <Chip tono="neutro" icono={<Box aria-hidden />}>Vacía</Chip>
}

function Barra({ p }: { p: number }) {
  const nivel = p > 100 ? 'excede' : p >= CONFIG.pctCasiLlena ? 'alta' : 'normal'
  return (
    <span className="cg-barra" aria-hidden>
      <span className={`cg-barra-relleno cg-barra-relleno--${nivel}`} style={{ width: `${Math.min(Math.max(p, 0), 100)}%` }} />
    </span>
  )
}

// ---------------------------------------------------------------------
// Página
// ---------------------------------------------------------------------

export default function Carga() {
  const { codigo } = useParams<{ codigo?: string }>()
  return (
    <div className="cg-pagina">
      <RequiereDemo>{codigo ? <Planes codigo={codigo} /> : <Patio />}</RequiereDemo>
    </div>
  )
}

// ---------------------------------------------------------------------
// /carga — patio de la flota
// ---------------------------------------------------------------------

function Patio() {
  const navigate = useNavigate()
  const { data, error, cargando, recargar } = useCarga(async () => {
    const [unidades, modelos] = await Promise.all([apiCarga.patioFlota(), apiCarga.modelosVehiculo()])
    return { unidades, modelos }
  }, [])
  const modelosPorId = useMemo(() => new Map((data?.modelos ?? []).map((m) => [m.id, m])), [data?.modelos])

  return (
    <>
      <EncabezadoPagina
        titulo="Carga 3D"
        subtitulo={
          <>
            Elige una unidad para ver su carga en 3D, controlar el peso y probar si cabe una caja más.{' '}
            <EtiquetaDemo>Datos demo</EtiquetaDemo>
          </>
        }
        acciones={
          <Boton
            variante="secundario"
            icono={<RefreshCw size={16} aria-hidden />}
            cargando={cargando && !!data}
            onClick={() => void recargar()}
          >
            Actualizar
          </Boton>
        }
      />
      {cargando && !data && <Cargando texto="Cargando la flota…" />}
      {error && <ErrorCaja mensaje={error} onReintentar={() => void recargar()} />}
      {data && (
        <>
          <Tarjeta
            titulo="Patio de la flota"
            icono={<Truck size={18} aria-hidden />}
            subtitulo="Haz clic en una unidad para abrir su plan de carga. Arrastra para girar la vista."
            sinCuerpo
          >
            <div className="cg-patio3d">
              {data.unidades.length ? (
                <Vista3D alto={CONFIG.altoPatio}>
                  <PatioFlota3D
                    unidades={data.unidades}
                    modelos={data.modelos}
                    onSeleccionar={(c) => navigate(rutaCarga(c))}
                    alto={CONFIG.altoPatio}
                  />
                </Vista3D>
              ) : (
                <Vacio titulo="No hay unidades en la flota" icono={<Truck aria-hidden />} />
              )}
            </div>
          </Tarjeta>
          {data.unidades.length > 0 && (
            <Tarjeta titulo="Unidades" icono={<Boxes size={18} aria-hidden />} subtitulo="Porcentaje de carga contra la capacidad de cada unidad.">
              <ul className="cg-unidades">
                {data.unidades.map((u) => (
                  <TarjetaUnidad key={u.id} u={u} modelo={u.modelo_id ? modelosPorId.get(u.modelo_id) ?? null : null} />
                ))}
              </ul>
            </Tarjeta>
          )}
        </>
      )}
    </>
  )
}

function TarjetaUnidad({ u, modelo }: { u: UnidadPatio; modelo: ModeloVehiculo | null }) {
  const carga = num(u.carga_kg)
  const capacidad = num(u.capacidad_kg)
  const p = pct(carga, capacidad)
  return (
    <li>
      <Link to={rutaCarga(u.codigo)} className="cg-unidad" aria-label={`Abrir carga de ${u.codigo}`}>
        <span className="cg-unidad-cab">
          <Truck size={18} aria-hidden />
          <strong>{u.codigo}</strong>
          <span className="rc-muted">{nombreTipo(u.tipo)}</span>
        </span>
        <span className="cg-unidad-modelo">{modelo?.nombre ?? 'Sin modelo asignado'}</span>
        <span className="cg-chips">
          <UnidadChip estado={u.estado} />
          <NivelChip p={p} />
        </span>
        <Barra p={p} />
        <span className="cg-unidad-datos rc-num">
          {fmtKg(carga)} de {fmtKg(capacidad)} · <strong>{fmtPct(p)}</strong> · {fmtNum(u.cajas)} cajas
        </span>
        <span className="cg-unidad-chofer rc-muted">
          <User size={14} aria-hidden /> {u.chofer ?? 'Sin chofer'}
        </span>
      </Link>
    </li>
  )
}

// ---------------------------------------------------------------------
// /carga/:codigo — plan de carga de una unidad
// ---------------------------------------------------------------------

function Migas({ actual }: { actual: string }) {
  return (
    <nav className="cg-migas" aria-label="Migas de pan">
      <ol>
        <li>
          <Link to="/carga">Carga 3D</Link>
        </li>
        <li aria-current="page">{actual}</li>
      </ol>
    </nav>
  )
}

/** Catálogo de modelos y patio se cargan una vez y se conservan al cambiar de unidad; solo el plan se reinicia por código. */
function Planes({ codigo }: { codigo: string }) {
  const modelos = useCarga(() => apiCarga.modelosVehiculo(), [])
  const patio = useCarga(() => apiCarga.patioFlota(), [])
  return <PlanUnidad key={codigo} codigo={codigo} modelos={modelos} patio={patio} />
}

type Consulta<T> = { data: T | null; error: string | null; recargar: () => Promise<void> }

function PlanUnidad({ codigo, modelos, patio }: { codigo: string; modelos: Consulta<ModeloVehiculo[]>; patio: Consulta<UnidadPatio[]> }) {
  const plan = useCarga(() => apiCarga.planCarga(codigo), [codigo])

  if (plan.cargando && !plan.data) return <Cargando texto={`Cargando la carga de ${codigo}…`} />
  if (!plan.data) {
    const noExiste = !plan.error || /no encontrad|no existe/i.test(plan.error)
    return (
      <>
        <Migas actual={codigo} />
        {noExiste ? (
          <Tarjeta>
            <Vacio
              icono={<Truck aria-hidden />}
              titulo={`No encontramos la unidad ${codigo}`}
              texto={plan.error ?? 'Revisa el código o elige otra unidad.'}
              accion={
                <Link to="/carga" className="rc-btn rc-btn--secundario">
                  <ArrowLeft size={16} aria-hidden /> Ver todas las unidades
                </Link>
              }
            />
          </Tarjeta>
        ) : (
          <ErrorCaja mensaje={plan.error!} onReintentar={() => void plan.recargar()} />
        )}
      </>
    )
  }
  return (
    <Tablero
      plan={plan.data}
      aplicar={(p) => plan.setData(p)}
      recargar={() => void plan.recargar()}
      recargando={plan.cargando}
      errorRecarga={plan.error}
      modelos={modelos.data ?? []}
      errorModelos={modelos.error}
      recargarModelos={() => void modelos.recargar()}
      unidades={patio.data}
      recargarPatio={() => void patio.recargar()}
    />
  )
}

interface Candidato { clave: string; etiqueta: string; sku: string; item: ItemEmpaque; producto: (Producto & { existencia: number }) | null }

function Tablero({
  plan, aplicar, recargar, recargando, errorRecarga, modelos, errorModelos, recargarModelos, unidades, recargarPatio,
}: {
  plan: PlanCarga
  aplicar: (p: PlanCarga) => void
  recargar: () => void
  recargando: boolean
  errorRecarga: string | null
  modelos: ModeloVehiculo[]
  errorModelos: string | null
  recargarModelos: () => void
  unidades: UnidadPatio[] | null
  recargarPatio: () => void
}) {
  const { sesion } = useSesion()
  const u = plan.unidad
  const esChofer = sesion?.rol === 'chofer'
  const enTransito = plan.traspaso?.estado === 'en_transito' || u.estado === 'en_ruta'
  const soloLectura = esChofer || enTransito
  const motivoSoloLectura = enTransito
    ? `Va en ruta${plan.traspaso ? ` con ${plan.traspaso.folio}` : ''}: solo lectura`
    : esChofer
      ? 'Vista de chofer: solo lectura'
      : null

  // ---- Modelo (real, de referencia o simulado sin guardar) ----
  const [sim, setSim] = useState<{ base: string | null; modelo: ModeloVehiculo } | null>(null)
  // la simulación deja de aplicar si el modelo guardado cambia (p. ej. se guardó uno nuevo)
  const modeloSim = sim && sim.base === u.modelo_id && sim.modelo.id !== u.modelo_id ? sim.modelo : null
  const modeloRef = useMemo(
    () => plan.modelo ?? modeloReferencia(modelos, u.tipo, num(u.capacidad_kg)),
    [plan.modelo, modelos, u.tipo, u.capacidad_kg],
  )
  const modelo = modeloSim ?? modeloRef
  const capacidad = modeloSim
    ? num(modeloSim.capacidad_kg)
    : num(u.capacidad_kg) || num(plan.totales.capacidad_kg) || num(modelo.capacidad_kg)
  const volumenMax = modeloSim
    ? num(modeloSim.volumen_m3) || modelo.largo_m * modelo.ancho_m * modelo.alto_m
    : num(plan.totales.volumen_max_m3) || num(modelo.volumen_m3) || modelo.largo_m * modelo.ancho_m * modelo.alto_m
  const contenedor = useMemo(() => contenedorDe(modelo, capacidad), [modelo, capacidad])

  const items = useMemo(() => plan.lineas.map(itemDeLinea), [plan.lineas])
  const empaque = useMemo(() => empacarSeguro(contenedor, items), [contenedor, items])
  const fuera = sumaFuera(empaque)
  const totalCajas = items.reduce((s, i) => s + i.cantidad, 0)
  const lineasSinMedidas = plan.lineas.filter((l) => !tieneMedidas(l)).length

  // ---- Acciones contra el servidor ----
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [errorAccion, setErrorAccion] = useState<{ donde: string; mensaje: string } | null>(null)
  const [exito, setExito] = useState<{ texto: string; registro: boolean } | null>(null)
  // Una acción a la vez y nunca durante «Actualizar»: así una recarga que salió antes no pisa el plan que regresa la acción.
  const bloqueado = !!ocupado || recargando

  /** donde: sección para mostrar el error; clave: qué botón queda «ocupado». */
  async function ejecutar(donde: string, fn: () => Promise<PlanCarga>, mensajeExito: string, clave = donde) {
    if (bloqueado) return false
    setOcupado(clave)
    setErrorAccion(null)
    setExito(null)
    try {
      aplicar(await fn())
      setExito({ texto: mensajeExito, registro: donde !== 'modelo' })
      recargarPatio()
      return true
    } catch (e) {
      setErrorAccion({ donde, mensaje: msg(e) })
      return false
    } finally {
      setOcupado(null)
    }
  }
  const errorEn = (donde: string) =>
    errorAccion && errorAccion.donde === donde ? <ErrorCaja mensaje={errorAccion.mensaje} /> : null

  // ---- Vista 3D ----
  const [colorPor, setColorPor] = useState<'producto' | 'peso'>('producto')

  // ---- ¿Cabe una caja más? ----
  const candidatos = useMemo<Candidato[]>(() => {
    const lista: Candidato[] = plan.disponibles.map((p) => ({
      clave: `p:${p.id}`,
      etiqueta: `${p.sku} · ${p.descripcion}`,
      sku: p.sku,
      item: itemDeProducto(p, 1),
      producto: p,
    }))
    const vistos = new Set(plan.disponibles.flatMap((p) => [p.id, p.sku]))
    for (const l of plan.lineas) {
      if ((l.producto_id && vistos.has(l.producto_id)) || vistos.has(l.sku)) continue
      vistos.add(l.sku)
      if (l.producto_id) vistos.add(l.producto_id)
      lista.push({ clave: `l:${l.id}`, etiqueta: `${l.sku} · ${l.descripcion} (a bordo)`, sku: l.sku, item: { ...itemDeLinea(l), cantidad: 1 }, producto: null })
    }
    return lista
  }, [plan.disponibles, plan.lineas])
  const [pruebaClave, setPruebaClave] = useState('')
  const [pruebaActiva, setPruebaActiva] = useState(false)
  const [avisoPrueba, setAvisoPrueba] = useState<string | null>(null)
  // si el producto elegido para la prueba desaparece de la lista, se apaga la prueba en vez de probar otro en silencio
  if (pruebaClave && !candidatos.some((c) => c.clave === pruebaClave)) {
    setPruebaClave('')
    if (pruebaActiva) {
      setPruebaActiva(false)
      setAvisoPrueba('El producto que estabas probando cambió (se agotó o se subió a bordo). Elige uno y vuelve a probar.')
    }
  }
  const candidato = candidatos.find((c) => c.clave === pruebaClave) ?? candidatos[0] ?? null
  const prueba = useMemo(
    () => (pruebaActiva && candidato ? probarSeguro(contenedor, items, candidato.item) : null),
    [pruebaActiva, candidato, contenedor, items],
  )

  // ---- Subir carga ----
  const subirRef = useRef<HTMLSelectElement>(null)
  const [subirId, setSubirId] = useState('')
  const [subirCant, setSubirCant] = useState('1')
  const [verPrevia, setVerPrevia] = useState(false)
  const [avisoSubir, setAvisoSubir] = useState<string | null>(null)
  // si el producto elegido se agota (sale de «disponibles»), no se cambia en silencio por otro: se limpia y se avisa
  if (subirId && !plan.disponibles.some((p) => p.id === subirId)) {
    const sku = plan.lineas.find((l) => l.producto_id === subirId)?.sku
    setSubirId('')
    setVerPrevia(false)
    setAvisoSubir(
      `${sku ? `${sku} ya` : 'El producto que elegiste ya'} no tiene existencia en ${plan.origen?.nombre ?? 'el origen'}. Revisa qué producto quedó elegido antes de subir.`,
    )
  }
  const productoSubir = plan.disponibles.find((p) => p.id === subirId) ?? plan.disponibles[0] ?? null
  const cant = Math.floor(Number(subirCant))
  const cantValida = Number.isFinite(cant) && cant >= 1
  const excedeExistencia = !!productoSubir && cantValida && cant > num(productoSubir.existencia)
  const previa = useMemo(
    () => (productoSubir && cantValida ? empacarSeguro(contenedor, [...items, itemDeProducto(productoSubir, cant)]) : null),
    [productoSubir, cantValida, cant, contenedor, items],
  )
  const pesoResultante = num(plan.totales.peso_kg) + (productoSubir && cantValida ? num(productoSubir.peso_kg) * cant : 0)
  const excedePesoPrevia = pesoResultante > capacidad
  const fueraNuevas = previa ? Math.max(0, sumaFuera(previa) - fuera) : 0
  const mostrarPrevia = verPrevia && !!previa && !soloLectura
  // subir cajas que el acomodo deja fuera exige confirmarlo para esa combinación exacta (producto, cantidad, faltantes)
  const claveFuera = fueraNuevas > 0 && productoSubir ? `${productoSubir.id}:${cant}:${fueraNuevas}:${contenedor.largo_cm}` : null
  const [fueraAceptada, setFueraAceptada] = useState<string | null>(null)
  const aceptaFuera = claveFuera !== null && fueraAceptada === claveFuera
  const motivoNoSubir = excedePesoPrevia
    ? `No se puede subir: excede la capacidad de ${modeloSim ? modeloSim.nombre : 'la unidad'} por ${fmtKg(Math.round((pesoResultante - capacidad) * 10) / 10)}.`
    : claveFuera && !aceptaFuera
      ? `Confirma abajo que quieres subir aunque ${fmtNum(fueraNuevas)} ${fueraNuevas === 1 ? 'caja no quepa' : 'cajas no quepan'} en el acomodo.`
      : null
  const puedeSubir = !soloLectura && !!productoSubir && cantValida && !excedeExistencia && !excedePesoPrevia && (!claveFuera || aceptaFuera)

  // Lo que se ve en 3D, en el peso 1D y en la nota del pie es lo mismo: la carga guardada o la vista previa.
  const empaqueVisible = mostrarPrevia && previa ? previa : empaque
  const fueraVisible = sumaFuera(empaqueVisible)
  const pesoVisible = mostrarPrevia ? pesoResultante : num(plan.totales.peso_kg)
  const cajasVisibles = totalCajas + (mostrarPrevia ? cant : 0)

  // Para la escena: descripción por SKU (tooltip) y el producto probado (medidas del fantasma rojo si no cabe).
  const descripciones = useMemo(
    () =>
      Object.fromEntries([
        ...plan.disponibles.map((p) => [p.sku, p.descripcion] as const),
        ...plan.lineas.map((l) => [l.sku, l.descripcion] as const),
      ]),
    [plan.disponibles, plan.lineas],
  )

  function usarEnSubir(c: Candidato) {
    if (!c.producto) return
    setSubirId(c.producto.id)
    setAvisoSubir(null)
    setSubirCant('1')
    subirRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    subirRef.current?.focus({ preventScroll: true })
  }

  // ---- Bajar carga ----
  const [bajar, setBajar] = useState<Record<string, string>>({})

  // ---- Modal de modelo ----
  const [modalAbierto, setModalAbierto] = useState(false)
  const [elegidoId, setElegidoId] = useState<string | null>(null)
  const elegido = modelos.find((m) => m.id === (elegidoId ?? modeloSim?.id ?? u.modelo_id)) ?? null
  const compat = useMemo(() => {
    if (!elegido) return null
    const peso = num(plan.totales.peso_kg)
    const vol = num(plan.totales.volumen_m3)
    const r = empacarSeguro(contenedorDe(elegido, num(elegido.capacidad_kg)), items)
    return {
      excedePeso: peso > num(elegido.capacidad_kg),
      excedeVolumen: vol > num(elegido.volumen_m3),
      fuera: sumaFuera(r),
      pctPeso: pct(peso, num(elegido.capacidad_kg)),
    }
  }, [elegido, items, plan.totales.peso_kg, plan.totales.volumen_m3])

  function abrirModal() {
    setElegidoId(null)
    setErrorAccion(null)
    setModalAbierto(true)
  }
  function probarModelo(m: ModeloVehiculo) {
    setSim(m.id === u.modelo_id ? null : { base: u.modelo_id, modelo: m })
    setModalAbierto(false)
  }
  async function guardarModelo(m: ModeloVehiculo) {
    const ok = await ejecutar('modelo', () => apiCarga.asignarModelo(u.id, m.id), `Modelo guardado en ${u.codigo}: ${m.nombre}.`)
    if (ok) {
      setSim(null)
      setModalAbierto(false)
    }
  }

  const unidadesOrden = unidades ?? []

  return (
    <div className="cg-contenido">
      <Migas actual={u.codigo} />
      <EncabezadoPagina
        titulo={<>Carga de {u.codigo}</>}
        subtitulo={
          <>
            {nombreTipo(u.tipo)} · {plan.modelo?.nombre ?? 'Sin modelo asignado'} · Chofer: {u.chofer ?? 'sin asignar'}
            {u.placa ? <> · Placa <span className="rc-mono">{u.placa}</span></> : null}
          </>
        }
        acciones={
          <>
            <Link to={`/flota/${encodeURIComponent(u.codigo)}`} className="rc-btn rc-btn--secundario">
              <ExternalLink size={16} aria-hidden /> Ver en Flota
            </Link>
            <Boton
              variante="fantasma"
              icono={<RefreshCw size={16} aria-hidden />}
              cargando={recargando}
              disabled={!!ocupado}
              title={ocupado ? 'Espera a que termine el cambio en curso' : undefined}
              onClick={recargar}
            >
              Actualizar
            </Boton>
          </>
        }
      />

      {unidadesOrden.length > 1 && (
        <nav className="cg-selector-unidad" aria-label="Cambiar de unidad">
          <ul>
            {unidadesOrden.map((x) => {
              const p = pct(num(x.carga_kg), num(x.capacidad_kg))
              const actual = x.codigo === u.codigo
              return (
                <li key={x.id}>
                  <Link
                    to={rutaCarga(x.codigo)}
                    className={`cg-chip-unidad ${actual ? 'cg-chip-unidad--actual' : ''}`}
                    aria-current={actual ? 'page' : undefined}
                    title={`${nombreTipo(x.tipo)} · ${fmtKg(x.carga_kg)} de ${fmtKg(x.capacidad_kg)}`}
                  >
                    <Truck size={14} aria-hidden />
                    {x.codigo}
                    <span className="cg-chip-unidad-pct rc-num">{fmtPct(p)}</span>
                  </Link>
                </li>
              )
            })}
          </ul>
        </nav>
      )}

      <div className="cg-chips">
        <UnidadChip estado={u.estado} />
        {/* misma capacidad que el peso 1D y los avisos (la del modelo simulado, si hay simulación) */}
        <NivelChip p={pct(num(plan.totales.peso_kg), capacidad)} />
        {modeloSim && <Chip tono="alerta" icono={<FlaskConical aria-hidden />}>Nivel con {modeloSim.nombre} (simulación)</Chip>}
        {plan.traspaso ? (
          <Chip tono="neutro" icono={<Package aria-hidden />} title="Traspaso activo al que se asocia la carga nueva">
            <span className="rc-folio">{plan.traspaso.folio}</span> → {plan.traspaso.destino}
          </Chip>
        ) : (
          <Chip tono="neutro" icono={<Package aria-hidden />}>Sin traspaso activo</Chip>
        )}
        <Chip tono="neutro" icono={<Warehouse aria-hidden />} title="Sucursal de la que se sube la carga">
          Carga desde {plan.origen?.nombre ?? 'origen sin definir'}
        </Chip>
      </div>

      {motivoSoloLectura && (
        <div className="cg-banner cg-banner--lectura" role="status">
          <Lock size={18} aria-hidden />
          <div>
            <strong>{motivoSoloLectura}</strong>
            <span>
              {enTransito
                ? ' No se puede subir, bajar carga ni cambiar el modelo mientras la unidad va en ruta. La prueba de «¿cabe una caja más?» sí funciona porque es una simulación.'
                : ' El chofer puede consultar la carga y probar si cabe una caja más; los cambios los hace el operador.'}
            </span>
          </div>
        </div>
      )}

      {modeloSim && (
        <div className="cg-banner cg-banner--sim" role="status">
          <FlaskConical size={18} aria-hidden />
          <div>
            <strong>Simulación: </strong>
            estás viendo la carga en <strong>{modeloSim.nombre}</strong> ({fmtKg(modeloSim.capacidad_kg)}). No se ha guardado;
            la unidad sigue con {plan.modelo?.nombre ?? 'su modelo actual'}. <EtiquetaDemo>Simulación</EtiquetaDemo>
          </div>
          <div className="cg-banner-acciones">
            {!soloLectura && (
              <Boton tam="sm" icono={<Save size={14} aria-hidden />} cargando={ocupado === 'modelo'} disabled={bloqueado} onClick={() => void guardarModelo(modeloSim)}>
                Guardar en la unidad
              </Boton>
            )}
            <Boton tam="sm" variante="secundario" icono={<Undo2 size={14} aria-hidden />} onClick={() => setSim(null)}>
              Descartar simulación
            </Boton>
          </div>
        </div>
      )}
      {!modalAbierto && errorEn('modelo')}

      {errorRecarga && <ErrorCaja mensaje={errorRecarga} onReintentar={recargar} />}
      <div className="cg-vivo" role="status" aria-live="polite">
        {exito && (
          <div className="cg-banner cg-banner--exito">
            <PackageCheck size={18} aria-hidden />
            <div>
              {exito.texto}
              {exito.registro && (
                <>
                  {' '}
                  <Link to={RUTA_REGISTRO} className="cg-enlace">
                    <ClipboardList size={14} aria-hidden /> Ver el movimiento en el registro de Inventario
                  </Link>
                </>
              )}
            </div>
            <Boton variante="fantasma" tam="sm" aria-label="Cerrar aviso" onClick={() => setExito(null)}>
              Cerrar
            </Boton>
          </div>
        )}
      </div>

      <div className="cg-plan">
        {/* ---------- Escena 3D ---------- */}
        <div className="cg-col-escena">
          <Tarjeta
            titulo="Vista 3D de la carga"
            icono={<Box size={18} aria-hidden />}
            subtitulo={
              <>
                {modelo.nombre}
                {!plan.modelo && !modeloSim ? ' (referencia: la unidad no tiene modelo asignado)' : ''} · arrastra para
                girar y acércate con la rueda, o usa «Recorrer el interior» (tecla M; flechas o W A S D) para caminar dentro de
                la caja y ver si cabe una caja más. El color de las cajas (por producto o por peso) se elige en la barra de la escena.
              </>
            }
            sinCuerpo
          >
            <div className="cg-escena">
              <Vista3D alto={CONFIG.altoEscena}>
                <EscenaCarga3D
                  modelo={modelo}
                  codigo={u.codigo}
                  empaque={empaqueVisible}
                  prueba={mostrarPrevia ? null : prueba}
                  pruebaItem={!mostrarPrevia && pruebaActiva && candidato ? candidato.item : null}
                  descripciones={descripciones}
                  colorPor={colorPor}
                  onColorPorChange={setColorPor}
                  capacidadKg={capacidad}
                  alto={CONFIG.altoEscena}
                />
              </Vista3D>
            </div>
            <div className="cg-escena-pie">
              {mostrarPrevia && (
                <div className="cg-nota">
                  <Info size={16} aria-hidden /> Mostrando la <strong>vista previa</strong> con {fmtNum(cant)}{' '}
                  {cant === 1 ? 'caja' : 'cajas'} de {productoSubir?.sku} sin guardar. <EtiquetaDemo>Vista previa</EtiquetaDemo>
                </div>
              )}
              <div className="cg-nota rc-num">
                <Boxes size={16} aria-hidden />
                <span>
                  {fmtNum(empaqueVisible.colocadas.length)} de {fmtNum(cajasVisibles)} cajas acomodadas · {fmtKg(Math.round(pesoVisible * 10) / 10)} ·{' '}
                  {fmtPct(pct(pesoVisible, capacidad))} del peso{mostrarPrevia ? ' (vista previa)' : ''}
                </span>
                <EtiquetaDemo>Acomodo simulado</EtiquetaDemo>
              </div>
              {fueraVisible > 0 && (
                <div className="cg-banner cg-banner--alerta" role="alert">
                  <TriangleAlert size={18} aria-hidden />
                  <div>
                    <strong>
                      {mostrarPrevia ? 'En la vista previa, el' : 'El'} acomodo deja {fmtNum(fueraVisible)} {fueraVisible === 1 ? 'caja' : 'cajas'} fuera:{' '}
                    </strong>
                    {empaqueVisible.no_colocadas.map((n) => `${n.sku} ×${fmtNum(n.cantidad)}`).join(', ')}.{' '}
                    {empaqueVisible.excede_peso
                      ? `No caben en ${modelo.nombre} por peso o por espacio: la carga rebasa lo que aguanta, así que algunas se quedan fuera para no pasar de ${fmtKg(capacidad)}.`
                      : `Por espacio no caben en ${modelo.nombre}.`}
                  </div>
                </div>
              )}
              {empaqueVisible.excede_peso && (
                <div className="cg-banner cg-banner--peligro" role="alert">
                  <TriangleAlert size={18} aria-hidden />
                  <div>
                    <strong>{mostrarPrevia ? 'La vista previa excede la capacidad: ' : 'Excede la capacidad: '}</strong>
                    {fmtKg(Math.round(empaqueVisible.peso_kg))} contra {fmtKg(capacidad)} que aguanta {modeloSim ? modeloSim.nombre : 'la unidad'}.
                  </div>
                </div>
              )}
              {lineasSinMedidas > 0 && (
                <div className="cg-nota rc-muted">
                  <Info size={16} aria-hidden />
                  {lineasSinMedidas === 1 ? 'Una línea no trae' : `${lineasSinMedidas} líneas no traen`} medidas: se dibujan como cajas de{' '}
                  {CONFIG.cajaDefecto.largo_cm}×{CONFIG.cajaDefecto.ancho_cm}×{CONFIG.cajaDefecto.alto_cm} cm.
                </div>
              )}
            </div>
          </Tarjeta>
        </div>

        {/* ---------- Panel ---------- */}
        <div className="cg-col-panel">
          <Tarjeta
            titulo="Peso y espacio"
            icono={<Weight size={18} aria-hidden />}
            subtitulo={
              <>
                {modeloSim ? 'Con el modelo simulado' : 'Contra la capacidad de la unidad'}
                {mostrarPrevia ? ' · vista previa sin guardar (igual que la escena 3D)' : ''}
              </>
            }
            acciones={mostrarPrevia ? <EtiquetaDemo>Vista previa</EtiquetaDemo> : undefined}
          >
            <Peso1D
              empaque={empaqueVisible}
              capacidadKg={capacidad}
              volumenMaxM3={volumenMax}
              largoCm={contenedor.largo_cm}
              anchoCm={contenedor.ancho_cm}
              modelo={modelo}
            />
          </Tarjeta>

          <Tarjeta
            titulo="¿Cabe una caja más?"
            icono={<PackageCheck size={18} aria-hidden />}
            subtitulo="Prueba con el acomodo actual, sin guardar nada."
            acciones={<EtiquetaDemo>Simulación</EtiquetaDemo>}
          >
            {candidatos.length === 0 ? (
              <p className="rc-muted cg-sin-margen">No hay productos para probar: no hay existencias en el origen ni carga a bordo.</p>
            ) : (
              <div className="rc-pila">
                <div className="cg-form-fila">
                  <Campo etiqueta="Producto">
                    <select
                      value={candidato?.clave ?? ''}
                      onChange={(e) => {
                        setPruebaClave(e.target.value)
                        setAvisoPrueba(null)
                      }}
                    >
                      {candidatos.map((c) => (
                        <option key={c.clave} value={c.clave}>
                          {c.etiqueta}
                        </option>
                      ))}
                    </select>
                  </Campo>
                  <div className="cg-form-boton">
                    {pruebaActiva ? (
                      <Boton variante="secundario" icono={<Undo2 size={16} aria-hidden />} onClick={() => setPruebaActiva(false)}>
                        Quitar prueba
                      </Boton>
                    ) : (
                      <Boton
                        icono={<FlaskConical size={16} aria-hidden />}
                        disabled={!candidato}
                        onClick={() => {
                          if (!candidato) return
                          // se fija el producto probado: si la lista cambia, no se prueba otro en silencio
                          setPruebaClave(candidato.clave)
                          setAvisoPrueba(null)
                          setPruebaActiva(true)
                        }}
                      >
                        Probar
                      </Boton>
                    )}
                  </div>
                </div>
                {avisoPrueba && (
                  <p className="cg-estado-mal cg-sin-margen" role="status">
                    <Info size={16} aria-hidden /> {avisoPrueba}
                  </p>
                )}
                {candidato && (
                  <p className="cg-sin-margen rc-muted cg-texto-sm">
                    Caja de {fmtNum(candidato.item.largo_cm)}×{fmtNum(candidato.item.ancho_cm)}×{fmtNum(candidato.item.alto_cm)} cm ·{' '}
                    {fmtKg(candidato.item.peso_kg)}
                    {candidato.item.apilable ? ` · apilable hasta ${fmtNum(candidato.item.max_apilado)}` : ' · no apilable'}
                  </p>
                )}
                <div role="status" aria-live="polite">
                  {pruebaActiva && candidato && (
                    prueba ? (
                      <ResultadoPrueba prueba={prueba} sku={candidato.sku} capacidad={capacidad} pesoActual={num(plan.totales.peso_kg)}
                        alSubir={!soloLectura && candidato.producto && prueba.cabe ? () => usarEnSubir(candidato) : undefined}
                        mostrandoPrevia={mostrarPrevia}
                      />
                    ) : (
                      <ErrorCaja mensaje="No se pudo calcular la prueba con este producto." />
                    )
                  )}
                </div>
              </div>
            )}
          </Tarjeta>

          <Tarjeta
            titulo="Subir carga"
            icono={<PackagePlus size={18} aria-hidden />}
            subtitulo={
              <>
                Desde {plan.origen?.nombre ?? 'el origen'}
                {plan.traspaso ? <> · se asocia a <span className="rc-folio">{plan.traspaso.folio}</span></> : ' · sin traspaso asociado'}
              </>
            }
          >
            {avisoSubir && (
              <p className="cg-estado-mal cg-sin-margen cg-aviso-subir" role="status">
                <Info size={16} aria-hidden /> {avisoSubir}
              </p>
            )}
            {plan.disponibles.length === 0 ? (
              <p className="rc-muted cg-sin-margen">
                No hay existencias en {plan.origen?.nombre ?? 'el origen'} para subir. Registra entradas en Inventario.
              </p>
            ) : (
              <form
                className="rc-pila"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!productoSubir || !puedeSubir || bloqueado) return
                  const p = productoSubir
                  const n = cant
                  void ejecutar(
                    'subir',
                    () => apiCarga.agregarCarga(u.id, p.id, n),
                    `Se subieron ${fmtNum(n)} ${n === 1 ? 'caja' : 'cajas'} de ${p.sku} a ${u.codigo}.`,
                  ).then((ok) => {
                    if (ok) {
                      setSubirCant('1')
                      setVerPrevia(false)
                      setFueraAceptada(null)
                      // se fija el producto: si se agotó con esta subida, se avisa en vez de cambiarlo en silencio
                      setSubirId(p.id)
                    }
                  })
                }}
              >
                <fieldset className="cg-fieldset" disabled={soloLectura || bloqueado}>
                  <legend className="sr-only">Producto y cantidad a subir</legend>
                  <div className="cg-form-fila">
                    <Campo etiqueta="Producto">
                      <select
                        ref={subirRef}
                        value={productoSubir?.id ?? ''}
                        onChange={(e) => {
                          setSubirId(e.target.value)
                          setAvisoSubir(null)
                        }}
                      >
                        {plan.disponibles.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.sku} · {p.descripcion} — {fmtNum(p.existencia)} en existencia
                          </option>
                        ))}
                      </select>
                    </Campo>
                    <Campo etiqueta="Cajas">
                      <input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={productoSubir ? Math.max(1, num(productoSubir.existencia)) : undefined}
                        step={1}
                        value={subirCant}
                        onChange={(e) => setSubirCant(e.target.value)}
                        aria-invalid={!cantValida || excedeExistencia || undefined}
                        className="cg-input-cant"
                      />
                    </Campo>
                  </div>
                </fieldset>
                {productoSubir && (
                  <p className="cg-sin-margen rc-muted cg-texto-sm">
                    Existencia en {plan.origen?.nombre ?? 'el origen'}: <strong>{fmtNum(productoSubir.existencia)}</strong> cajas · {fmtKg(productoSubir.peso_kg)} por caja
                    {productoSubir.presentacion ? ` · ${productoSubir.presentacion}` : ''}
                  </p>
                )}

                {previa && productoSubir && (
                  <div className="cg-previa" aria-live="polite">
                    <div className="cg-previa-titulo">
                      <strong>Vista previa antes de guardar</strong> <EtiquetaDemo>Simulación</EtiquetaDemo>
                    </div>
                    <dl className="cg-previa-datos rc-num">
                      <div>
                        <dt>Peso resultante</dt>
                        <dd>
                          {fmtKg(Math.round(pesoResultante * 10) / 10)} <span className="rc-muted">({fmtPct(pct(pesoResultante, capacidad))} de {fmtKg(capacidad)})</span>
                        </dd>
                      </div>
                      <div>
                        <dt>Acomodo</dt>
                        <dd>
                          {fueraNuevas === 0 ? (
                            <span className="cg-estado-ok"><CircleCheck size={16} aria-hidden /> Caben todas las cajas nuevas</span>
                          ) : (
                            <span className="cg-estado-mal">
                              <CircleX size={16} aria-hidden /> No caben {fmtNum(fueraNuevas)} de {fmtNum(cant)}
                            </span>
                          )}
                        </dd>
                      </div>
                    </dl>
                    {excedePesoPrevia && (
                      <p className="cg-estado-mal cg-sin-margen">
                        <TriangleAlert size={16} aria-hidden /> Excede la capacidad por {fmtKg(Math.round((pesoResultante - capacidad) * 10) / 10)}.
                      </p>
                    )}
                    {excedeExistencia && (
                      <p className="cg-estado-mal cg-sin-margen">
                        <TriangleAlert size={16} aria-hidden /> Solo hay {fmtNum(productoSubir.existencia)} cajas en existencia.
                      </p>
                    )}
                    {!soloLectura && (
                      <label className="cg-check">
                        <input type="checkbox" checked={verPrevia} onChange={(e) => setVerPrevia(e.target.checked)} />
                        Ver la vista previa en la escena 3D y en el peso
                      </label>
                    )}
                    {!soloLectura && claveFuera && !excedePesoPrevia && (
                      <label className="cg-check cg-check--confirma">
                        <input
                          type="checkbox"
                          checked={aceptaFuera}
                          onChange={(e) => setFueraAceptada(e.target.checked ? claveFuera : null)}
                        />
                        Subir aunque {fmtNum(fueraNuevas)} {fueraNuevas === 1 ? 'caja no quepa' : 'cajas no quepan'} en el acomodo
                      </label>
                    )}
                  </div>
                )}
                {!cantValida && <p className="cg-estado-mal cg-sin-margen"><TriangleAlert size={16} aria-hidden /> Escribe una cantidad entera de 1 o más.</p>}
                {errorEn('subir')}
                <div className="cg-subir-pie">
                  <Boton
                    type="submit"
                    icono={<PackagePlus size={16} aria-hidden />}
                    cargando={ocupado === 'subir'}
                    disabled={!puedeSubir || bloqueado}
                    aria-describedby={motivoNoSubir && !soloLectura && cantValida && !excedeExistencia ? 'cg-motivo-no-subir' : undefined}
                  >
                    {cantValida ? `Subir ${fmtNum(cant)} ${cant === 1 ? 'caja' : 'cajas'}` : 'Subir'}
                  </Boton>
                  {motivoNoSubir && !soloLectura && cantValida && !excedeExistencia && (
                    <span id="cg-motivo-no-subir" className="cg-estado-mal cg-texto-sm">
                      {excedePesoPrevia ? <TriangleAlert size={16} aria-hidden /> : <Info size={16} aria-hidden />} {motivoNoSubir}
                    </span>
                  )}
                </div>
              </form>
            )}
          </Tarjeta>

          <Tarjeta
            titulo="Modelo del vehículo"
            icono={<Truck size={18} aria-hidden />}
            acciones={
              <Boton variante="secundario" tam="sm" icono={<Ruler size={14} aria-hidden />} onClick={abrirModal}>
                Cambiar modelo
              </Boton>
            }
          >
            <FichaModelo modelo={modelo} simulado={!!modeloSim} referencia={!plan.modelo && !modeloSim} />
            {errorModelos && <ErrorCaja mensaje={errorModelos} onReintentar={recargarModelos} />}
          </Tarjeta>
        </div>
      </div>

      {/* ---------- Carga a bordo ---------- */}
      <Tarjeta
        titulo="Carga a bordo"
        icono={<Boxes size={18} aria-hidden />}
        subtitulo={
          <span className="rc-num">
            {fmtNum(plan.totales.cajas)} cajas · {fmtKg(Math.round(num(plan.totales.peso_kg) * 10) / 10)} ·{' '}
            {fmtPct(plan.totales.pct_peso)} del peso · {fmtPct(plan.totales.pct_volumen)} del volumen (guardado en el servidor)
          </span>
        }
        acciones={
          <Link to={RUTA_REGISTRO} className="rc-btn rc-btn--secundario rc-btn--sm">
            <ClipboardList size={14} aria-hidden /> Ver registro en Inventario
          </Link>
        }
        sinCuerpo
      >
        {errorEn('quitar') && <div className="cg-pad">{errorEn('quitar')}</div>}
        {plan.lineas.length === 0 ? (
          <Vacio icono={<Package aria-hidden />} titulo="La unidad va vacía" texto={soloLectura ? undefined : 'Sube carga desde el panel «Subir carga».'} />
        ) : (
          <div className="rc-tabla-envoltura">
            <table className="rc-tabla cg-tabla">
              <caption className="sr-only">Líneas de carga a bordo de {u.codigo}</caption>
              <thead>
                <tr>
                  <th scope="col">SKU</th>
                  <th scope="col">Descripción</th>
                  <th scope="col" className="cg-der">Cajas</th>
                  <th scope="col" className="cg-der">Kg</th>
                  <th scope="col">Folio</th>
                  {!soloLectura && <th scope="col">Bajar carga</th>}
                </tr>
              </thead>
              <tbody>
                {plan.lineas.map((l) => {
                  const valor = bajar[l.id] ?? '1'
                  const n = Math.floor(Number(valor))
                  const nValida = Number.isFinite(n) && n >= 1 && n <= l.cantidad
                  return (
                    <tr key={l.id}>
                      <td>
                        <span className="cg-sku">
                          <span className="cg-muestra" style={{ background: l.color ?? 'var(--rc-gris-300)' }} aria-hidden />
                          <span className="rc-mono">{l.sku}</span>
                        </span>
                      </td>
                      <td>
                        {l.descripcion}
                        {!tieneMedidas(l) && <span className="rc-muted cg-texto-sm"> (medidas estimadas)</span>}
                        {l.pallet && <span className="rc-muted cg-texto-sm"> · Pallet {l.pallet}</span>}
                      </td>
                      <td className="cg-der rc-num">{fmtNum(l.cantidad)}</td>
                      <td className="cg-der rc-num">{fmtNum(Math.round(num(l.peso_kg) * 10) / 10)}</td>
                      <td>{l.folio ? <span className="rc-folio">{l.folio}</span> : <span className="rc-muted">—</span>}</td>
                      {!soloLectura && (
                        <td>
                          <div className="cg-bajar">
                            <input
                              className="rc-input cg-input-cant"
                              type="number"
                              inputMode="numeric"
                              min={1}
                              max={l.cantidad}
                              step={1}
                              value={valor}
                              aria-label={`Cajas a bajar de ${l.sku}`}
                              aria-invalid={!nValida || undefined}
                              onChange={(e) => setBajar((b) => ({ ...b, [l.id]: e.target.value }))}
                              disabled={bloqueado}
                            />
                            <Boton
                              variante="secundario"
                              tam="sm"
                              icono={<PackageMinus size={14} aria-hidden />}
                              disabled={!nValida || bloqueado}
                              cargando={ocupado === `quitar:${l.id}`}
                              aria-label={`Bajar ${nValida ? fmtNum(n) : ''} cajas de ${l.sku}`}
                              onClick={() =>
                                void ejecutar(
                                  'quitar',
                                  () => apiCarga.quitarCarga(l.id, n),
                                  `Se bajaron ${fmtNum(n)} ${n === 1 ? 'caja' : 'cajas'} de ${l.sku}; regresaron a ${plan.origen?.nombre ?? 'el inventario'}.`,
                                  `quitar:${l.id}`,
                                ).then((ok) => { if (ok) setBajar((b) => ({ ...b, [l.id]: '1' })) })
                              }
                            >
                              Bajar
                            </Boton>
                            <Boton
                              variante="fantasma"
                              tam="sm"
                              icono={<PackageX size={14} aria-hidden />}
                              disabled={bloqueado}
                              cargando={ocupado === `todas:${l.id}`}
                              aria-label={`Bajar todas las cajas de ${l.sku}`}
                              onClick={() =>
                                void ejecutar(
                                  'quitar',
                                  () => apiCarga.quitarCarga(l.id, null),
                                  `Se bajaron las ${fmtNum(l.cantidad)} cajas de ${l.sku}; regresaron a ${plan.origen?.nombre ?? 'el inventario'}.`,
                                  `todas:${l.id}`,
                                )
                              }
                            >
                              Todas
                            </Boton>
                          </div>
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={2}>Total</th>
                  <td className="cg-der rc-num"><strong>{fmtNum(plan.totales.cajas)}</strong></td>
                  <td className="cg-der rc-num"><strong>{fmtNum(Math.round(num(plan.totales.peso_kg) * 10) / 10)}</strong></td>
                  <td colSpan={soloLectura ? 1 : 2} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Tarjeta>

      <Modal
        abierto={modalAbierto}
        titulo={`Cambiar modelo de ${u.codigo}`}
        onCerrar={() => setModalAbierto(false)}
        pie={
          <>
            <Boton variante="fantasma" onClick={() => setModalAbierto(false)}>
              Cancelar
            </Boton>
            <Boton
              variante="secundario"
              icono={<FlaskConical size={16} aria-hidden />}
              disabled={!elegido || bloqueado}
              onClick={() => elegido && probarModelo(elegido)}
            >
              Probar sin guardar
            </Boton>
            <Boton
              icono={<Save size={16} aria-hidden />}
              cargando={ocupado === 'modelo'}
              disabled={!elegido || soloLectura || elegido.id === u.modelo_id || bloqueado}
              title={soloLectura ? motivoSoloLectura ?? undefined : undefined}
              onClick={() => elegido && void guardarModelo(elegido)}
            >
              Guardar en la unidad
            </Boton>
          </>
        }
      >
        <div className="cg-modal-modelos rc-pila">
          <p className="cg-sin-margen rc-muted">
            Elige un modelo del catálogo. «Probar sin guardar» cambia la escena y el peso solo en esta pantalla; «Guardar en la unidad»
            lo registra en el servidor y actualiza la capacidad.
          </p>
          {soloLectura && (
            <div className="rc-aviso">
              <Lock size={16} aria-hidden /> {motivoSoloLectura}. Puedes probar modelos, pero no guardarlos.
            </div>
          )}
          {modelos.length === 0 ? (
            errorModelos ? <ErrorCaja mensaje={errorModelos} onReintentar={recargarModelos} /> : <Cargando texto="Cargando catálogo de modelos…" />
          ) : (
            <SelectorModelo
              modelos={modelos}
              actualId={u.modelo_id}
              cargaKg={num(plan.totales.peso_kg)}
              volumenM3={num(plan.totales.volumen_m3)}
              onElegir={(id) => setElegidoId(id)}
              elegidoId={elegido?.id ?? null}
              ocupado={bloqueado}
              lineas={plan.lineas}
            />
          )}
          {elegido && compat && (
            <div className="cg-compat" aria-live="polite">
              <strong>
                Elegido: {elegido.nombre}
                {elegido.id === u.modelo_id ? ' (modelo actual de la unidad)' : ''}
              </strong>
              <ul>
                <li className={compat.excedePeso ? 'cg-estado-mal' : 'cg-estado-ok'}>
                  {compat.excedePeso ? <CircleX size={16} aria-hidden /> : <CircleCheck size={16} aria-hidden />}
                  Peso: {fmtKg(Math.round(num(plan.totales.peso_kg)))} de {fmtKg(elegido.capacidad_kg)} ({fmtPct(compat.pctPeso)})
                  {compat.excedePeso ? ' — no aguanta la carga actual' : ''}
                </li>
                <li className={compat.excedeVolumen ? 'cg-estado-mal' : 'cg-estado-ok'}>
                  {compat.excedeVolumen ? <CircleX size={16} aria-hidden /> : <CircleCheck size={16} aria-hidden />}
                  Volumen: {fmtM3(num(plan.totales.volumen_m3))} de {fmtM3(num(elegido.volumen_m3))}
                </li>
                <li className={compat.fuera > 0 ? 'cg-estado-mal' : 'cg-estado-ok'}>
                  {compat.fuera > 0 ? <CircleX size={16} aria-hidden /> : <CircleCheck size={16} aria-hidden />}
                  {compat.fuera > 0 ? `En el acomodo quedarían ${fmtNum(compat.fuera)} cajas fuera` : 'Todas las cajas a bordo caben en el acomodo'}
                </li>
              </ul>
            </div>
          )}
          {modalAbierto && errorEn('modelo')}
        </div>
      </Modal>
    </div>
  )
}

function ResultadoPrueba({
  prueba, sku, capacidad, pesoActual, alSubir, mostrandoPrevia,
}: {
  prueba: PruebaCaja
  sku: string
  capacidad: number
  pesoActual: number
  alSubir?: () => void
  mostrandoPrevia: boolean
}) {
  // adicionales_max ya cuenta la propia caja de prueba (1 = solo cabe esa)
  const extra = Math.max(0, Math.floor(num(prueba.adicionales_max)))
  if (prueba.cabe) {
    return (
      <div className="cg-resultado cg-resultado--si">
        <PackageCheck size={22} aria-hidden />
        <div>
          <strong>Sí cabe una caja más de {sku}.</strong>
          <div>
            {extra <= 1 ? (
              <>Es la <strong>última</strong> que cabe: después de esta ya no entra otra igual.</>
            ) : (
              <>
                Caben <strong>{fmtNum(extra)}{extra >= 999 ? ' o más' : ''}</strong> más de este producto, contando esta (por espacio y por
                peso).
              </>
            )}
          </div>
          <div className="rc-muted cg-texto-sm">
            {mostrandoPrevia
              ? 'Desactiva la vista previa de «Subir carga» para ver la caja de prueba en la escena.'
              : 'La caja de prueba aparece como fantasma en la escena 3D.'}
          </div>
          {alSubir && (
            <Boton variante="secundario" tam="sm" icono={<PackagePlus size={14} aria-hidden />} onClick={alSubir} className="cg-mt">
              Prepararla en «Subir carga»
            </Boton>
          )}
        </div>
      </div>
    )
  }
  return (
    <div className="cg-resultado cg-resultado--no">
      <PackageX size={22} aria-hidden />
      <div>
        <strong>No cabe otra caja de {sku}.</strong>
        <div>
          {prueba.motivo === 'peso'
            ? `Por peso: la unidad lleva ${fmtKg(Math.round(pesoActual))} y aguanta ${fmtKg(capacidad)}.`
            : 'Por espacio: no queda un hueco donde acomodarla con la carga actual.'}
        </div>
      </div>
    </div>
  )
}

function FichaModelo({ modelo, simulado, referencia }: { modelo: ModeloVehiculo; simulado: boolean; referencia: boolean }) {
  return (
    <div className="cg-ficha">
      <div className="cg-ficha-cab">
        <span className="cg-ficha-color" style={{ background: modelo.color }} aria-hidden />
        <div>
          <strong>{modelo.nombre}</strong>
          <div className="rc-muted cg-texto-sm">{modelo.descripcion}</div>
        </div>
        {simulado && <Chip tono="alerta" icono={<FlaskConical aria-hidden />}>Simulación</Chip>}
        {referencia && <Chip tono="neutro" icono={<Info aria-hidden />}>Referencia</Chip>}
      </div>
      <dl className="cg-ficha-datos rc-num">
        <div>
          <dt>Aguanta</dt>
          <dd>{fmtKg(modelo.capacidad_kg)}</dd>
        </div>
        <div>
          <dt>Caja interior</dt>
          <dd>
            {fmtM(num(modelo.largo_m))} × {fmtM(num(modelo.ancho_m))} × {fmtM(num(modelo.alto_m))}
          </dd>
        </div>
        <div>
          <dt>Volumen</dt>
          <dd>{fmtM3(num(modelo.volumen_m3))}</dd>
        </div>
        <div>
          <dt>Carrocería</dt>
          <dd>
            {modelo.carroceria === 'van' ? 'Van' : 'Cabina + caja seca'} · {modelo.ejes} ejes
          </dd>
        </div>
      </dl>
      {referencia && (
        <p className="cg-sin-margen rc-muted cg-texto-sm">
          <Info size={14} aria-hidden /> La unidad no tiene modelo asignado; se muestra uno parecido como referencia. Usa «Cambiar modelo»
          para guardarlo.
        </p>
      )}
    </div>
  )
}
