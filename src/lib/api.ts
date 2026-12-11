// Contrato tipado de las RPC definidas en supabase/migrations. Todas devuelven jsonb.
import { backend } from './backend'

export type Rol = 'operador' | 'chofer'
export type EstadoTraspaso = 'programado' | 'en_transito' | 'entregado'
export type Puntualidad = 'a_tiempo' | 'demorada' | 'vencida' | 'en_plazo' | 'sin_compromiso'
export type EstadoUnidad = 'disponible' | 'en_ruta' | 'programada' | 'mantenimiento'
export type EstadoRuta = 'en_ruta' | 'programada' | 'completada'
export type TipoUnidad = 'camion' | 'camioneta'
/** [lat, lng] */
export type Punto = [number, number]

export interface ChoferSesion { id: string; nombre: string; unidad?: string | null }
export interface EstadoSesion {
  usuario: string | null
  iniciada: boolean
  espacio_id?: string
  rol?: Rol
  nombre?: string
  chofer?: { id: string; nombre: string } | null
  choferes?: ChoferSesion[]
}

export interface Sucursal {
  id: string; espacio_id: string; nombre: string; tipo: 'cedis' | 'sucursal'; direccion: string | null
  lat: number; lng: number; nodo_x: number; nodo_y: number
}
export interface Chofer { id: string; nombre: string; telefono: string | null; licencia?: string | null }
export interface UnidadResumen {
  id: string; codigo: string; tipo: TipoUnidad; descripcion: string | null; capacidad_kg: number
  estado: EstadoUnidad; chofer_id: string | null
}
export interface Parada { nombre: string; lat: number; lng: number; sucursal_id: string | null; completada: boolean }
export interface Ruta {
  id: string; espacio_id: string; nombre: string; unidad_id: string | null; estado: EstadoRuta
  paradas: Parada[]; geometria: Punto[]; salida: string | null; eta: string | null
  paradas_total: number; paradas_completadas: number
}

export interface SemaforoEnRuta { id: string; cruce: string; ciclo_seg: number; rojo_seg: number; espera_seg: number; distancia_m: number }
export interface EscuelaEnRuta {
  id: string; nombre: string; nivel: string; metros_en_zona: number; hora_paso: string; en_horario: boolean; extra_seg: number
}
/** Desglose de llegada estimada: base por distancia + semáforos + zonas escolares en horario. */
export interface Estimacion {
  salida: string; eta: string; distancia_km: number; velocidad_base_kmh: number; factor_rodeo: number; linea_recta: boolean
  min_base: number; n_semaforos: number; min_semaforos: number; n_escuelas: number; n_escuelas_en_horario: number
  min_escuelas: number; min_total: number; semaforos: SemaforoEnRuta[]; escuelas: EscuelaEnRuta[]
}

export interface Traspaso {
  id: string; espacio_id: string; folio: string; estado: EstadoTraspaso; mercancia: string; cantidad: number
  presentacion: string; peso_kg: number | null; programado_para: string; compromiso: string | null
  salida_en: string | null; eta_estimada: string | null; creado_en: string
  origen_id: string; origen: string; destino_id: string; destino: string; destino_direccion: string | null
  unidad_id: string | null; unidad: string | null; unidad_tipo: TipoUnidad | null
  chofer_id: string | null; chofer: string | null; ruta_id: string | null
  entrega_id: string | null; hora_entrega: string | null; nota_entrega: string | null
  puntualidad: Puntualidad; desfase_min: number | null
  estimacion?: Estimacion | null
}

export interface Semaforo {
  id: string; espacio_id: string; cruce: string; lat: number; lng: number; ciclo_seg: number; rojo_seg: number; activo: boolean
}
export interface Escuela {
  id: string; espacio_id: string; nombre: string; nivel: string; lat: number; lng: number; radio_m: number
  velocidad_kmh: number; horarios: [string, string][]; dias: number[]; congestion_min: number; activo: boolean
}
export interface ParametrosEta {
  espacio_id: string; velocidad_camion_kmh: number; velocidad_camioneta_kmh: number; radio_semaforo_m: number
  perdida_arranque_seg: number; factor_rodeo: number
}

