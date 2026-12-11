// Pantalla «Inventario» (/inventario): existencias por sucursal con mínimos, registro inmutable de movimientos
// (bitácora en Supabase), alta de movimientos, catálogo de productos con medidas por caja y recepción de traspasos.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  AlertTriangle, Boxes, Check, CheckCircle2, ClipboardList, ClipboardPen, Download, History, Inbox, Info, Layers, Lock,
  Package, PackageCheck, PackageMinus, PackageOpen, PackagePlus, PackageX, Pencil, Plus, RefreshCw, Ruler, Scale, Search,
  SlidersHorizontal, Truck, Warehouse, X,
} from 'lucide-react'
import {
  apiInventario, type Existencia, type Inventario as DatosInventario, type MovimientoInventario, type Producto,
  type Sucursal, type TipoMovimiento,
} from '../lib/api'
import { TZ, fmtFechaHora, fmtKg, fmtNum, hoyMX } from '../lib/format'
import { useCarga } from '../lib/useCarga'
import { RequiereDemo, RequiereRol } from '../components/Guardas'
import {
  Boton, Campo, Cargando, Chip, EncabezadoPagina, ErrorCaja, EtiquetaDemo, Kpi, Modal, Vacio, type TonoChip,
} from '../components/ui'
import './Inventario.css'

export default function Inventario() {
  return (
    <RequiereDemo>
      <RequiereRol rol="operador">
        <PantallaInventario />
      </RequiereRol>
    </RequiereDemo>
  )
}

// ---------------------------------------------------------------------------------------------
// Tipos, constantes y utilidades
// ---------------------------------------------------------------------------------------------

type Pestana = 'existencias' | 'registro' | 'movimiento' | 'productos' | 'recepciones'
const PESTANAS: { id: Pestana; etiqueta: string; Icono: typeof Package }[] = [
  { id: 'existencias', etiqueta: 'Existencias', Icono: Boxes },
  { id: 'registro', etiqueta: 'Registro', Icono: History },
  { id: 'movimiento', etiqueta: 'Registrar movimiento', Icono: ClipboardPen },
  { id: 'productos', etiqueta: 'Productos', Icono: Package },
  { id: 'recepciones', etiqueta: 'Recepciones', Icono: Inbox },
]

const TIPOS: Record<TipoMovimiento, { etiqueta: string; tono: TonoChip; Icono: typeof Package }> = {
  entrada: { etiqueta: 'Entrada', tono: 'suave', Icono: PackagePlus },
  salida: { etiqueta: 'Salida', tono: 'neutro', Icono: PackageMinus },
  ajuste: { etiqueta: 'Ajuste', tono: 'alerta', Icono: SlidersHorizontal },
  carga: { etiqueta: 'Carga a unidad', tono: 'rojo', Icono: Truck },
  descarga: { etiqueta: 'Descarga de unidad', tono: 'neutro', Icono: PackageOpen },
  recepcion: { etiqueta: 'Recepción', tono: 'oscuro', Icono: PackageCheck },
}
const ORDEN_TIPOS: TipoMovimiento[] = ['entrada', 'salida', 'ajuste', 'carga', 'descarga', 'recepcion']
type TipoManual = 'entrada' | 'salida' | 'ajuste'
const AYUDA_TIPO: Record<TipoManual, string> = {
  entrada: 'Suma cajas a la sucursal (compra, devolución, alta).',
  salida: 'Resta cajas (venta, merma, consumo). No puede dejar negativo.',
  ajuste: 'Fija la existencia al conteo físico y registra la diferencia.',
}

interface FiltrosEx { sucursal: string; busqueda: string; soloBajo: boolean }
interface FiltrosRegistro { tipo: '' | TipoMovimiento; sucursal: string; producto: string; texto: string }
interface Preseleccion { sucursal: string; producto: string; n: number }
const FILTROS_REG_VACIOS: FiltrosRegistro = { tipo: '', sucursal: '', producto: '', texto: '' }

const fDiaMX = new Intl.DateTimeFormat('en-CA', { timeZone: TZ })
const fCsv = new Intl.DateTimeFormat('sv-SE', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
})

const normalizar = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
const clave = (suc: string, prod: string) => `${suc}|${prod}`
const redondear = (v: number, d = 1) => Math.round(v * 10 ** d) / 10 ** d
const volumenCajaM3 = (p: { largo_cm: number; ancho_cm: number; alto_cm: number }) =>
  (Number(p.largo_cm) * Number(p.ancho_cm) * Number(p.alto_cm)) / 1e6
const fmtM3 = (v: number) => `${v.toLocaleString('es-MX', { maximumFractionDigits: v < 1 ? 3 : 2 })} m³`
const fmtCm = (v: number) => Number(v).toLocaleString('es-MX', { maximumFractionDigits: 1 })
const fmtCantidad = (n: number) => (n > 0 ? `+${fmtNum(n)}` : n < 0 ? `−${fmtNum(Math.abs(n))}` : '0')
const fmtCajas = (n: number) => `${fmtNum(n)} ${Math.abs(n) === 1 ? 'caja' : 'cajas'}`
const bajoMinimo = (existencia: number, minimo: number) => minimo > 0 && existencia < minimo
const mensajeDe = (e: unknown) => (e instanceof Error ? e.message : String(e))

interface Indices {
  sucursales: Sucursal[]
  productos: Producto[]
  sucursalPorId: Map<string, Sucursal>
  productoPorId: Map<string, Producto>
  ex: (sucursal: string, producto: string) => { existencia: number; minimo: number }
  totalProducto: (producto: string) => number
  cajas: number
  pesoKg: number
  bajo: number
  productosBajo: number
}

function indexar(d: DatosInventario): Indices {
  const sucursales = [...d.sucursales].sort((a, b) =>
    a.tipo === b.tipo ? a.nombre.localeCompare(b.nombre, 'es') : a.tipo === 'cedis' ? -1 : 1,
  )
  const productos = [...d.productos].sort((a, b) => a.sku.localeCompare(b.sku, 'es', { numeric: true }))
  const sucursalPorId = new Map(d.sucursales.map((s) => [s.id, s]))
  const productoPorId = new Map(d.productos.map((p) => [p.id, p]))
  const mapa = new Map<string, Existencia>()
  const totales = new Map<string, number>()
  const conBajo = new Set<string>()
  let cajas = 0
  let pesoKg = 0
  let bajo = 0
  for (const e of d.existencias) {
    if (!sucursalPorId.has(e.sucursal_id) || !productoPorId.has(e.producto_id)) continue
    const ex = Number(e.existencia) || 0
    const min = Number(e.minimo) || 0
    mapa.set(clave(e.sucursal_id, e.producto_id), e)
    totales.set(e.producto_id, (totales.get(e.producto_id) ?? 0) + ex)
    cajas += ex
    pesoKg += ex * (Number(productoPorId.get(e.producto_id)?.peso_kg) || 0)
    if (bajoMinimo(ex, min)) {
      bajo++
      conBajo.add(e.producto_id)
    }
  }
  return {
    sucursales,
    productos,
    sucursalPorId,
    productoPorId,
    ex: (s, p) => {
      const e = mapa.get(clave(s, p))
      return { existencia: Number(e?.existencia ?? 0) || 0, minimo: Number(e?.minimo ?? 0) || 0 }
    },
    totalProducto: (p) => totales.get(p) ?? 0,
    cajas,
    pesoKg: redondear(pesoKg),
    bajo,
    productosBajo: conBajo.size,
  }
}

