// Lienzo de nodos (React Flow): sucursales como nodos y traspasos como aristas.
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  Background, BackgroundVariant, BaseEdge, Controls, EdgeLabelRenderer, Handle, MarkerType, Panel, Position, ReactFlow,
  useNodesState, type Connection, type Edge, type EdgeProps, type EdgeTypes, type Node, type NodeProps, type NodeTypes,
  type ReactFlowInstance,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { Building2, CalendarClock, Check, EllipsisVertical, Info, Truck, Warehouse } from 'lucide-react'
import type { EstadoTraspaso, Sucursal, Traspaso } from '../../lib/api'
import { etiquetaEstado } from '../../lib/format'
import { EstadoChip } from '../ui'
import { estadoEntrante, etiquetaArista, etiquetaTipoSucursal, leerToken } from './utilTraspasos'

type DatosNodo = {
  sucursal: Sucursal
  estado: EstadoTraspaso | null
  resaltado: 'origen' | 'destino' | null
  onEditar: (s: Sucursal) => void
}
type NodoSucursalT = Node<DatosNodo, 'sucursal'>

type DatosArista = {
  traspaso: Traspaso
  desfase: number
  seleccionado: boolean
  onSeleccionar: (id: string) => void
}
type AristaTraspasoT = Edge<DatosArista, 'traspaso'>

const NodoSucursal = memo(function NodoSucursal({ data }: NodeProps<NodoSucursalT>) {
  const { sucursal: s, estado, resaltado, onEditar } = data
  const Icono = s.tipo === 'cedis' ? Warehouse : Building2
  return (
    <div className={`trp-nodo ${resaltado ? 'trp-nodo--resaltado' : ''}`} data-tipo={s.tipo}>
      <Handle type="target" position={Position.Left} className="trp-handle" aria-label={`Entrada de ${s.nombre}`} />
      <div className="trp-nodo-icono" aria-hidden>
        <Icono size={22} />
      </div>
      <div className="trp-nodo-texto">
        <strong>{s.nombre}</strong>
        <span>{etiquetaTipoSucursal(s.tipo)}</span>
        {resaltado && <span className="trp-nodo-rol">{resaltado === 'origen' ? 'Origen del folio' : 'Destino del folio'}</span>}
        {estado && (
          <span className="trp-nodo-estado">
            <span className="trp-nodo-recibe">Recibe:</span>
            <EstadoChip estado={estado} />
          </span>
        )}
      </div>
      <button
        type="button"
        className="trp-nodo-menu nodrag nopan"
        aria-label={`Editar ficha de ${s.nombre}`}
        title="Editar ficha"
        onClick={(e) => {
          e.stopPropagation()
          onEditar(s)
        }}
      >
        <EllipsisVertical size={18} aria-hidden />
      </button>
      <Handle type="source" position={Position.Right} className="trp-handle" aria-label={`Salida de ${s.nombre}: arrastra para crear un traspaso`} />
    </div>
  )
})

const colorEstado = (estado: EstadoTraspaso, seleccionado: boolean) => {
  if (seleccionado) return 'var(--rc-rojo)'
  if (estado === 'en_transito') return 'var(--rc-rojo)'
  if (estado === 'programado') return 'var(--rc-gris-500)'
  return 'var(--rc-gris-400)'
}

/** Pantalla angosta o puntero táctil: el lienzo no debe atrapar el desplazamiento de la página. */
const CONSULTA_TACTIL = '(max-width: 600px), (pointer: coarse)'
function suscribirTactil(cb: () => void) {
  const mq = window.matchMedia(CONSULTA_TACTIL)
  mq.addEventListener('change', cb)
  return () => mq.removeEventListener('change', cb)
}
const leerTactil = () => window.matchMedia(CONSULTA_TACTIL).matches
function useTactil() {
  return useSyncExternalStore(suscribirTactil, leerTactil, () => false)
}