export interface TableroTraspasos { sucursales: Sucursal[]; traspasos: Traspaso[]; unidades: UnidadResumen[]; choferes: Chofer[] }

export interface UnidadFlota {
  id: string; codigo: string; tipo: TipoUnidad; descripcion: string | null; placa: string | null; capacidad_kg: number
  estado: EstadoUnidad; chofer: Chofer | null; ruta: Ruta | null; traspaso_activo: Traspaso | null; carga_kg: number
}
export interface Flota { unidades: UnidadFlota[]; sucursales: Sucursal[]; semaforos: Semaforo[]; escuelas: Escuela[] }

export interface ItemCarga {
  id: string; traspaso_id: string; folio: string; sku: string; descripcion: string; cantidad: number
  presentacion: string | null; peso_kg: number | null; pallet: string | null
}
export interface DetalleUnidad {
  unidad: {
    id: string; codigo: string; tipo: TipoUnidad; descripcion: string | null; placa: string | null
    capacidad_kg: number; estado: EstadoUnidad; chofer_id: string | null
  }
  chofer: Chofer | null
  ruta: Ruta | null
  estimacion: Estimacion | null
  traspasos: Traspaso[]
  carga: ItemCarga[]
  sucursales: Sucursal[]
  semaforos: Semaforo[]
  escuelas: Escuela[]
}

export interface RutaVial extends Ruta {
  unidad: string | null; unidad_tipo: TipoUnidad | null; estimacion: Estimacion | null; estimaciones_guardadas: number
}
export interface CapaVial {
  semaforos: Semaforo[]; escuelas: Escuela[]; parametros: ParametrosEta | null; sucursales: Sucursal[]; rutas: RutaVial[]
}

export interface MisEntregas { chofer: Chofer; entregas: Traspaso[] }

export interface Kpis {
  programados: number; entregados: number; pendientes: number
  pct_completado: number | null; pct_puntual: number | null
  demoradas: number; vencidas: number; con_compromiso: number
}
export interface Reporte { kpis: Kpis; filas: Traspaso[]; generado_en: string }
export interface FiltrosReporte {
  desde: string; hasta: string // YYYY-MM-DD en hora de Ciudad de México
  destino?: string | null; unidad?: string | null; chofer?: string | null; estado?: EstadoTraspaso | null
}

export interface ResultadoEntrega {
  entrega: { id: string; traspaso_id: string; chofer_id: string; hora_entrega: string; nota: string | null }
  ya_existia: boolean; folio: string; estado: EstadoTraspaso
}

export interface Vitrina {
  red?: {
    sucursales: { nombre: string; tipo: 'cedis' | 'sucursal'; lat: number; lng: number }[]
    traspasos: { folio: string; origen: string; destino: string; cantidad: number; unidad: string; estado: EstadoTraspaso }[]
    unidades: number; semaforos: number; escuelas: number
  }
}

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const b = await backend()
  return b.rpc<T>(fn, args)
}

