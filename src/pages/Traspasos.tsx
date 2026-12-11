// Pantalla «Traspasos»: red de sucursales (React Flow), mapa esquemático, detalle y lista de folios.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowLeftRight, CheckCircle2, ClipboardList, FileText, Info, MapPin, Network, Plus, X } from 'lucide-react'
import { api, type CapaVial, type Sucursal, type TableroTraspasos, type Traspaso } from '../lib/api'
import { fmtFechaHora, fmtMin } from '../lib/format'
import { useCarga } from '../lib/useCarga'
import { RequiereDemo, RequiereRol } from '../components/Guardas'
import { Boton, Cargando, EncabezadoPagina, ErrorCaja, EtiquetaDemo, Tarjeta, Vacio } from '../components/ui'
import RedSucursales from '../components/traspasos/RedSucursales'
import MapaSucursales from '../components/traspasos/MapaSucursales'
import DetalleTraspaso from '../components/traspasos/DetalleTraspaso'
import ListaFolios from '../components/traspasos/ListaFolios'
import ModalNuevoTraspaso from '../components/traspasos/ModalNuevoTraspaso'
import ModalSucursal from '../components/traspasos/ModalSucursal'
import { fmtCuando, plural } from '../components/traspasos/utilTraspasos'
import './Traspasos.css'

export default function Traspasos() {
  return (
    <RequiereDemo>
      <RequiereRol rol="operador">
        <PantallaTraspasos />
      </RequiereRol>
    </RequiereDemo>
  )
}

const FOLIO_INICIAL = 'TR-024'

function elegirSeleccion(traspasos: Traspaso[], folio: string | null): Traspaso | null {
  if (!traspasos.length) return null
  return (
    traspasos.find((t) => t.folio === (folio ?? FOLIO_INICIAL)) ??
    traspasos.find((t) => t.folio === FOLIO_INICIAL) ??
    traspasos.find((t) => t.estado === 'en_transito') ??
    traspasos[0]
  )
}