function celdaCsv(v: string | number) {
  if (typeof v === 'number') return String(v)
  let s = v
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}` // evita fórmulas al abrir en Excel
  return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function descargarCsv(movs: MovimientoInventario[]) {
  const encabezado = [
    'Fecha y hora (CDMX)', 'Creado en (UTC)', 'Tipo', 'Sucursal', 'SKU', 'Descripción', 'Cantidad (cajas)',
    'Existencia resultante', 'Unidad', 'Folio', 'Nota', 'ID',
  ]
  const filas = movs.map((m) => [
    fCsv.format(new Date(m.creado_en)), m.creado_en, TIPOS[m.tipo]?.etiqueta ?? m.tipo, m.sucursal, m.sku, m.descripcion,
    Number(m.cantidad), Number(m.existencia_resultante), m.unidad ?? '', m.folio ?? '', m.nota ?? '', m.id,
  ])
  const csv = [encabezado, ...filas].map((f) => f.map(celdaCsv).join(',')).join('\r\n')
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `registro-inventario-${hoyMX()}.csv`
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}

// ---------------------------------------------------------------------------------------------
// Pantalla
// ---------------------------------------------------------------------------------------------

function PantallaInventario() {
  const { data, setData, error, cargando, recargar } = useCarga(() => apiInventario.inventario(), [])
  const [params, setParams] = useSearchParams()
  const pq = params.get('pestana')
  const activa: Pestana = PESTANAS.some((p) => p.id === pq) ? (pq as Pestana) : 'existencias'
  const cambiar = useCallback(
    (id: Pestana) =>
      setParams(
        (prev) => {
          const n = new URLSearchParams(prev)
          n.set('pestana', id)
          return n
        },
        { replace: true },
      ),
    [setParams],
  )

  const [filtrosEx, setFiltrosEx] = useState<FiltrosEx>({ sucursal: '', busqueda: '', soloBajo: false })
  const [filtrosReg, setFiltrosReg] = useState<FiltrosRegistro>(FILTROS_REG_VACIOS)
  const [presel, setPresel] = useState<Preseleccion>({ sucursal: '', producto: '', n: 0 })

  const ix = useMemo(() => (data ? indexar(data) : null), [data])
  const aplicar = useCallback((inv: DatosInventario) => setData(inv), [setData])
  const fijarMinimo = useCallback(
    async (sucursal: string, producto: string, minimo: number) => {
      aplicar(await apiInventario.fijarMinimo(sucursal, producto, minimo))
    },
    [aplicar],
  )

  const hoy = hoyMX()
  const movHoy = useMemo(
    () => (data ? data.movimientos.filter((m) => fDiaMX.format(new Date(m.creado_en)) === hoy).length : 0),
    [data, hoy],
  )

  const encabezado = (
    <EncabezadoPagina
      titulo="Inventario"
      subtitulo="Control exacto por caja en cada sucursal: existencias, mínimos, registro de movimientos y recepciones."
      acciones={
        <>
          <EtiquetaDemo>Datos ficticios (demo)</EtiquetaDemo>
          <Boton variante="secundario" icono={<RefreshCw size={16} aria-hidden />} cargando={cargando && !!data} onClick={() => void recargar()}>
            Actualizar
          </Boton>
        </>
      }
    />
  )

  if (!data || !ix) {
    return (
      <div className="inv-pagina">
        {encabezado}
        {cargando ? (
          <Cargando texto="Cargando inventario…" />
        ) : (
          <ErrorCaja mensaje={error ?? 'No se pudo cargar el inventario.'} onReintentar={() => void recargar()} />
        )}
      </div>
    )
  }

  const pendientes = data.recepciones_pendientes.length
  const ultimo = data.movimientos[0]

  return (
    <div className="inv-pagina">
      {encabezado}
      {error && <ErrorCaja mensaje={error} onReintentar={() => void recargar()} />}

      <div className="rc-kpis">
        <Kpi titulo="Productos" icono={<Package size={16} aria-hidden />} valor={fmtNum(data.productos.length)} detalle={`en ${fmtNum(ix.sucursales.length)} sucursales`} />
        <Kpi titulo="Cajas en existencia" icono={<Boxes size={16} aria-hidden />} valor={fmtNum(ix.cajas)} detalle={`${fmtKg(ix.pesoKg)} en total`} />
        <Kpi
          titulo="Bajo mínimo"
          icono={<AlertTriangle size={16} aria-hidden />}
          valor={fmtNum(ix.bajo)}
          destacado={ix.bajo > 0}
          detalle={
            ix.bajo > 0 ? (
              <button
                type="button"
                className="inv-enlace"
                onClick={() => {
                  setFiltrosEx({ sucursal: '', busqueda: '', soloBajo: true })
                  cambiar('existencias')
                }}
              >
                {fmtNum(ix.productosBajo)} {ix.productosBajo === 1 ? 'producto' : 'productos'} · ver cuáles
              </button>
            ) : (
              'Todo arriba del mínimo'
            )
          }
        />
        <Kpi
          titulo="Movimientos de hoy"
          icono={<ClipboardList size={16} aria-hidden />}
          valor={fmtNum(movHoy)}
          detalle={ultimo ? `Último: ${fmtFechaHora(ultimo.creado_en)}` : 'Sin movimientos registrados'}
        />
      </div>

      <section className="rc-tarjeta inv-tarjeta" aria-label="Secciones del inventario">
        <Pestanas activa={activa} onCambiar={cambiar} pendientes={pendientes} />

        <Panel id="existencias" activa={activa}>
          <PanelExistencias
            ix={ix}
            filtros={filtrosEx}
            setFiltros={setFiltrosEx}
            onMinimo={fijarMinimo}
            onMovimiento={(sucursal, producto) => {
              setPresel((p) => ({ sucursal, producto, n: p.n + 1 }))
              cambiar('movimiento')
            }}
            onRegistro={(sucursal, producto) => {
              setFiltrosReg({ ...FILTROS_REG_VACIOS, sucursal, producto })
              cambiar('registro')
            }}
          />
        </Panel>
        <Panel id="registro" activa={activa}>
          <PanelRegistro d={data} ix={ix} filtros={filtrosReg} setFiltros={setFiltrosReg} />
        </Panel>
        <Panel id="movimiento" activa={activa}>
          <PanelMovimiento d={data} ix={ix} presel={presel} onHecho={aplicar} />
        </Panel>
        <Panel id="productos" activa={activa}>
          <PanelProductos d={data} ix={ix} onHecho={aplicar} />
        </Panel>
        <Panel id="recepciones" activa={activa}>
          <PanelRecepciones d={data} onHecho={aplicar} onVerRegistro={() => {
            setFiltrosReg({ ...FILTROS_REG_VACIOS, tipo: 'recepcion' })
            cambiar('registro')
          }} />
        </Panel>
      </section>
    </div>
  )
}

function Pestanas({ activa, onCambiar, pendientes }: { activa: Pestana; onCambiar: (p: Pestana) => void; pendientes: number }) {
  const refs = useRef<Partial<Record<Pestana, HTMLButtonElement | null>>>({})
  function teclas(e: KeyboardEvent<HTMLDivElement>) {
    const n = PESTANAS.length
    const i = PESTANAS.findIndex((p) => p.id === activa)
    let j = -1
    if (e.key === 'ArrowRight') j = (i + 1) % n
    else if (e.key === 'ArrowLeft') j = (i - 1 + n) % n
    else if (e.key === 'Home') j = 0
    else if (e.key === 'End') j = n - 1
    if (j < 0) return
    e.preventDefault()
    const id = PESTANAS[j].id
    onCambiar(id)
    refs.current[id]?.focus()
  }
  return (
    <div className="inv-pestanas" role="tablist" aria-label="Secciones del inventario" onKeyDown={teclas}>
      {PESTANAS.map(({ id, etiqueta, Icono }) => {
        const sel = id === activa
        return (
          <button
            key={id}
            ref={(el) => {
              refs.current[id] = el
            }}
            type="button"
            role="tab"
            id={`inv-tab-${id}`}
            aria-selected={sel}
            aria-controls={`inv-panel-${id}`}
            tabIndex={sel ? 0 : -1}
            className="inv-pestana"
            onClick={() => onCambiar(id)}
          >
            <Icono size={17} aria-hidden />
            <span>{etiqueta}</span>
            {id === 'recepciones' && pendientes > 0 && (
              <span className="inv-contador">
                {pendientes}
                <span className="sr-only"> pendientes</span>
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

function Panel({ id, activa, children }: { id: Pestana; activa: Pestana; children: ReactNode }) {
  return (
    <div
      role="tabpanel"
      id={`inv-panel-${id}`}
      aria-labelledby={`inv-tab-${id}`}
      hidden={id !== activa}
      tabIndex={0}
      className="inv-panel"
    >
      {children}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// Piezas comunes
// ---------------------------------------------------------------------------------------------

function TipoChip({ tipo }: { tipo: TipoMovimiento }) {
  const m = TIPOS[tipo] ?? { etiqueta: tipo, tono: 'neutro' as const, Icono: Package }
  return <Chip tono={m.tono} icono={<m.Icono aria-hidden />}>{m.etiqueta}</Chip>
}

function EstadoExistencia({ existencia, minimo }: { existencia: number; minimo: number }) {
  const bajo = bajoMinimo(existencia, minimo)
  if (bajo && existencia <= 0) return <Chip tono="rojo" icono={<PackageX aria-hidden />}>Agotado · bajo mínimo</Chip>
  if (bajo) return <Chip tono="suave" icono={<AlertTriangle aria-hidden />}>Bajo mínimo</Chip>
  if (existencia <= 0) return <Chip tono="neutro" icono={<PackageX aria-hidden />}>Sin existencia</Chip>
  return <Chip tono="neutro" icono={<CheckCircle2 aria-hidden />}>En existencia</Chip>
}

function CeldaProducto({ p }: { p: Producto }) {
  return (
    <div className="inv-prod">
      <span className="inv-sku">{p.sku}</span>
      <span className="inv-desc">{p.descripcion}</span>
      {p.presentacion && <span className="inv-sub">{p.presentacion}</span>}
    </div>
  )
}

function Exito({ children, onCerrar }: { children: ReactNode; onCerrar?: () => void }) {
  return (
    <div className="inv-exito" role="status">
      <CheckCircle2 size={18} aria-hidden />
      <div>{children}</div>
      {onCerrar && (
        <button type="button" className="inv-icono-btn" aria-label="Cerrar aviso" onClick={onCerrar}>
          <X size={16} aria-hidden />
        </button>
      )}
    </div>
  )
}

/** Mínimo editable en línea: botón "Mín. N" → campo numérico (Enter guarda, Esc cancela). */
function EditorMinimo({ minimo, contexto, onGuardar }: { minimo: number; contexto: string; onGuardar: (n: number) => Promise<void> }) {
  const [editando, setEditando] = useState(false)
  const [valor, setValor] = useState(String(minimo))
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const boton = useRef<HTMLButtonElement>(null)
  const volverFoco = useRef(false)
  const idError = `inv-min-err-${contexto.replace(/[^a-zA-Z0-9]/g, '-')}`

  useEffect(() => {
    if (editando) {
      input.current?.focus()
      input.current?.select()
    } else if (volverFoco.current) {
      volverFoco.current = false
      boton.current?.focus()
    }
  }, [editando])

  const cerrar = () => {
    volverFoco.current = true
    setError(null)
    setEditando(false)
  }

  async function guardar() {
    const n = Number(valor)
    if (valor.trim() === '' || !Number.isInteger(n) || n < 0) {
      setError('Escribe un número entero de 0 o más.')
      return
    }
    if (n === minimo) {
      cerrar()
      return
    }
    setGuardando(true)
    setError(null)
    try {
      await onGuardar(n)
      cerrar()
    } catch (e) {
      setError(mensajeDe(e))
    } finally {
      setGuardando(false)
    }
  }

  if (!editando) {
    return (
      <button
        ref={boton}
        type="button"
        className="inv-minimo-btn"
        onClick={() => {
          setValor(String(minimo))
          setError(null)
          setEditando(true)
        }}
        aria-label={`Mínimo de ${contexto}: ${fmtCajas(minimo)}. Editar mínimo`}
        title="Editar mínimo"
      >
        <span>Mín. {fmtNum(minimo)}</span>
        <Pencil size={12} aria-hidden />
      </button>
    )
  }
  return (
    <div className="inv-minimo-editor">
      <input
        ref={input}
        type="number"
        min={0}
        step={1}
        inputMode="numeric"
        className="rc-input inv-minimo-input"
        value={valor}
        disabled={guardando}
        aria-label={`Nuevo mínimo de ${contexto} (cajas)`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? idError : undefined}
        onChange={(e) => setValor(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            void guardar()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            cerrar()
          }
        }}
      />
      <Boton tam="sm" aria-label="Guardar mínimo" title="Guardar" icono={<Check size={14} aria-hidden />} cargando={guardando} onClick={() => void guardar()} />
      <Boton tam="sm" variante="fantasma" aria-label="Cancelar edición del mínimo" title="Cancelar" icono={<X size={14} aria-hidden />} disabled={guardando} onClick={cerrar} />
      {error && (
        <span id={idError} className="inv-minimo-error" role="alert">
          {error}
        </span>
      )}
    </div>
  )
}

function Buscador({ valor, onCambiar, etiqueta, placeholder }: { valor: string; onCambiar: (v: string) => void; etiqueta: string; placeholder: string }) {
  return (
    <Campo etiqueta={etiqueta}>
      <span className="inv-buscar">
        <Search size={16} aria-hidden />
        <input type="search" value={valor} placeholder={placeholder} onChange={(e) => onCambiar(e.target.value)} />
      </span>
    </Campo>
  )
}

// ---------------------------------------------------------------------------------------------
// 1) Existencias
// ---------------------------------------------------------------------------------------------

function PanelExistencias({
  ix, filtros, setFiltros, onMinimo, onMovimiento, onRegistro,
}: {
  ix: Indices
  filtros: FiltrosEx
  setFiltros: (f: FiltrosEx) => void
  onMinimo: (sucursal: string, producto: string, minimo: number) => Promise<void>
  onMovimiento: (sucursal: string, producto: string) => void
  onRegistro: (sucursal: string, producto: string) => void
}) {
  const suc = filtros.sucursal ? ix.sucursalPorId.get(filtros.sucursal) ?? null : null
  const q = normalizar(filtros.busqueda)
  const filas = ix.productos.filter((p) => {
    if (q && !normalizar(`${p.sku} ${p.descripcion} ${p.presentacion ?? ''}`).includes(q)) return false
    if (filtros.soloBajo) {
      if (suc) {
        const e = ix.ex(suc.id, p.id)
        return bajoMinimo(e.existencia, e.minimo)
      }
      return ix.sucursales.some((s) => {
        const e = ix.ex(s.id, p.id)
        return bajoMinimo(e.existencia, e.minimo)
      })
    }
    return true
  })
  const hayFiltros = !!filtros.busqueda || filtros.soloBajo

  return (
    <div className="rc-pila">
      <div className="inv-filtros">
        <Campo etiqueta="Sucursal">
          <select value={suc?.id ?? ''} onChange={(e) => setFiltros({ ...filtros, sucursal: e.target.value })}>
            <option value="">Todas (matriz producto × sucursal)</option>
            {ix.sucursales.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nombre}
                {s.tipo === 'cedis' ? ' (CEDIS)' : ''}
              </option>
            ))}
          </select>
        </Campo>
        <Buscador etiqueta="Buscar producto" placeholder="SKU o descripción" valor={filtros.busqueda} onCambiar={(v) => setFiltros({ ...filtros, busqueda: v })} />
        <label className="inv-check">
          <input type="checkbox" checked={filtros.soloBajo} onChange={(e) => setFiltros({ ...filtros, soloBajo: e.target.checked })} />
          <AlertTriangle size={16} aria-hidden />
          Solo bajo mínimo
        </label>
      </div>

      <p className="inv-resumen" aria-live="polite">
        {fmtNum(filas.length)} de {fmtNum(ix.productos.length)} productos
        {suc ? ` en ${suc.nombre}` : ' en todas las sucursales'}. Toca «Mín.» para cambiar el mínimo de una sucursal.
      </p>

      {filas.length === 0 ? (
        <Vacio
          icono={<Search size={28} aria-hidden />}
          titulo={ix.productos.length === 0 ? 'Aún no hay productos' : 'Ningún producto coincide'}
          texto={ix.productos.length === 0 ? 'Da de alta productos en la pestaña «Productos».' : 'Cambia la búsqueda o quita el filtro de bajo mínimo.'}
          accion={
            hayFiltros ? (
              <Boton variante="secundario" tam="sm" onClick={() => setFiltros({ ...filtros, busqueda: '', soloBajo: false })}>
                Quitar filtros
              </Boton>
            ) : undefined
          }
        />
      ) : suc ? (
        <TablaSucursal ix={ix} suc={suc} filas={filas} onMinimo={onMinimo} onMovimiento={onMovimiento} onRegistro={onRegistro} />
      ) : (
        <TablaMatriz ix={ix} filas={filas} onMinimo={onMinimo} onMovimiento={onMovimiento} onRegistro={onRegistro} />
      )}
    </div>
  )
}

function AccionesFila({ etiqueta, onMovimiento, onRegistro }: { etiqueta: string; onMovimiento: () => void; onRegistro: () => void }) {
  return (
    <div className="inv-acciones-fila">
      <Boton variante="fantasma" tam="sm" icono={<ClipboardPen size={15} aria-hidden />} aria-label={`Registrar movimiento de ${etiqueta}`} title="Registrar movimiento" onClick={onMovimiento} />
      <Boton variante="fantasma" tam="sm" icono={<History size={15} aria-hidden />} aria-label={`Ver registro de ${etiqueta}`} title="Ver registro" onClick={onRegistro} />
    </div>
  )
}

function TablaMatriz({
  ix, filas, onMinimo, onMovimiento, onRegistro,
}: {
  ix: Indices
  filas: Producto[]
  onMinimo: (sucursal: string, producto: string, minimo: number) => Promise<void>
  onMovimiento: (sucursal: string, producto: string) => void
  onRegistro: (sucursal: string, producto: string) => void
}) {
  const totSuc = ix.sucursales.map((s) => filas.reduce((a, p) => a + ix.ex(s.id, p.id).existencia, 0))
  const totCajas = filas.reduce((a, p) => a + ix.totalProducto(p.id), 0)
  const totPeso = filas.reduce((a, p) => a + ix.totalProducto(p.id) * Number(p.peso_kg), 0)
  return (
    <div className="rc-tabla-envoltura inv-envoltura" role="region" aria-label="Matriz de existencias por producto y sucursal" tabIndex={0}>
      <table className="rc-tabla inv-tabla">
        <caption className="sr-only">Existencias en cajas por producto y sucursal, con mínimo por sucursal y total por producto</caption>
        <thead>
          <tr>
            <th scope="col" className="inv-fija">Producto</th>
            {ix.sucursales.map((s) => (
              <th scope="col" key={s.id} className="inv-der">
                {s.nombre}
                {s.tipo === 'cedis' && <span className="inv-tag">CEDIS</span>}
              </th>
            ))}
            <th scope="col" className="inv-der">Total</th>
            <th scope="col" className="inv-der">Peso total</th>
            <th scope="col"><span className="sr-only">Acciones</span></th>
          </tr>
        </thead>
        <tbody>
          {filas.map((p) => {
            const total = ix.totalProducto(p.id)
            return (
              <tr key={p.id}>
                <th scope="row" className="inv-fija"><CeldaProducto p={p} /></th>
                {ix.sucursales.map((s) => {
                  const e = ix.ex(s.id, p.id)
                  const bajo = bajoMinimo(e.existencia, e.minimo)
                  return (
                    <td key={s.id} className={`inv-der ${bajo ? 'is-bajo' : ''}`}>
                      <div className="inv-celda">
                        <span className="inv-ex">{fmtNum(e.existencia)}</span>
                        {bajo && (
                          <span className="inv-alerta">
                            <AlertTriangle size={13} aria-hidden />
                            {e.existencia <= 0 ? 'Agotado' : 'Bajo mínimo'}
                          </span>
                        )}
                        <EditorMinimo minimo={e.minimo} contexto={`${p.sku} en ${s.nombre}`} onGuardar={(n) => onMinimo(s.id, p.id, n)} />
                      </div>
                    </td>
                  )
                })}
                <td className="inv-der rc-num"><strong>{fmtNum(total)}</strong></td>
                <td className="inv-der rc-num inv-nowrap">{fmtKg(redondear(total * Number(p.peso_kg)))}</td>
                <td>
                  <AccionesFila etiqueta={p.sku} onMovimiento={() => onMovimiento('', p.id)} onRegistro={() => onRegistro('', p.id)} />
                </td>
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className="inv-fija">Total {filas.length !== ix.productos.length ? '(filtrado)' : 'por sucursal'}</th>
            {totSuc.map((t, i) => (
              <td key={ix.sucursales[i].id} className="inv-der rc-num"><strong>{fmtNum(t)}</strong></td>
            ))}
            <td className="inv-der rc-num"><strong>{fmtNum(totCajas)}</strong></td>
            <td className="inv-der rc-num inv-nowrap"><strong>{fmtKg(redondear(totPeso))}</strong></td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

function TablaSucursal({
  ix, suc, filas, onMinimo, onMovimiento, onRegistro,
}: {
  ix: Indices
  suc: Sucursal
  filas: Producto[]
  onMinimo: (sucursal: string, producto: string, minimo: number) => Promise<void>
  onMovimiento: (sucursal: string, producto: string) => void
  onRegistro: (sucursal: string, producto: string) => void
}) {
  let totCajas = 0
  let totPeso = 0
  let totVol = 0
  for (const p of filas) {
    const ex = ix.ex(suc.id, p.id).existencia
    totCajas += ex
    totPeso += ex * Number(p.peso_kg)
    totVol += ex * volumenCajaM3(p)
  }
  return (
    <div className="rc-tabla-envoltura inv-envoltura" role="region" aria-label={`Existencias de ${suc.nombre}`} tabIndex={0}>
      <table className="rc-tabla inv-tabla">
        <caption className="sr-only">Existencias de {suc.nombre} por producto, con mínimo editable</caption>
        <thead>
          <tr>
            <th scope="col" className="inv-fija">Producto</th>
            <th scope="col" className="inv-der">Existencia (cajas)</th>
            <th scope="col">Mínimo</th>
            <th scope="col">Estado</th>
            <th scope="col" className="inv-der">Total en la red</th>
            <th scope="col" className="inv-der">Peso</th>
            <th scope="col" className="inv-der">Volumen</th>
            <th scope="col"><span className="sr-only">Acciones</span></th>
          </tr>
        </thead>
        <tbody>
          {filas.map((p) => {
            const e = ix.ex(suc.id, p.id)
            const bajo = bajoMinimo(e.existencia, e.minimo)
            return (
              <tr key={p.id}>
                <th scope="row" className="inv-fija"><CeldaProducto p={p} /></th>
                <td className={`inv-der ${bajo ? 'is-bajo' : ''}`}><span className="inv-ex">{fmtNum(e.existencia)}</span></td>
                <td><EditorMinimo minimo={e.minimo} contexto={`${p.sku} en ${suc.nombre}`} onGuardar={(n) => onMinimo(suc.id, p.id, n)} /></td>
                <td><EstadoExistencia existencia={e.existencia} minimo={e.minimo} /></td>
                <td className="inv-der rc-num">{fmtNum(ix.totalProducto(p.id))}</td>
                <td className="inv-der rc-num inv-nowrap">{fmtKg(redondear(e.existencia * Number(p.peso_kg)))}</td>
                <td className="inv-der rc-num inv-nowrap">{fmtM3(e.existencia * volumenCajaM3(p))}</td>
                <td>
                  <AccionesFila etiqueta={`${p.sku} en ${suc.nombre}`} onMovimiento={() => onMovimiento(suc.id, p.id)} onRegistro={() => onRegistro(suc.id, p.id)} />
                </td>
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className="inv-fija">Total {suc.nombre}</th>
            <td className="inv-der rc-num"><strong>{fmtNum(totCajas)}</strong></td>
            <td colSpan={3} />
            <td className="inv-der rc-num inv-nowrap"><strong>{fmtKg(redondear(totPeso))}</strong></td>
            <td className="inv-der rc-num inv-nowrap"><strong>{fmtM3(totVol)}</strong></td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// 2) Registro (bitácora inmutable)
// ---------------------------------------------------------------------------------------------

function PanelRegistro({
  d, ix, filtros, setFiltros,
}: { d: DatosInventario; ix: Indices; filtros: FiltrosRegistro; setFiltros: (f: FiltrosRegistro) => void }) {
  const q = normalizar(filtros.texto)
  const filtrados = useMemo(
    () =>
      d.movimientos.filter((m) => {
        if (filtros.tipo && m.tipo !== filtros.tipo) return false
        if (filtros.sucursal && m.sucursal_id !== filtros.sucursal) return false
        if (filtros.producto && m.producto_id !== filtros.producto) return false
        if (q && !normalizar([m.sku, m.descripcion, m.sucursal, m.folio ?? '', m.unidad ?? '', m.nota ?? ''].join(' ')).includes(q)) return false
        return true
      }),
    [d.movimientos, filtros, q],
  )
  const hayFiltros = !!(filtros.tipo || filtros.sucursal || filtros.producto || filtros.texto)

  return (
    <div className="rc-pila">
      <div className="rc-aviso inv-inmutable">
        <Lock size={18} aria-hidden style={{ flex: 'none', marginTop: 1 }} />
        <div>
          <strong>Registro inmutable guardado en Supabase.</strong> Cada entrada, salida, ajuste, carga, descarga y recepción
          queda asentada con la existencia resultante; no se edita ni se borra. Para corregir, registra un ajuste. Se muestran
          los {fmtNum(d.movimientos.length)} movimientos más recientes.
        </div>
      </div>

      <div className="inv-filtros">
        <Campo etiqueta="Tipo">
          <select value={filtros.tipo} onChange={(e) => setFiltros({ ...filtros, tipo: e.target.value as FiltrosRegistro['tipo'] })}>
            <option value="">Todos los tipos</option>
            {ORDEN_TIPOS.map((t) => (
              <option key={t} value={t}>{TIPOS[t].etiqueta}</option>
            ))}
          </select>
        </Campo>
        <Campo etiqueta="Sucursal">
          <select value={filtros.sucursal} onChange={(e) => setFiltros({ ...filtros, sucursal: e.target.value })}>
            <option value="">Todas las sucursales</option>
            {ix.sucursales.map((s) => (
              <option key={s.id} value={s.id}>{s.nombre}</option>
            ))}
          </select>
        </Campo>
        <Campo etiqueta="Producto">
          <select value={filtros.producto} onChange={(e) => setFiltros({ ...filtros, producto: e.target.value })}>
            <option value="">Todos los productos</option>
            {ix.productos.map((p) => (
              <option key={p.id} value={p.id}>{p.sku} — {p.descripcion}</option>
            ))}
          </select>
        </Campo>
        <Buscador etiqueta="Texto" placeholder="Folio, unidad, nota…" valor={filtros.texto} onCambiar={(v) => setFiltros({ ...filtros, texto: v })} />
      </div>

      <div className="inv-barra">
        <p className="inv-resumen" aria-live="polite">
          {fmtNum(filtrados.length)} de {fmtNum(d.movimientos.length)} movimientos
        </p>
        <div className="rc-acciones">
          {hayFiltros && (
            <Boton variante="fantasma" tam="sm" icono={<X size={14} aria-hidden />} onClick={() => setFiltros(FILTROS_REG_VACIOS)}>
              Limpiar filtros
            </Boton>
          )}
          <Boton variante="secundario" tam="sm" icono={<Download size={15} aria-hidden />} disabled={filtrados.length === 0} onClick={() => descargarCsv(filtrados)}>
            Descargar CSV
          </Boton>
        </div>
      </div>

      {filtrados.length === 0 ? (
        <Vacio icono={<History size={28} aria-hidden />} titulo="Sin movimientos" texto={hayFiltros ? 'Ningún movimiento coincide con los filtros.' : 'Todavía no hay movimientos registrados.'} />
      ) : (
        <div className="rc-tabla-envoltura inv-envoltura" role="region" aria-label="Registro de movimientos de inventario" tabIndex={0}>
          <table className="rc-tabla inv-tabla">
            <caption className="sr-only">Registro de movimientos de inventario, del más reciente al más antiguo</caption>
            <thead>
              <tr>
                <th scope="col">Fecha y hora</th>
                <th scope="col">Tipo</th>
                <th scope="col">Sucursal</th>
                <th scope="col">Producto</th>
                <th scope="col" className="inv-der">Cantidad</th>
                <th scope="col" className="inv-der">Existencia resultante</th>
                <th scope="col">Unidad / folio</th>
                <th scope="col">Nota</th>
              </tr>
            </thead>
            <tbody>
              {filtrados.map((m) => {
                const c = Number(m.cantidad)
                return (
                  <tr key={m.id}>
                    <td className="rc-num inv-nowrap">
                      <time dateTime={m.creado_en}>{fmtFechaHora(m.creado_en)}</time>
                    </td>
                    <td><TipoChip tipo={m.tipo} /></td>
                    <td className="inv-nowrap">{m.sucursal}</td>
                    <td>
                      <span className="inv-sku">{m.sku}</span>
                      <span className="inv-sub">{m.descripcion}</span>
                    </td>
                    <td className={`inv-der rc-num inv-nowrap ${c < 0 ? 'inv-neg' : 'inv-pos'}`}>
                      <span aria-label={c < 0 ? `sale ${fmtCajas(-c)}` : `entra ${fmtCajas(c)}`}>{fmtCantidad(c)}</span>
                    </td>
                    <td className="inv-der rc-num">{fmtNum(m.existencia_resultante)}</td>
                    <td className="inv-nowrap">
                      {m.unidad || m.folio ? (
                        <>
                          {m.unidad && <span className="inv-unidad"><Truck size={13} aria-hidden />{m.unidad}</span>}
                          {m.folio && <span className="rc-folio inv-folio">{m.folio}</span>}
                        </>
                      ) : (
                        <span className="rc-muted">—</span>
                      )}
                    </td>
                    <td className="inv-nota">{m.nota || <span className="rc-muted">—</span>}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// 3) Registrar movimiento
// ---------------------------------------------------------------------------------------------

function PanelMovimiento({
  d, ix, presel, onHecho,
}: { d: DatosInventario; ix: Indices; presel: Preseleccion; onHecho: (inv: DatosInventario) => void }) {
  const [sucursal, setSucursal] = useState('')
  const [producto, setProducto] = useState('')
  const [tipo, setTipo] = useState<TipoManual>('entrada')
  const [cantidad, setCantidad] = useState('')
  const [nota, setNota] = useState('')
  const [intentado, setIntentado] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [exito, setExito] = useState<string | null>(null)
  const refCantidad = useRef<HTMLInputElement>(null)
  const refProducto = useRef<HTMLSelectElement>(null)

  useEffect(() => {
    if (presel.n === 0) return
    if (presel.sucursal) setSucursal(presel.sucursal)
    if (presel.producto) setProducto(presel.producto)
    setExito(null)
    setError(null)
    setIntentado(false)
    refCantidad.current?.focus()
  }, [presel])

  const sucEf = sucursal && ix.sucursalPorId.has(sucursal) ? sucursal : ix.sucursales[0]?.id ?? ''
  const suc = ix.sucursalPorId.get(sucEf) ?? null
  const prod = producto ? ix.productoPorId.get(producto) ?? null : null
  const actual = suc && prod ? ix.ex(suc.id, prod.id) : null
  const n = cantidad.trim() === '' ? NaN : Number(cantidad)
  const entero = Number.isInteger(n)

  let errCantidad: string | null = null
  if (cantidad.trim() === '') errCantidad = tipo === 'ajuste' ? 'Escribe la nueva existencia (conteo físico).' : 'Escribe la cantidad de cajas.'
  else if (!entero) errCantidad = 'Usa un número entero de cajas.'
  else if (tipo !== 'ajuste' && n <= 0) errCantidad = 'La cantidad debe ser mayor que 0.'
  else if (tipo === 'ajuste' && n < 0) errCantidad = 'La nueva existencia no puede ser negativa.'
  else if (tipo === 'salida' && actual && n > actual.existencia)
    errCantidad = `No alcanza: solo hay ${fmtCajas(actual.existencia)} en ${suc?.nombre}. Una salida no puede dejar el inventario en negativo.`
  const errProducto = !prod ? 'Elige un producto.' : null
  const mostrarErrCantidad = !!errCantidad && (intentado || cantidad.trim() !== '')

  const resultante = actual && entero && !errCantidad ? (tipo === 'entrada' ? actual.existencia + n : tipo === 'salida' ? actual.existencia - n : n) : null
  const delta = resultante != null && actual ? resultante - actual.existencia : null
  const recientes = prod && suc ? d.movimientos.filter((m) => m.sucursal_id === suc.id && m.producto_id === prod.id).slice(0, 5) : []

  async function enviar(e: FormEvent) {
    e.preventDefault()
    setIntentado(true)
    setExito(null)
    setError(null)
    if (errProducto) {
      refProducto.current?.focus()
      return
    }
    if (errCantidad || !suc || !prod) {
      refCantidad.current?.focus()
      return
    }
    setEnviando(true)
    try {
      const inv = await apiInventario.registrarMovimiento({ sucursal: suc.id, producto: prod.id, tipo, cantidad: n, nota: nota.trim() || null })
      onHecho(inv)
      const nueva = inv.existencias.find((x) => x.sucursal_id === suc.id && x.producto_id === prod.id)
      const exNueva = nueva ? Number(nueva.existencia) : resultante ?? 0
      const que = `${prod.sku} (${prod.descripcion}) en ${suc.nombre}`
      setExito(
        tipo === 'ajuste'
          ? `Ajuste registrado: ${que} quedó en ${fmtCajas(exNueva)} (diferencia ${fmtCantidad(delta ?? 0)}).`
          : `${TIPOS[tipo].etiqueta} registrada: ${fmtCantidad(tipo === 'salida' ? -n : n)} cajas de ${que}. Existencia nueva: ${fmtCajas(exNueva)}.`,
      )
      setCantidad('')
      setNota('')
      setIntentado(false)
    } catch (err) {
      setError(mensajeDe(err))
    } finally {
      setEnviando(false)
    }
  }

  const IconoTipo = TIPOS[tipo].Icono
  if (ix.sucursales.length === 0 || ix.productos.length === 0) {
    return <Vacio icono={<ClipboardPen size={28} aria-hidden />} titulo="Faltan datos" texto="Necesitas al menos una sucursal y un producto para registrar movimientos." />
  }

  return (
    <div className="inv-mov">
      <form className="rc-pila" onSubmit={enviar} noValidate aria-label="Registrar movimiento de inventario">
        {exito && <Exito onCerrar={() => setExito(null)}>{exito}</Exito>}
        {error && <ErrorCaja mensaje={error} />}

        <div className="rc-form-grid">
          <Campo etiqueta="Sucursal">
            <select value={sucEf} onChange={(e) => setSucursal(e.target.value)}>
              {ix.sucursales.map((s) => (
                <option key={s.id} value={s.id}>{s.nombre}{s.tipo === 'cedis' ? ' (CEDIS)' : ''}</option>
              ))}
            </select>
          </Campo>
          <Campo etiqueta="Producto" ayuda={intentado && errProducto ? <span className="inv-campo-error" id="inv-mov-err-prod">{errProducto}</span> : undefined}>
            <select
              ref={refProducto}
              value={prod?.id ?? ''}
              aria-invalid={intentado && errProducto ? true : undefined}
              aria-describedby={intentado && errProducto ? 'inv-mov-err-prod' : undefined}
              onChange={(e) => setProducto(e.target.value)}
            >
              <option value="">Elige un producto…</option>
              {ix.productos.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku} — {p.descripcion} ({fmtNum(ix.ex(sucEf, p.id).existencia)} en existencia)
                </option>
              ))}
            </select>
          </Campo>
        </div>

        <fieldset className="inv-tipos">
          <legend>Tipo de movimiento</legend>
          {(['entrada', 'salida', 'ajuste'] as const).map((t) => {
            const M = TIPOS[t]
            return (
              <label key={t} className={`inv-tipo ${tipo === t ? 'is-activo' : ''}`}>
                <input type="radio" name="inv-tipo-mov" value={t} checked={tipo === t} onChange={() => setTipo(t)} />
                <M.Icono size={18} aria-hidden />
                <span>
                  <strong>{M.etiqueta}</strong>
                  <small>{AYUDA_TIPO[t]}</small>
                </span>
              </label>
            )
          })}
        </fieldset>

        <div className="rc-form-grid">
          <Campo
            etiqueta={tipo === 'ajuste' ? 'Nueva existencia (cajas)' : 'Cantidad (cajas)'}
            ayuda={
              mostrarErrCantidad ? (
                <span className="inv-campo-error" id="inv-mov-err-cant">{errCantidad}</span>
              ) : tipo === 'ajuste' ? (
                'Escribe lo que contaste físicamente; se registra la diferencia.'
              ) : undefined
            }
          >
            <input
              ref={refCantidad}
              type="number"
              inputMode="numeric"
              min={tipo === 'ajuste' ? 0 : 1}
              step={1}
              value={cantidad}
              aria-invalid={mostrarErrCantidad ? true : undefined}
              aria-describedby={mostrarErrCantidad ? 'inv-mov-err-cant' : undefined}
              onChange={(e) => setCantidad(e.target.value)}
            />
          </Campo>
          <Campo etiqueta="Nota (opcional)" ayuda="Motivo, documento o referencia. Queda en el registro.">
            <input type="text" maxLength={240} value={nota} placeholder={tipo === 'ajuste' ? 'Conteo físico del turno…' : 'Factura, merma, devolución…'} onChange={(e) => setNota(e.target.value)} />
          </Campo>
        </div>

        <div>
          <Boton type="submit" cargando={enviando} icono={<IconoTipo size={17} aria-hidden />}>
            Registrar {TIPOS[tipo].etiqueta.toLowerCase()}
          </Boton>
        </div>
      </form>

      <aside className="inv-previa" aria-label="Vista previa del movimiento" aria-live="polite">
        <h3>Vista previa</h3>
        {!prod || !actual ? (
          <p className="rc-muted">Elige sucursal y producto para ver la existencia actual y la resultante.</p>
        ) : (
          <>
            <p className="inv-previa-que">
              <span className="inv-sku">{prod.sku}</span> {prod.descripcion}
              <span className="inv-sub">en {suc?.nombre}</span>
            </p>
            <div className="inv-previa-cifras">
              <div>
                <span className="inv-previa-etq">Actual</span>
                <span className="inv-previa-num">{fmtNum(actual.existencia)}</span>
              </div>
              <span className="inv-previa-flecha" aria-hidden>→</span>
              <div>
                <span className="inv-previa-etq">Resultante</span>
                <span className="inv-previa-num">{resultante == null ? '—' : fmtNum(resultante)}</span>
              </div>
              {delta != null && (
                <span className={`inv-delta ${delta < 0 ? 'inv-neg' : ''}`}>
                  {delta === 0 ? 'Sin diferencia' : `${fmtCantidad(delta)} cajas`}
                </span>
              )}
            </div>
            {errCantidad && mostrarErrCantidad && tipo === 'salida' && actual && n > actual.existencia && (
              <p className="inv-previa-alerta" role="alert">
                <AlertTriangle size={15} aria-hidden /> Quedaría en {fmtNum(actual.existencia - n)}: no se permite inventario negativo.
              </p>
            )}
            {resultante != null && bajoMinimo(resultante, actual.minimo) && (
              <p className="inv-previa-alerta">
                <AlertTriangle size={15} aria-hidden /> Quedará bajo mínimo (mín. {fmtNum(actual.minimo)}).
              </p>
            )}
            {resultante != null && delta === 0 && tipo === 'ajuste' && (
              <p className="inv-previa-nota"><Info size={15} aria-hidden /> Se asentará un conteo sin diferencia.</p>
            )}
            <dl className="inv-previa-datos">
              <div><dt>Mínimo</dt><dd>{fmtCajas(actual.minimo)}</dd></div>
              <div><dt>Peso resultante</dt><dd>{resultante == null ? '—' : fmtKg(redondear(resultante * Number(prod.peso_kg)))}</dd></div>
              <div><dt>Volumen resultante</dt><dd>{resultante == null ? '—' : fmtM3(resultante * volumenCajaM3(prod))}</dd></div>
            </dl>
            <h4>Últimos movimientos</h4>
            {recientes.length === 0 ? (
              <p className="rc-muted">Sin movimientos recientes de este producto en esta sucursal.</p>
            ) : (
              <ul className="inv-recientes">
                {recientes.map((m) => (
                  <li key={m.id}>
                    <TipoChip tipo={m.tipo} />
                    <span className={`rc-num ${Number(m.cantidad) < 0 ? 'inv-neg' : 'inv-pos'}`}>{fmtCantidad(Number(m.cantidad))}</span>
                    <span className="rc-muted">→ {fmtNum(m.existencia_resultante)}</span>
                    <time className="rc-muted" dateTime={m.creado_en}>{fmtFechaHora(m.creado_en)}</time>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </aside>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// 4) Productos
// ---------------------------------------------------------------------------------------------

function PanelProductos({ d, ix, onHecho }: { d: DatosInventario; ix: Indices; onHecho: (inv: DatosInventario) => void }) {
  const [busqueda, setBusqueda] = useState('')
  const [modal, setModal] = useState<{ producto: Producto | null; n: number } | null>(null)
  const [exito, setExito] = useState<string | null>(null)
  const q = normalizar(busqueda)
  const filas = ix.productos.filter((p) => !q || normalizar(`${p.sku} ${p.descripcion} ${p.presentacion ?? ''}`).includes(q))
  const cerrar = useCallback(() => setModal(null), [])

  return (
    <div className="rc-pila">
      {exito && <Exito onCerrar={() => setExito(null)}>{exito}</Exito>}
      <div className="inv-barra">
        <div className="inv-barra-busca">
          <Buscador etiqueta="Buscar en el catálogo" placeholder="SKU o descripción" valor={busqueda} onCambiar={setBusqueda} />
        </div>
        <Boton icono={<Plus size={17} aria-hidden />} onClick={() => setModal((m) => ({ producto: null, n: (m?.n ?? 0) + 1 }))}>
          Nuevo producto
        </Boton>
      </div>
      <p className="inv-resumen" aria-live="polite">
        {fmtNum(filas.length)} de {fmtNum(d.productos.length)} productos. Medidas y peso son por caja; se usan para acomodar la carga en 3D.
      </p>

      {filas.length === 0 ? (
        <Vacio icono={<Package size={28} aria-hidden />} titulo={d.productos.length ? 'Ningún producto coincide' : 'Catálogo vacío'} texto={d.productos.length ? 'Cambia la búsqueda.' : 'Agrega el primer producto con «Nuevo producto».'} />
      ) : (
        <div className="rc-tabla-envoltura inv-envoltura" role="region" aria-label="Catálogo de productos" tabIndex={0}>
          <table className="rc-tabla inv-tabla">
            <caption className="sr-only">Catálogo de productos con medidas, peso y volumen por caja</caption>
            <thead>
              <tr>
                <th scope="col" className="inv-fija">Producto</th>
                <th scope="col">Medidas por caja (L × A × H)</th>
                <th scope="col" className="inv-der">Peso por caja</th>
                <th scope="col" className="inv-der">Volumen por caja</th>
                <th scope="col">Apilable</th>
                <th scope="col" className="inv-der">Máx. apilado</th>
                <th scope="col">Color 3D</th>
                <th scope="col" className="inv-der">Existencia total</th>
                <th scope="col"><span className="sr-only">Acciones</span></th>
              </tr>
            </thead>
            <tbody>
              {filas.map((p) => (
                <tr key={p.id}>
                  <th scope="row" className="inv-fija"><CeldaProducto p={p} /></th>
                  <td className="rc-num inv-nowrap">
                    <Ruler size={14} aria-hidden className="inv-ico-tenue" /> {fmtCm(p.largo_cm)} × {fmtCm(p.ancho_cm)} × {fmtCm(p.alto_cm)} cm
                  </td>
                  <td className="inv-der rc-num inv-nowrap">{fmtKg(p.peso_kg)}</td>
                  <td className="inv-der rc-num inv-nowrap">{fmtM3(volumenCajaM3(p))}</td>
                  <td>
                    {p.apilable ? (
                      <Chip tono="neutro" icono={<Layers aria-hidden />}>Sí, apilable</Chip>
                    ) : (
                      <Chip tono="suave" icono={<X aria-hidden />}>No apilable</Chip>
                    )}
                  </td>
                  <td className="inv-der rc-num">{p.apilable ? fmtNum(p.max_apilado) : '1'}</td>
                  <td>
                    <span className="inv-color">
                      <span className="inv-muestra" style={{ background: p.color ?? 'transparent' }} data-auto={p.color ? undefined : 'si'} aria-hidden />
                      {p.color ? <span className="rc-mono">{p.color.toUpperCase()}</span> : <span className="rc-muted">Automático</span>}
                    </span>
                  </td>
                  <td className="inv-der rc-num">{fmtNum(ix.totalProducto(p.id))}</td>
                  <td>
                    <Boton variante="fantasma" tam="sm" icono={<Pencil size={14} aria-hidden />} aria-label={`Editar ${p.sku}`} onClick={() => setModal((m) => ({ producto: p, n: (m?.n ?? 0) + 1 }))}>
                      Editar
                    </Boton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modal && (
        <ModalProducto
          key={`${modal.producto?.id ?? 'nuevo'}-${modal.n}`}
          producto={modal.producto}
          productos={d.productos}
          onCerrar={cerrar}
          onGuardado={(inv, msj) => {
            onHecho(inv)
            setExito(msj)
            setModal(null)
          }}
        />
      )}
    </div>
  )
}

interface BorradorProducto {
  sku: string; descripcion: string; presentacion: string
  largo_cm: string; ancho_cm: string; alto_cm: string; peso_kg: string
  apilable: boolean; max_apilado: string; color: string | null
}
const numero = (s: string) => (s.trim() === '' ? NaN : Number(s.replace(',', '.')))

function borradorDe(p: Producto | null): BorradorProducto {
  return {
    sku: p?.sku ?? '', descripcion: p?.descripcion ?? '', presentacion: p?.presentacion ?? '',
    largo_cm: p ? String(p.largo_cm) : '', ancho_cm: p ? String(p.ancho_cm) : '', alto_cm: p ? String(p.alto_cm) : '',
    peso_kg: p ? String(p.peso_kg) : '', apilable: p?.apilable ?? true, max_apilado: String(p?.max_apilado ?? 5), color: p?.color ?? null,
  }
}

function validarProducto(b: BorradorProducto, productos: Producto[], id: string | null) {
  const e: Partial<Record<keyof BorradorProducto, string>> = {}
  const sku = b.sku.trim()
  if (!sku) e.sku = 'El SKU es obligatorio.'
  else if (sku.length > 40) e.sku = 'Máximo 40 caracteres.'
  else if (productos.some((p) => p.id !== id && p.sku.trim().toLowerCase() === sku.toLowerCase())) e.sku = 'Ya existe un producto con ese SKU.'
  if (!b.descripcion.trim()) e.descripcion = 'La descripción es obligatoria.'
  for (const k of ['largo_cm', 'ancho_cm', 'alto_cm'] as const) {
    const v = numero(b[k])
    if (!Number.isFinite(v) || v <= 0) e[k] = 'Mayor que 0 cm.'
    else if (v > 1500) e[k] = 'Máximo 1500 cm.'
  }
  const peso = numero(b.peso_kg)
  if (!Number.isFinite(peso) || peso <= 0) e.peso_kg = 'Mayor que 0 kg.'
  else if (peso > 5000) e.peso_kg = 'Máximo 5000 kg por caja.'
  if (b.apilable) {
    const m = Number(b.max_apilado)
    if (!Number.isInteger(m) || m < 1 || m > 50) e.max_apilado = 'Entero de 1 a 50.'
  }
  return e
}

function ModalProducto({
  producto, productos, onCerrar, onGuardado,
}: { producto: Producto | null; productos: Producto[]; onCerrar: () => void; onGuardado: (inv: DatosInventario, mensaje: string) => void }) {
  const [b, setB] = useState<BorradorProducto>(() => borradorDe(producto))
  const [intentado, setIntentado] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const errores = validarProducto(b, productos, producto?.id ?? null)
  const vol = [numero(b.largo_cm), numero(b.ancho_cm), numero(b.alto_cm)].every((v) => Number.isFinite(v) && v > 0)
    ? volumenCajaM3({ largo_cm: numero(b.largo_cm), ancho_cm: numero(b.ancho_cm), alto_cm: numero(b.alto_cm) })
    : null
  const set = <K extends keyof BorradorProducto>(k: K, v: BorradorProducto[K]) => setB((x) => ({ ...x, [k]: v }))
  const err = (k: keyof BorradorProducto) => (intentado ? errores[k] : undefined)
  const ayuda = (k: keyof BorradorProducto, normal?: ReactNode) => {
    const m = err(k)
    return m ? <span className="inv-campo-error" id={`inv-prod-err-${k}`}>{m}</span> : normal
  }
  const aria = (k: keyof BorradorProducto) =>
    err(k) ? { 'aria-invalid': true as const, 'aria-describedby': `inv-prod-err-${k}` } : {}

  async function guardar(e: FormEvent) {
    e.preventDefault()
    setIntentado(true)
    setError(null)
    const primero = Object.keys(errores)[0]
    if (primero) {
      document.getElementById(`inv-prod-${primero}`)?.focus()
      return
    }
    setGuardando(true)
    try {
      const sku = b.sku.trim()
      const inv = await apiInventario.guardarProducto({
        id: producto?.id ?? null,
        sku,
        descripcion: b.descripcion.trim(),
        presentacion: b.presentacion.trim() || null,
        largo_cm: numero(b.largo_cm),
        ancho_cm: numero(b.ancho_cm),
        alto_cm: numero(b.alto_cm),
        peso_kg: numero(b.peso_kg),
        apilable: b.apilable,
        max_apilado: b.apilable ? Number(b.max_apilado) : 1,
        color: b.color,
      })
      onGuardado(inv, producto ? `Producto ${sku} actualizado.` : `Producto ${sku} creado. Ya puedes registrar entradas.`)
    } catch (er) {
      setError(mensajeDe(er))
      setGuardando(false)
    }
  }

  return (
    <Modal
      abierto
      titulo={producto ? `Editar ${producto.sku}` : 'Nuevo producto'}
      onCerrar={onCerrar}
      pie={
        <>
          <Boton variante="secundario" onClick={onCerrar} disabled={guardando}>Cancelar</Boton>
          <Boton type="submit" form="inv-form-producto" cargando={guardando} icono={<Check size={16} aria-hidden />}>
            {producto ? 'Guardar cambios' : 'Crear producto'}
          </Boton>
        </>
      }
    >
      <form id="inv-form-producto" className="rc-pila" onSubmit={guardar} noValidate>
        {error && <ErrorCaja mensaje={error} />}
        <div className="rc-form-grid">
          <Campo etiqueta="SKU" ayuda={ayuda('sku')}>
            <input id="inv-prod-sku" autoFocus value={b.sku} maxLength={40} onChange={(e) => set('sku', e.target.value)} {...aria('sku')} />
          </Campo>
          <Campo etiqueta="Presentación (opcional)" ayuda={ayuda('presentacion')}>
            <input id="inv-prod-presentacion" value={b.presentacion} placeholder="Caja 12 × 1 L" onChange={(e) => set('presentacion', e.target.value)} />
          </Campo>
        </div>
        <Campo etiqueta="Descripción" ayuda={ayuda('descripcion')}>
          <input id="inv-prod-descripcion" value={b.descripcion} onChange={(e) => set('descripcion', e.target.value)} {...aria('descripcion')} />
        </Campo>
        <fieldset className="inv-medidas">
          <legend><Ruler size={15} aria-hidden /> Medidas por caja (cm)</legend>
          <div className="inv-medidas-grid">
            <Campo etiqueta="Largo" ayuda={ayuda('largo_cm')}>
              <input id="inv-prod-largo_cm" type="number" inputMode="decimal" min={0} step="0.1" value={b.largo_cm} onChange={(e) => set('largo_cm', e.target.value)} {...aria('largo_cm')} />
            </Campo>
            <Campo etiqueta="Ancho" ayuda={ayuda('ancho_cm')}>
              <input id="inv-prod-ancho_cm" type="number" inputMode="decimal" min={0} step="0.1" value={b.ancho_cm} onChange={(e) => set('ancho_cm', e.target.value)} {...aria('ancho_cm')} />
            </Campo>
            <Campo etiqueta="Alto" ayuda={ayuda('alto_cm')}>
              <input id="inv-prod-alto_cm" type="number" inputMode="decimal" min={0} step="0.1" value={b.alto_cm} onChange={(e) => set('alto_cm', e.target.value)} {...aria('alto_cm')} />
            </Campo>
          </div>
          <p className="inv-medidas-vol">
            Volumen por caja: <strong>{vol == null ? '—' : `${fmtM3(vol)} (${fmtNum(Math.round(vol * 1000))} L)`}</strong>
          </p>
        </fieldset>
        <div className="rc-form-grid">
          <Campo etiqueta={<><Scale size={14} aria-hidden /> Peso por caja (kg)</>} ayuda={ayuda('peso_kg')}>
            <input id="inv-prod-peso_kg" type="number" inputMode="decimal" min={0} step="0.01" value={b.peso_kg} onChange={(e) => set('peso_kg', e.target.value)} {...aria('peso_kg')} />
          </Campo>
          <Campo etiqueta="Máximo de apilado (cajas por columna)" ayuda={ayuda('max_apilado', b.apilable ? undefined : 'No apilable: 1 caja por columna.')}>
            <input id="inv-prod-max_apilado" type="number" inputMode="numeric" min={1} max={50} step={1} disabled={!b.apilable} value={b.apilable ? b.max_apilado : '1'} onChange={(e) => set('max_apilado', e.target.value)} {...aria('max_apilado')} />
          </Campo>
        </div>
        <label className="inv-check">
          <input type="checkbox" checked={b.apilable} onChange={(e) => set('apilable', e.target.checked)} />
          <Layers size={16} aria-hidden />
          Se puede apilar (otras cajas encima)
        </label>
        <div className="inv-color-campo">
          <label className="inv-check">
            <input type="checkbox" checked={b.color == null} onChange={(e) => set('color', e.target.checked ? null : producto?.color ?? '#c41230')} />
            Color automático en 3D
          </label>
          {b.color != null && (
            <label className="inv-color-input">
              <span>Color de la caja en 3D</span>
              <input type="color" value={b.color} onChange={(e) => set('color', e.target.value)} />
              <span className="rc-mono">{b.color.toUpperCase()}</span>
            </label>
          )}
        </div>
      </form>
    </Modal>
  )
}

// ---------------------------------------------------------------------------------------------
// 5) Recepciones
// ---------------------------------------------------------------------------------------------

function PanelRecepciones({ d, onHecho, onVerRegistro }: { d: DatosInventario; onHecho: (inv: DatosInventario) => void; onVerRegistro: () => void }) {
  const [procesando, setProcesando] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [exito, setExito] = useState<string | null>(null)
  const lista = [...d.recepciones_pendientes].sort((a, b) => (a.hora_entrega ?? '').localeCompare(b.hora_entrega ?? ''))

  async function recibir(id: string, folio: string, destino: string, cajas: number) {
    setProcesando(id)
    setError(null)
    setExito(null)
    try {
      onHecho(await apiInventario.recibirTraspaso(id))
      setExito(`Recibido ${folio} en ${destino}: ${fmtCajas(Number(cajas))} sumadas a la existencia y asentadas en el registro.`)
    } catch (e) {
      setError(`${folio}: ${mensajeDe(e)}`)
    } finally {
      setProcesando(null)
    }
  }

  return (
    <div className="rc-pila">
      <div className="rc-aviso">
        <Info size={18} aria-hidden style={{ flex: 'none', marginTop: 1 }} />
        <div>
          Cuando el chofer confirma la entrega, el traspaso queda <strong>entregado</strong>, pero la mercancía aún no suma al
          inventario del destino. Aquí la sucursal confirma la recepción y se registra un movimiento «Recepción».
        </div>
      </div>
      {exito && (
        <Exito onCerrar={() => setExito(null)}>
          {exito}{' '}
          <button type="button" className="inv-enlace" onClick={onVerRegistro}>Ver en el registro</button>
        </Exito>
      )}
      {error && <ErrorCaja mensaje={error} />}
      {lista.length === 0 ? (
        <Vacio icono={<PackageCheck size={28} aria-hidden />} titulo="Sin recepciones pendientes" texto="Todos los traspasos entregados ya se recibieron en su destino." />
      ) : (
        <ul className="inv-recepciones">
          {lista.map((r) => (
            <li key={r.traspaso_id} className="inv-recepcion">
              <div className="inv-recepcion-info">
                <span className="rc-folio">{r.folio}</span>
                <span className="inv-recepcion-destino"><Warehouse size={15} aria-hidden /> {r.destino}</span>
                <span className="rc-muted inv-recepcion-meta">
                  <Chip tono="oscuro" icono={<CheckCircle2 aria-hidden />}>Entregado</Chip>
                  <time dateTime={r.hora_entrega}>{fmtFechaHora(r.hora_entrega)}</time> · {fmtCajas(Number(r.cajas))}
                </span>
              </div>
              <Boton
                icono={<PackageCheck size={17} aria-hidden />}
                cargando={procesando === r.traspaso_id}
                disabled={procesando != null && procesando !== r.traspaso_id}
                onClick={() => void recibir(r.traspaso_id, r.folio, r.destino, r.cajas)}
              >
                Recibir en {r.destino}
              </Boton>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