export const api = {
  // Sesión
  estadoSesion: () => call<EstadoSesion>('estado_sesion'),
  iniciarDemo: () => call<EstadoSesion>('iniciar_demo'),
  reiniciarDemo: () => call<EstadoSesion>('reiniciar_demo'),
  cambiarRol: (rol: Rol, choferId?: string | null) => call<EstadoSesion>('cambiar_rol', { p_rol: rol, p_chofer: choferId ?? null }),

  // Lecturas
  vitrina: () => call<Vitrina>('vitrina'),
  tableroTraspasos: () => call<TableroTraspasos>('tablero_traspasos'),
  flota: () => call<Flota>('flota'),
  detalleUnidad: (codigo: string) => call<DetalleUnidad>('detalle_unidad', { p_codigo: codigo }),
  capaVial: () => call<CapaVial>('capa_vial'),
  misEntregas: () => call<MisEntregas>('mis_entregas'),
  reporte: (f: FiltrosReporte) =>
    call<Reporte>('reporte', {
      p_desde: f.desde, p_hasta: f.hasta, p_destino: f.destino || null, p_unidad: f.unidad || null,
      p_chofer: f.chofer || null, p_estado: f.estado || null,
    }),

  // Operador
  crearSucursal: (s: { nombre: string; lat: number; lng: number; direccion?: string | null; nodo_x?: number; nodo_y?: number; tipo?: 'cedis' | 'sucursal' }) =>
    call<Sucursal>('crear_sucursal', {
      p_nombre: s.nombre, p_lat: s.lat, p_lng: s.lng, p_direccion: s.direccion ?? null,
      p_nodo_x: s.nodo_x ?? 0, p_nodo_y: s.nodo_y ?? 0, p_tipo: s.tipo ?? 'sucursal',
    }),
  actualizarSucursal: (s: { id: string; nombre: string; lat: number; lng: number; direccion?: string | null }) =>
    call<Sucursal>('actualizar_sucursal', { p_id: s.id, p_nombre: s.nombre, p_lat: s.lat, p_lng: s.lng, p_direccion: s.direccion ?? null }),
  moverNodo: (id: string, x: number, y: number) =>
    call<{ id: string; nodo_x: number; nodo_y: number }>('mover_nodo', { p_id: id, p_x: x, p_y: y }),
  crearTraspaso: (t: {
    origen: string; destino: string; mercancia: string; cantidad: number; unidad?: string | null; chofer?: string | null
    peso_kg?: number | null; programado_para?: string | null; compromiso?: string | null
  }) =>
    call<Traspaso>('crear_traspaso', {
      p_origen: t.origen, p_destino: t.destino, p_mercancia: t.mercancia, p_cantidad: t.cantidad,
      p_unidad: t.unidad ?? null, p_chofer: t.chofer ?? null, p_peso_kg: t.peso_kg ?? null,
      p_programado_para: t.programado_para ?? null, p_compromiso: t.compromiso ?? null,
    }),
  despacharTraspaso: (id: string) => call<Traspaso>('despachar_traspaso', { p_traspaso: id }),

  // Chofer
  confirmarEntrega: (id: string, nota?: string | null) =>
    call<ResultadoEntrega>('confirmar_entrega', { p_traspaso: id, p_nota: nota ?? null }),

  // Capa vial (semáforos, escuelas) y estimaciones
  guardarSemaforo: (s: { id?: string | null; cruce: string; lat: number; lng: number; ciclo_seg: number; rojo_seg: number; activo?: boolean }) =>
    call<CapaVial>('guardar_semaforo', {
      p_id: s.id ?? null, p_cruce: s.cruce, p_lat: s.lat, p_lng: s.lng, p_ciclo_seg: s.ciclo_seg, p_rojo_seg: s.rojo_seg,
      p_activo: s.activo ?? true,
    }),
  eliminarSemaforo: (id: string) => call<CapaVial>('eliminar_semaforo', { p_id: id }),
  guardarEscuela: (e: {
    id?: string | null; nombre: string; lat: number; lng: number; nivel?: string; radio_m?: number; velocidad_kmh?: number
    horarios?: [string, string][]; congestion_min?: number; activo?: boolean
  }) =>
    call<CapaVial>('guardar_escuela', {
      p_id: e.id ?? null, p_nombre: e.nombre, p_lat: e.lat, p_lng: e.lng, p_nivel: e.nivel ?? 'primaria',
      p_radio_m: e.radio_m ?? 150, p_velocidad_kmh: e.velocidad_kmh ?? 20,
      p_horarios: e.horarios ?? [['07:30', '08:30'], ['13:00', '14:00']], p_congestion_min: e.congestion_min ?? 2,
      p_activo: e.activo ?? true,
    }),
  eliminarEscuela: (id: string) => call<CapaVial>('eliminar_escuela', { p_id: id }),
  guardarParametrosEta: (p: Omit<ParametrosEta, 'espacio_id'>) =>
    call<CapaVial>('guardar_parametros_eta', {
      p_velocidad_camion_kmh: p.velocidad_camion_kmh, p_velocidad_camioneta_kmh: p.velocidad_camioneta_kmh,
      p_radio_semaforo_m: p.radio_semaforo_m, p_perdida_arranque_seg: p.perdida_arranque_seg, p_factor_rodeo: p.factor_rodeo,
    }),
  recalcularEtas: () => call<CapaVial>('recalcular_etas'),
  simularEstimacion: (rutaId: string, salidaIso: string) =>
    call<Estimacion>('simular_estimacion', { p_ruta: rutaId, p_salida: salidaIso }),
}