function PantallaTraspasos() {
  const { data, setData, error, cargando, recargar } = useCarga<TableroTraspasos>(() => api.tableroTraspasos(), [])
  // Capa vial (semáforos y escuelas) para dibujar en el mapa lo que suma minutos a la llegada estimada.
  const { data: capa } = useCarga<CapaVial>(() => api.capaVial(), [])
  const [params, setParams] = useSearchParams()
  const folioParam = params.get('folio')

  const [nuevo, setNuevo] = useState<{ abierto: boolean; origen: string | null; destino: string | null }>({
    abierto: false, origen: null, destino: null,
  })
  const [ficha, setFicha] = useState<{ abierto: boolean; sucursal: Sucursal | null }>({ abierto: false, sucursal: null })
  const [avisoLienzo, setAvisoLienzo] = useState<string | null>(null)
  const [avisoFolio, setAvisoFolio] = useState<string | null>(null)
  const [errorAccion, setErrorAccion] = useState<string | null>(null)
  const [creado, setCreado] = useState<Traspaso | null>(null)
  const [anuncio, setAnuncio] = useState('')
  const temporizador = useRef<number | undefined>(undefined)

  const traspasos = useMemo(() => data?.traspasos ?? [], [data])
  const sucursales = useMemo(() => data?.sucursales ?? [], [data])
  const seleccionado = elegirSeleccion(traspasos, folioParam)
  // Si el servidor aún no guardó la estimación del folio recién creado, usa la que devolvió el alta.
  const detalle =
    seleccionado && !seleccionado.estimacion && creado?.id === seleccionado.id
      ? { ...seleccionado, estimacion: creado.estimacion }
      : seleccionado

  const traspasosRef = useRef(traspasos)
  useEffect(() => {
    traspasosRef.current = traspasos
  }, [traspasos])

  const seleccionarFolio = useCallback(
    (folio: string) => {
      setParams(
        (p) => {
          const n = new URLSearchParams(p)
          n.set('folio', folio)
          return n
        },
        { replace: true },
      )
      // El aviso de alta solo acompaña al folio recién creado.
      setCreado((c) => (c && c.folio !== folio ? null : c))
      setAnuncio(`Folio ${folio} seleccionado`)
    },
    [setParams],
  )

  const seleccionar = useCallback(
    (id: string) => {
      const t = traspasosRef.current.find((x) => x.id === id)
      if (t) {
        setAvisoFolio(null)
        seleccionarFolio(t.folio)
      }
    },
    [seleccionarFolio],
  )

  // ?folio= desconocido (enlace viejo u otro espacio demo): avisa y corrige la URL al folio que sí se muestra.
  const folioMostrado = seleccionado?.folio ?? null
  useEffect(() => {
    if (!data || !folioParam || !folioMostrado || folioParam === folioMostrado) return
    if (data.traspasos.some((t) => t.folio === folioParam)) return
    setAvisoFolio(`No se encontró el folio ${folioParam}; se muestra ${folioMostrado}.`)
    seleccionarFolio(folioMostrado)
  }, [data, folioParam, folioMostrado, seleccionarFolio])

  const abrirFicha = useCallback((s: Sucursal) => setFicha({ abierto: true, sucursal: s }), [])
  const abrirNuevo = useCallback(
    (origen: string | null = null, destino: string | null = null) => setNuevo({ abierto: true, origen, destino }),
    [],
  )

  const mostrarAviso = useCallback((texto: string) => {
    window.clearTimeout(temporizador.current)
    setAvisoLienzo(texto)
    setAnuncio(texto)
    temporizador.current = window.setTimeout(() => setAvisoLienzo(null), 4500)
  }, [])
  useEffect(() => () => window.clearTimeout(temporizador.current), [])

  const moverNodo = useCallback(
    async (id: string, x: number, y: number) => {
      // Optimista: el lienzo conserva la posición mientras el servidor guarda.
      setData((d) => (d ? { ...d, sucursales: d.sucursales.map((s) => (s.id === id ? { ...s, nodo_x: x, nodo_y: y } : s)) } : d))
      try {
        const r = await api.moverNodo(id, x, y)
        // Sin recargar todo: evita que una consulta en vuelo regrese otro nodo a su posición anterior.
        setData((d) =>
          d
            ? {
                ...d,
                sucursales: d.sucursales.map((s) =>
                  s.id === r.id ? { ...s, nodo_x: Number(r.nodo_x), nodo_y: Number(r.nodo_y) } : s,
                ),
              }
            : d,
        )
        mostrarAviso('Posición guardada en el lienzo. La ubicación geográfica se edita desde la ficha.')
        setErrorAccion(null)
      } catch (e) {
        setErrorAccion(e instanceof Error ? e.message : String(e))
        void recargar()
      }
    },
    [setData, mostrarAviso, recargar],
  )

  const conectar = useCallback((origen: string, destino: string) => abrirNuevo(origen, destino), [abrirNuevo])

  async function alCrear(t: Traspaso) {
    setNuevo({ abierto: false, origen: null, destino: null })
    // Inserta el folio de inmediato para que la selección no regrese a TR-024 mientras se recarga.
    setData((d) => (d ? { ...d, traspasos: [...d.traspasos.filter((x) => x.id !== t.id), t] } : d))
    setAvisoFolio(null)
    seleccionarFolio(t.folio)
    setCreado(t)
    setAnuncio(`Traspaso ${t.folio} creado`)
    await recargar()
  }

  async function alGuardarSucursal(s: Sucursal) {
    const eraEdicion = ficha.sucursal != null
    setFicha({ abierto: false, sucursal: null })
    mostrarAviso(
      eraEdicion
        ? `Ficha de ${s.nombre} guardada. Las llegadas estimadas se recalcularon.`
        : `${s.nombre} agregada a la red.`,
    )
    await recargar()
  }

  const alActualizarDetalle = useCallback(async () => {
    setCreado(null)
    await recargar()
  }, [recargar])

  if (!data) {
    return (
      <>
        <EncabezadoPagina titulo="Traspasos de mercancía" />
        {error ? <ErrorCaja mensaje={error} onReintentar={recargar} /> : <Cargando texto="Cargando traspasos…" />}
      </>
    )
  }

  // La ETA del aviso se lee del tablero (puede haberse recalculado); si aún no llega, la del alta.
  const creadoActual = creado ? (traspasos.find((x) => x.id === creado.id) ?? creado) : null
  const estCreado = creadoActual?.estimacion ?? creado?.estimacion ?? null

  return (
    <div className="trp-pagina">
      <div className="sr-only" role="status" aria-live="polite">
        {anuncio}
      </div>
      <EncabezadoPagina
        titulo="Traspasos de mercancía"
        subtitulo="Crea y sigue traspasos entre sucursales. La llegada estimada considera semáforos y zonas escolares en horario."
        acciones={
          <>
            <Boton variante="secundario" icono={<Plus size={18} />} onClick={() => setFicha({ abierto: true, sucursal: null })}>
              Sucursal
            </Boton>
            <Boton icono={<ArrowLeftRight size={18} />} onClick={() => abrirNuevo()} disabled={sucursales.length < 2}>
              Nuevo traspaso
            </Boton>
          </>
        }
      />

      {error && <ErrorCaja mensaje={`No se pudo actualizar: ${error}`} onReintentar={recargar} />}
      {errorAccion && <ErrorCaja mensaje={errorAccion} onReintentar={() => { setErrorAccion(null); void recargar() }} />}

      {avisoFolio && (
        <div className="rc-aviso trp-aviso-folio" role="status">
          <Info size={16} aria-hidden style={{ flex: 'none', marginTop: 2 }} />
          <span>{avisoFolio}</span>
          <Boton variante="fantasma" tam="sm" aria-label="Cerrar aviso" icono={<X size={16} />} onClick={() => setAvisoFolio(null)} />
        </div>
      )}

      {creadoActual && (
        <div className="trp-creado" role="status">
          <CheckCircle2 size={20} aria-hidden />
          <div>
            <strong>
              Listo: traspaso <span className="rc-folio">{creadoActual.folio}</span> creado
            </strong>
            <span>
              {creadoActual.origen} → {creadoActual.destino}
              {estCreado && (
                <>
                  {' '}· llega aprox. <strong>{fmtCuando(estCreado.eta)}</strong> ({fmtMin(estCreado.min_total)}:{' '}
                  {plural(estCreado.n_semaforos, 'semáforo', 'semáforos')},{' '}
                  {plural(estCreado.n_escuelas_en_horario, 'zona escolar', 'zonas escolares')} en horario)
                </>
              )}
              {creadoActual.compromiso && <> · compromiso {fmtFechaHora(creadoActual.compromiso)}</>}
            </span>
          </div>
          <Boton variante="fantasma" tam="sm" aria-label="Cerrar aviso" icono={<X size={16} />} onClick={() => setCreado(null)} />
        </div>
      )}

      <div className="trp-grid">
        <div className="trp-col">
          <Tarjeta
            className="trp-area-red"
            icono={<Network size={18} aria-hidden />}
            titulo="Red de sucursales"
            subtitulo="Arrastra para ordenar; une dos sucursales para crear un traspaso."
            sinCuerpo
          >
            {sucursales.length === 0 ? (
              <Vacio
                titulo="Aún no hay sucursales"
                texto="Agrega la primera para empezar a crear traspasos."
                accion={
                  <Boton icono={<Plus size={16} />} onClick={() => setFicha({ abierto: true, sucursal: null })}>
                    Agregar sucursal
                  </Boton>
                }
              />
            ) : (
              <RedSucursales
                sucursales={sucursales}
                traspasos={traspasos}
                seleccionId={seleccionado?.id ?? null}
                onSeleccionar={seleccionar}
                onEditarSucursal={abrirFicha}
                onConectar={conectar}
                onMoverNodo={moverNodo}
                aviso={avisoLienzo}
              />
            )}
          </Tarjeta>

          <Tarjeta
            className="trp-area-mapa"
            icono={<MapPin size={18} aria-hidden />}
            titulo="Mapa de sucursales"
            subtitulo="Toca una línea para ver el folio o una sucursal para abrir su ficha."
            acciones={<EtiquetaDemo>Mapa esquemático</EtiquetaDemo>}
          >
            <MapaSucursales
              sucursales={sucursales}
              traspasos={traspasos}
              seleccionId={seleccionado?.id ?? null}
              onSeleccionarTraspaso={seleccionar}
              onAbrirSucursal={abrirFicha}
              estimacion={detalle?.estimacion ?? null}
              semaforos={capa?.semaforos}
              escuelas={capa?.escuelas}
            />
          </Tarjeta>
        </div>

        <div className="trp-col">
          <Tarjeta
            className="trp-area-detalle"
            icono={<FileText size={18} aria-hidden />}
            titulo="Detalle del traspaso"
            subtitulo={cargando ? 'Actualizando…' : 'ETA con semáforos y zonas escolares.'}
          >
            {detalle ? (
              <DetalleTraspaso key={detalle.id} traspaso={detalle} onActualizado={alActualizarDetalle} />
            ) : (
              <Vacio
                titulo="Sin traspasos"
                texto="Crea el primero o conecta dos sucursales en la red."
                accion={
                  sucursales.length >= 2 ? (
                    <Boton icono={<ArrowLeftRight size={16} />} onClick={() => abrirNuevo()}>
                      Nuevo traspaso
                    </Boton>
                  ) : undefined
                }
              />
            )}
          </Tarjeta>

          <Tarjeta
            className="trp-area-lista"
            icono={<ClipboardList size={18} aria-hidden />}
            titulo="Folios"
            subtitulo="Elige un folio."
          >
            <ListaFolios traspasos={traspasos} seleccionId={seleccionado?.id ?? null} onSeleccionar={seleccionar} />
          </Tarjeta>
        </div>
      </div>

      {nuevo.abierto && (
        <ModalNuevoTraspaso
          key={`${nuevo.origen ?? ''}>${nuevo.destino ?? ''}`}
          abierto
          onCerrar={() => setNuevo({ abierto: false, origen: null, destino: null })}
          sucursales={sucursales}
          unidades={data.unidades}
          choferes={data.choferes}
          origenInicial={nuevo.origen}
          destinoInicial={nuevo.destino}
          onCreado={alCrear}
        />
      )}
      {ficha.abierto && (
        <ModalSucursal
          key={ficha.sucursal?.id ?? 'nueva'}
          abierto
          sucursal={ficha.sucursal}
          sucursales={sucursales}
          onCerrar={() => setFicha({ abierto: false, sucursal: null })}
          onGuardada={alGuardarSucursal}
        />
      )}
    </div>
  )
}