const AristaTraspaso = memo(function AristaTraspaso({ id, sourceX, sourceY, targetX, targetY, data, markerEnd }: EdgeProps<AristaTraspasoT>) {
  if (!data) return null
  const { traspaso: t, desfase, seleccionado, onSeleccionar } = data
  const k = Math.max(70, Math.abs(targetX - sourceX) * 0.5)
  const c1x = sourceX + k
  const c1y = sourceY + desfase
  const c2x = targetX - k
  const c2y = targetY + desfase
  const path = `M ${sourceX},${sourceY} C ${c1x},${c1y} ${c2x},${c2y} ${targetX},${targetY}`
  const lx = (sourceX + 3 * c1x + 3 * c2x + targetX) / 8
  const ly = (sourceY + 3 * c1y + 3 * c2y + targetY) / 8
  const color = colorEstado(t.estado, seleccionado)
  const Icono = t.estado === 'en_transito' ? Truck : t.estado === 'programado' ? CalendarClock : Check
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        interactionWidth={24}
        style={{
          stroke: color,
          strokeWidth: seleccionado ? 4 : t.estado === 'entregado' ? 1.75 : 2.5,
          strokeDasharray: t.estado === 'programado' ? '7 6' : undefined,
        }}
      />
      {t.estado === 'en_transito' && (
        <circle r={5} className="trp-punto" fill="var(--rc-rojo)" stroke="#fff" strokeWidth={2}>
          <animateMotion dur="2.6s" repeatCount="indefinite" path={path} />
        </circle>
      )}
      <EdgeLabelRenderer>
        <button
          type="button"
          className={`trp-arista-etq trp-arista-etq--${t.estado} ${seleccionado ? 'trp-arista-etq--sel' : ''} nodrag nopan`}
          style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
          aria-pressed={seleccionado}
          aria-label={`${t.folio}: ${t.origen} a ${t.destino}, ${t.cantidad} ${t.presentacion}, ${etiquetaEstado[t.estado]}`}
          title={`${etiquetaEstado[t.estado]} · ${t.origen} → ${t.destino}`}
          onClick={() => onSeleccionar(t.id)}
        >
          <Icono size={13} aria-hidden />
          {etiquetaArista(t)}
        </button>
      </EdgeLabelRenderer>
    </>
  )
})

const tiposNodo = { sucursal: NodoSucursal } as unknown as NodeTypes
const tiposArista = { traspaso: AristaTraspaso } as unknown as EdgeTypes

const etiquetasAria = {
  'controls.ariaLabel': 'Controles del lienzo',
  'controls.zoomIn.ariaLabel': 'Acercar',
  'controls.zoomOut.ariaLabel': 'Alejar',
  'controls.fitView.ariaLabel': 'Encuadrar toda la red',
  'controls.interactive.ariaLabel': 'Bloquear o desbloquear el lienzo',
  'handle.ariaLabel': 'Punto de conexión',
  'node.a11yDescription.default':
    'Usa las flechas para mover la sucursal en el lienzo. Tab lleva al botón Editar ficha. Para crear un traspaso usa el botón Nuevo traspaso.',
  'edge.a11yDescription.default': 'Traspaso entre sucursales.',
}

export interface RedSucursalesProps {
  sucursales: Sucursal[]
  traspasos: Traspaso[]
  seleccionId: string | null
  onSeleccionar: (traspasoId: string) => void
  onEditarSucursal: (s: Sucursal) => void
  onConectar: (origenId: string, destinoId: string) => void
  onMoverNodo: (id: string, x: number, y: number) => void
  /** aviso breve que se muestra sobre el lienzo (p. ej. tras mover un nodo) */
  aviso?: string | null
  alto?: number | string
}