// =====================================================================
// Flota 3D, plan de carga e inventario (migración 20261210010000_flota3d_inventario.sql)
// Unidades: dimensiones del vehículo en METROS; productos/cajas en CENTÍMETROS y KG por caja.
// =====================================================================

/** Modelo de vehículo del catálogo (modelado en 3D de forma paramétrica). Catálogo global, igual para todos. */
export interface ModeloVehiculo {
  id: string // p. ej. 'van-compacta', 'van-carga', 'camioneta-35', 'rigido-2t', 'rabon', 'torton'
  nombre: string
  tipo: TipoUnidad
  descripcion: string
  capacidad_kg: number // carga útil máxima
  largo_m: number // caja de carga INTERIOR
  ancho_m: number
  alto_m: number
  volumen_m3: number
  carroceria: 'van' | 'cabina' // van = cuerpo integrado; cabina = cabina separada + caja seca
  ejes: number // 2 o 3
  color: string // color de carrocería (hex)
}

/** Producto del inventario. Dimensiones y peso son POR CAJA. */
export interface Producto {
  id: string; espacio_id: string; sku: string; descripcion: string; presentacion: string | null
  largo_cm: number; ancho_cm: number; alto_cm: number; peso_kg: number
  apilable: boolean
  max_apilado: number // máximo de cajas en una columna
  color: string | null // color de la caja en 3D
}
export interface Existencia { sucursal_id: string; producto_id: string; existencia: number; minimo: number }
export type TipoMovimiento = 'entrada' | 'salida' | 'ajuste' | 'carga' | 'descarga' | 'recepcion'
/** Registro (bitácora) de inventario. cantidad con signo: + entra a la sucursal, − sale. */
export interface MovimientoInventario {
  id: string; creado_en: string; tipo: TipoMovimiento; cantidad: number; existencia_resultante: number
  sucursal_id: string; sucursal: string; producto_id: string; sku: string; descripcion: string
  unidad: string | null; folio: string | null; nota: string | null
}
export interface RecepcionPendiente {
  traspaso_id: string; folio: string; destino_id: string; destino: string; hora_entrega: string; cajas: number
}
export interface Inventario {
  productos: Producto[]
  sucursales: Sucursal[]
  existencias: Existencia[]
  movimientos: MovimientoInventario[] // los 300 más recientes, del más nuevo al más viejo
  recepciones_pendientes: RecepcionPendiente[] // traspasos entregados sin recepción de inventario
}

/** Línea de carga a bordo de una unidad (n cajas de un producto). */
export interface LineaCarga {
  id: string; producto_id: string | null; sku: string; descripcion: string; presentacion: string | null
  cantidad: number // cajas
  peso_kg: number // total de la línea
  largo_cm: number | null; ancho_cm: number | null; alto_cm: number | null; peso_caja_kg: number | null
  apilable: boolean; max_apilado: number | null; color: string | null
  pallet: string | null; traspaso_id: string | null; folio: string | null
}
export interface PlanCarga {
  unidad: {
    id: string; codigo: string; tipo: TipoUnidad; descripcion: string | null; placa: string | null
    estado: EstadoUnidad; capacidad_kg: number; modelo_id: string | null; chofer: string | null
  }
  modelo: ModeloVehiculo | null
  lineas: LineaCarga[]
  totales: {
    cajas: number; peso_kg: number; volumen_m3: number
    capacidad_kg: number; volumen_max_m3: number
    pct_peso: number; pct_volumen: number // 0–100+
  }
  /** sucursal de la que se carga: origen del traspaso activo o el CEDIS */
  origen: Sucursal | null
  /** productos con existencia en el origen (lo que se puede subir) */
  disponibles: (Producto & { existencia: number })[]
  /** traspaso activo (programado o en tránsito) al que se asocia la carga nueva; null = carga sin traspaso */
  traspaso: { id: string; folio: string; estado: EstadoTraspaso; destino: string } | null
}
/** Resumen por unidad para el patio 3D de la flota. */
export interface UnidadPatio {
  id: string; codigo: string; tipo: TipoUnidad; estado: EstadoUnidad; modelo_id: string | null
  capacidad_kg: number; carga_kg: number; cajas: number; chofer: string | null
}

