// Mapa esquemático de sucursales y traspasos (demo). Muestra los semáforos y zonas escolares
// que suman minutos a la llegada estimada del folio seleccionado.
import { useMemo } from 'react'
import { Check, School } from 'lucide-react'
import type { Escuela, Estimacion, Semaforo, Sucursal, Traspaso } from '../../lib/api'
import MapaEsquematico, { type CapaEscuela, type CapaSemaforo, type LineaMapa, type MarcadorMapa } from '../MapaEsquematico'

export interface MapaSucursalesProps {
  sucursales: Sucursal[]
  traspasos: Traspaso[]
  seleccionId: string | null
  onSeleccionarTraspaso: (id: string) => void
  onAbrirSucursal: (s: Sucursal) => void
  /** estimación del folio seleccionado (semáforos y escuelas en su trayecto) */
  estimacion?: Estimacion | null
  /** capa vial completa (de api.capaVial) para ubicar semáforos y escuelas */
  semaforos?: Semaforo[]
  escuelas?: Escuela[]
  alto?: number | string
}

export default function MapaSucursales({
  sucursales, traspasos, seleccionId, onSeleccionarTraspaso, onAbrirSucursal, estimacion, semaforos = [], escuelas = [],
  alto = 400,
}: MapaSucursalesProps) {
  const sel = traspasos.find((t) => t.id === seleccionId) ?? null

  const marcadores = useMemo<MarcadorMapa[]>(
    () =>
      sucursales.map((s) => ({
        id: s.id,
        lat: Number(s.lat),
        lng: Number(s.lng),
        etiqueta: s.nombre,
        tipo: s.tipo,
        destacado: sel ? s.id === sel.origen_id || s.id === sel.destino_id : false,
      })),
    [sucursales, sel],
  )

  const lineas = useMemo<LineaMapa[]>(() => {
    const porId = new Map(sucursales.map((s) => [s.id, s]))
    return traspasos
      .filter((t) => t.estado !== 'entregado' || t.id === seleccionId)
      .map((t) => {
        const o = porId.get(t.origen_id)
        const d = porId.get(t.destino_id)
        if (!o || !d) return null
        const linea: LineaMapa = {
          id: t.id,
          puntos: [
            [Number(o.lat), Number(o.lng)],
            [Number(d.lat), Number(d.lng)],
          ],
          // Entregado no usa la línea continua de «En tránsito»: punteada y con rótulo de estado.
          estilo: t.estado === 'en_transito' ? 'activa' : 'programada',
          seleccionada: t.id === seleccionId,
          etiqueta: t.estado === 'entregado' ? `${t.folio} · ✓ Entregado` : t.folio,
          flecha: true,
        }
        return linea
      })
      .filter((l): l is LineaMapa => l !== null)
      // la seleccionada al final para que se dibuje encima
      .sort((a, b) => Number(a.seleccionada) - Number(b.seleccionada))
  }, [sucursales, traspasos, seleccionId])

  // Solo los semáforos y escuelas que la estimación del folio seleccionado cruza.
  const capaSemaforos = useMemo<CapaSemaforo[]>(() => {
    const ids = new Set((estimacion?.semaforos ?? []).map((s) => s.id))
    return semaforos
      .filter((s) => ids.has(s.id))
      .map((s) => ({ id: s.id, lat: Number(s.lat), lng: Number(s.lng), cruce: s.cruce, activo: s.activo, destacado: true }))
  }, [semaforos, estimacion])

  const capaEscuelas = useMemo<CapaEscuela[]>(() => {
    const enRuta = new Map((estimacion?.escuelas ?? []).map((e) => [e.id, e]))
    return escuelas
      .filter((e) => enRuta.has(e.id))
      .map((e) => ({
        id: e.id,
        lat: Number(e.lat),
        lng: Number(e.lng),
        nombre: enRuta.get(e.id)?.en_horario ? `${e.nombre} (en horario)` : e.nombre,
        radio_m: Number(e.radio_m),
        activo: e.activo,
        destacado: enRuta.get(e.id)?.en_horario === true,
      }))
  }, [escuelas, estimacion])

  const hayEntregadoSel = sel?.estado === 'entregado'

  const leyenda = (
    <div className="trp-leyenda" role="group" aria-label="Leyenda del mapa">
      <span>
        <i className="trp-ley-linea trp-ley-linea--sel" aria-hidden /> Folio seleccionado
      </span>
      <span>
        <i className="trp-ley-linea trp-ley-linea--activa" aria-hidden /> En tránsito
      </span>
      <span>
        <i className="trp-ley-linea trp-ley-linea--prog" aria-hidden /> Programado
      </span>
      {hayEntregadoSel && (
        <span>
          <Check size={13} aria-hidden className="trp-ley-check" /> Entregado
        </span>
      )}
      {capaSemaforos.length > 0 && (
        <span>
          <i className="trp-ley-semaforo" aria-hidden /> Semáforo en el trayecto
        </span>
      )}
      {capaEscuelas.length > 0 && (
        <span>
          <School size={13} aria-hidden className="trp-ley-escuela" /> Zona escolar
        </span>
      )}
    </div>
  )

  return (
    <MapaEsquematico
      marcadores={marcadores}
      lineas={lineas}
      semaforos={capaSemaforos}
      escuelas={capaEscuelas}
      seleccion={seleccionId}
      onSeleccionar={(id, tipo) => {
        if (tipo === 'linea') onSeleccionarTraspaso(id)
        else if (tipo === 'marcador') {
          const s = sucursales.find((x) => x.id === id)
          if (s) onAbrirSucursal(s)
        }
      }}
      alto={alto}
      leyenda={leyenda}
      ariaLabel="Mapa esquemático de sucursales y traspasos, con los semáforos y zonas escolares del folio seleccionado (demo, coordenadas de ejemplo)"
    />
  )
}
