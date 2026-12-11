// CONTRATO del motor de acomodo de carga (TypeScript puro, sin dependencias). Lo implementa un agente; los tipos NO cambian.
// Unidades: centímetros y kilogramos.
// Ejes del contenedor (caja de carga): x = largo, desde la pared frontal (junto a la cabina) hacia las puertas;
// y = alto, desde el piso; z = ancho, desde la pared izquierda (lado del conductor) hacia la derecha.
export interface Contenedor { largo_cm: number; ancho_cm: number; alto_cm: number; capacidad_kg: number }

export interface ItemEmpaque {
  sku: string
  descripcion?: string
  largo_cm: number
  ancho_cm: number
  alto_cm: number
  /** peso POR CAJA */
  peso_kg: number
  cantidad: number
  apilable: boolean
  /** máximo de cajas en una columna */
  max_apilado: number
  color?: string | null
}

export interface CajaColocada {
  key: string
  sku: string
  /** esquina mínima (cm) */
  x: number
  y: number
  z: number
  /** dimensiones tal como quedó colocada: l sobre x, a sobre z, h sobre y */
  l: number
  a: number
  h: number
  peso_kg: number
  color: string
  /** girada 90° sobre el piso */
  rotada: boolean
}

export interface ResultadoEmpaque {
  colocadas: CajaColocada[]
  no_colocadas: { sku: string; cantidad: number }[]
  peso_kg: number
  volumen_m3: number
  pct_peso: number
  pct_volumen: number
  excede_peso: boolean
  /** centro de gravedad de la carga colocada (cm) */
  centro_gravedad: { x: number; y: number; z: number } | null
  /** kg por tramo a lo largo del contenedor (10 tramos, del frente a las puertas) */
  distribucion: number[]
}

export interface PruebaCaja {
  cabe: boolean
  motivo: 'peso' | 'espacio' | null
  /** dónde quedaría la caja de prueba (si cabe) */
  caja: CajaColocada | null
  /** cuántas cajas más de ese mismo producto caben (por espacio y por peso) */
  adicionales_max: number
}

/** Acomoda todas las cajas (determinista). */
export function empacar(c: Contenedor, items: ItemEmpaque[]): ResultadoEmpaque {
  const peso = items.reduce((s, i) => s + i.peso_kg * i.cantidad, 0)
  return {
    colocadas: [], no_colocadas: items.map((i) => ({ sku: i.sku, cantidad: i.cantidad })),
    peso_kg: peso, volumen_m3: 0, pct_peso: c.capacidad_kg ? (peso / c.capacidad_kg) * 100 : 0, pct_volumen: 0,
    excede_peso: peso > c.capacidad_kg, centro_gravedad: null, distribucion: Array(10).fill(0),
  }
}

/** ¿Cabe una caja más de `extra` además de `items`? (extra.cantidad se ignora: se prueba 1). */
export function probarCajaExtra(c: Contenedor, items: ItemEmpaque[], extra: ItemEmpaque): PruebaCaja {
  void c; void items; void extra
  return { cabe: false, motivo: 'espacio', caja: null, adicionales_max: 0 }
}