export const apiCarga = {
  modelosVehiculo: () => call<ModeloVehiculo[]>('modelos_vehiculo'),
  patioFlota: () => call<UnidadPatio[]>('patio_flota'),
  planCarga: (codigo: string) => call<PlanCarga>('plan_carga', { p_codigo: codigo }),
  /** Cambia el modelo de la unidad (actualiza capacidad). Falla si la carga actual excede la nueva capacidad o volumen. */
  asignarModelo: (unidadId: string, modeloId: string) => call<PlanCarga>('asignar_modelo', { p_unidad: unidadId, p_modelo: modeloId }),
  /** Sube n cajas desde el origen: valida peso, volumen y existencia; descuenta inventario y registra movimiento 'carga'. */
  agregarCarga: (unidadId: string, productoId: string, cantidad: number) =>
    call<PlanCarga>('agregar_carga', { p_unidad: unidadId, p_producto: productoId, p_cantidad: cantidad }),
  /** Baja n cajas de una línea (todas si cantidad es null): regresa al inventario del origen con movimiento 'descarga'. */
  quitarCarga: (lineaId: string, cantidad?: number | null) => call<PlanCarga>('quitar_carga', { p_carga: lineaId, p_cantidad: cantidad ?? null }),
}

export const apiInventario = {
  inventario: () => call<Inventario>('inventario'),
  guardarProducto: (p: {
    id?: string | null; sku: string; descripcion: string; presentacion?: string | null
    largo_cm: number; ancho_cm: number; alto_cm: number; peso_kg: number; apilable?: boolean; max_apilado?: number; color?: string | null
  }) =>
    call<Inventario>('guardar_producto', {
      p_id: p.id ?? null, p_sku: p.sku, p_descripcion: p.descripcion, p_presentacion: p.presentacion ?? null,
      p_largo_cm: p.largo_cm, p_ancho_cm: p.ancho_cm, p_alto_cm: p.alto_cm, p_peso_kg: p.peso_kg,
      p_apilable: p.apilable ?? true, p_max_apilado: p.max_apilado ?? 5, p_color: p.color ?? null,
    }),
  /** entrada (+cantidad), salida (−cantidad, sin quedar en negativo) o ajuste (fija la existencia a cantidad y registra la diferencia). */
  registrarMovimiento: (m: { sucursal: string; producto: string; tipo: 'entrada' | 'salida' | 'ajuste'; cantidad: number; nota?: string | null }) =>
    call<Inventario>('registrar_movimiento', {
      p_sucursal: m.sucursal, p_producto: m.producto, p_tipo: m.tipo, p_cantidad: m.cantidad, p_nota: m.nota ?? null,
    }),
  fijarMinimo: (sucursal: string, producto: string, minimo: number) =>
    call<Inventario>('fijar_minimo', { p_sucursal: sucursal, p_producto: producto, p_minimo: minimo }),
  /** Recepción de inventario en destino de un traspaso ENTREGADO (separada de la confirmación del chofer). Idempotente. */
  recibirTraspaso: (traspasoId: string) => call<Inventario>('recibir_traspaso', { p_traspaso: traspasoId }),
}