export default function RedSucursales({
  sucursales, traspasos, seleccionId, onSeleccionar, onEditarSucursal, onConectar, onMoverNodo, aviso, alto = 470,
}: RedSucursalesProps) {
  const [verEntregados, setVerEntregados] = useState(true)
  const instancia = useRef<ReactFlowInstance<NodoSucursalT, AristaTraspasoT> | null>(null)
  const seleccionado = traspasos.find((t) => t.id === seleccionId) ?? null
  const tactil = useTactil()
  // Los marcadores SVG de React Flow necesitan el color ya resuelto: se leen de los tokens --rc-*.
  const colores = useMemo(
    () => ({
      rojo: leerToken('--rc-rojo', '#c41230'),
      programado: leerToken('--rc-gris-500', '#737373'),
      entregado: leerToken('--rc-gris-400', '#a3a3a3'),
    }),
    [],
  )

  const nodosServidor = useMemo<NodoSucursalT[]>(
    () =>
      sucursales.map((s) => {
        const estado = estadoEntrante(s.id, traspasos)
        return {
        id: s.id,
        type: 'sucursal' as const,
        position: { x: Number(s.nodo_x), y: Number(s.nodo_y) },
        ariaLabel: `${s.nombre}, ${etiquetaTipoSucursal(s.tipo)}${estado ? `. Recibe un traspaso ${etiquetaEstado[estado].toLowerCase()}` : ''}`,
        data: {
          sucursal: s,
          estado,
          resaltado: seleccionado?.origen_id === s.id ? 'origen' : seleccionado?.destino_id === s.id ? 'destino' : null,
          onEditar: onEditarSucursal,
        },
        }
      }),
    [sucursales, traspasos, seleccionado?.origen_id, seleccionado?.destino_id, onEditarSucursal],
  )
  const [nodos, setNodos, onNodesChange] = useNodesState<NodoSucursalT>(nodosServidor)
  // Fusiona con el estado del lienzo para conservar medidas, selección y el nodo que se está arrastrando.
  useEffect(() => {
    setNodos((prev) =>
      nodosServidor.map((n) => {
        const p = prev.find((x) => x.id === n.id)
        return p ? { ...p, data: n.data, ariaLabel: n.ariaLabel, position: p.dragging ? p.position : n.position } : n
      }),
    )
  }, [nodosServidor, setNodos])

  // Reencuadra cuando cambia el número de sucursales (alta de sucursal).
  const total = sucursales.length
  useEffect(() => {
    const id = window.setTimeout(() => void instancia.current?.fitView({ padding: 0.18, duration: 300 }), 60)
    return () => window.clearTimeout(id)
  }, [total])

  const aristas = useMemo<AristaTraspasoT[]>(() => {
    const visibles = traspasos.filter((t) => verEntregados || t.estado !== 'entregado' || t.id === seleccionId)
    // Separa aristas que unen el mismo par de sucursales para que no se encimen.
    const grupos = new Map<string, Traspaso[]>()
    for (const t of visibles) {
      const clave = [t.origen_id, t.destino_id].sort().join('|')
      grupos.set(clave, [...(grupos.get(clave) ?? []), t])
    }
    // Las seleccionadas y en tránsito se dibujan encima.
    const peso = (t: Traspaso) => (t.id === seleccionId ? 3 : t.estado === 'en_transito' ? 2 : t.estado === 'programado' ? 1 : 0)
    return visibles
      .map((t) => {
        const grupo = grupos.get([t.origen_id, t.destino_id].sort().join('|')) ?? [t]
        const i = grupo.indexOf(t)
        const desfase = (i - (grupo.length - 1) / 2) * 58
        const sel = t.id === seleccionId
        const color = sel || t.estado === 'en_transito' ? colores.rojo : t.estado === 'programado' ? colores.programado : colores.entregado
        return {
          id: t.id,
          type: 'traspaso' as const,
          source: t.origen_id,
          target: t.destino_id,
          zIndex: peso(t),
          markerEnd: { type: MarkerType.ArrowClosed, color, width: 18, height: 18 },
          data: { traspaso: t, desfase, seleccionado: sel, onSeleccionar },
        }
      })
      .sort((a, b) => a.zIndex - b.zIndex)
  }, [traspasos, verEntregados, seleccionId, onSeleccionar, colores])

  const alConectar = useCallback(
    (c: Connection) => {
      if (c.source && c.target && c.source !== c.target) onConectar(c.source, c.target)
    },
    [onConectar],
  )

  const hayEntregados = traspasos.some((t) => t.estado === 'entregado')

  return (
    <div className={`trp-lienzo ${tactil ? 'trp-lienzo--tactil' : ''}`} style={{ height: alto }}>
      <ReactFlow<NodoSucursalT, AristaTraspasoT>
        nodes={nodos}
        edges={aristas}
        nodeTypes={tiposNodo}
        edgeTypes={tiposArista}
        onNodesChange={onNodesChange}
        onConnect={alConectar}
        isValidConnection={(c) => c.source !== c.target}
        onEdgeClick={(_, e) => onSeleccionar(e.id)}
        onNodeDragStop={(_, nodo, arrastrados) => {
          // Guarda todos los nodos movidos (selección múltiple incluida).
          for (const n of arrastrados.length ? arrastrados : [nodo]) {
            const s = sucursales.find((x) => x.id === n.id)
            if (!s) continue
            const x = Math.round(n.position.x)
            const y = Math.round(n.position.y)
            if (Math.round(s.nodo_x) !== x || Math.round(s.nodo_y) !== y) onMoverNodo(n.id, x, y)
          }
        }}
        onInit={(rf) => {
          instancia.current = rf
        }}
        fitView
        fitViewOptions={{ padding: 0.18 }}
        minZoom={0.3}
        maxZoom={1.8}
        // En táctil o pantalla angosta el dedo desplaza la página; el zoom queda en los botones.
        panOnDrag={!tactil}
        zoomOnScroll={!tactil}
        zoomOnPinch={!tactil}
        preventScrolling={!tactil}
        edgesFocusable={false}
        deleteKeyCode={null}
        ariaLabelConfig={etiquetasAria}
        aria-label="Red de sucursales: nodos arrastrables y traspasos entre ellos"
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} color="var(--rc-gris-200)" />
        <Controls showInteractive={false} position="bottom-left" />
        {hayEntregados && (
          <Panel position="top-right" className="trp-panel-filtro">
            <label>
              <input type="checkbox" checked={verEntregados} onChange={(e) => setVerEntregados(e.target.checked)} />
              Ver entregados
            </label>
          </Panel>
        )}
        <Panel position="top-left" className="trp-panel-ayuda">
          <Info size={14} aria-hidden />
          {tactil
            ? 'Usa los botones + y − para acercar; desliza fuera de las sucursales para bajar.'
            : 'Arrastra desde el punto derecho de una sucursal hasta otra para crear un traspaso.'}
        </Panel>
        {aviso && (
          <Panel position="bottom-right" className="trp-panel-aviso">
            <span role="status">{aviso}</span>
          </Panel>
        )}
      </ReactFlow>
    </div>
  )
}
