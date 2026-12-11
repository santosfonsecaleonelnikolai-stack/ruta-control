/**
 * Logo Entrevías (monograma "EV" + palabra).
 * Recreación vectorial aproximada. Reemplazable por el archivo oficial en public/marca/
 */
import { useId } from 'react'

export type VarianteLogo = 'color' | 'negativo'

interface Props {
  /** 'color' = rojo sobre claro · 'negativo' = blanco sobre rojo u oscuro */
  variante?: VarianteLogo
  /** Muestra la palabra "Entrevías" debajo del monograma */
  conTexto?: boolean
  /** Alto en px */
  tamano?: number
  /** Texto accesible; cadena vacía = decorativo */
  title?: string
  className?: string
}

export const ROJO_ENTREVIAS = '#C41230'

/** Trazos del monograma EV (se comparten con el favicon). */
export function MonogramaEV({ color }: { color: string }) {
  return (
    <g transform="translate(18 0) skewX(-12)" fill="none" stroke={color} strokeLinejoin="round" strokeLinecap="butt">
      {/* E: banda exterior (media pista) cuyo trazo superior sigue y baja como brazo izquierdo de la V */}
      <path d="M58 66 H30 Q13 66 13 49 V31 Q13 14 30 14 H70 L85 64" strokeWidth="9" />
      {/* E: carril interior paralelo */}
      <path d="M58 54.5 H32 Q24.5 54.5 24.5 47 V33 Q24.5 25.5 32 25.5 H58" strokeWidth="5" />
      {/* E: barra media con corte diagonal */}
      <path d="M36 36.5 H60 L57 43.5 H36 Z" fill={color} stroke="none" />
      {/* V: brazo derecho, dos diagonales paralelas */}
      <path d="M85 64 L104 12" strokeWidth="9" />
      <path d="M100 52 L115 12" strokeWidth="5" />
    </g>
  )
}

export default function LogoEntrevias({
  variante = 'color',
  conTexto = true,
  tamano = 48,
  title = 'Entrevías',
  className,
}: Props) {
  const id = useId()
  const color = variante === 'negativo' ? '#FFFFFF' : ROJO_ENTREVIAS
  const vbAlto = conTexto ? 112 : 78
  const ancho = Math.round((tamano * 136) / vbAlto)
  const decorativo = !title
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 136 ${vbAlto}`}
      width={ancho}
      height={tamano}
      className={className}
      role={decorativo ? undefined : 'img'}
      aria-hidden={decorativo ? true : undefined}
      aria-labelledby={decorativo ? undefined : id}
      focusable="false"
      style={{ flex: 'none', display: 'block' }}
    >
      {!decorativo && <title id={id}>{title}</title>}
      <MonogramaEV color={color} />
      {conTexto && (
        <text
          x="68"
          y="104"
          textAnchor="middle"
          fill={color}
          fontFamily="'Poppins','Montserrat','Century Gothic','Avenir Next','Segoe UI',system-ui,Arial,sans-serif"
          fontWeight={800}
          fontSize="25"
          letterSpacing="-0.6"
        >
          Entrevías
        </text>
      )}
    </svg>
  )
}
