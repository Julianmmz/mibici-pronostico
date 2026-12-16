import type { FeatureCollection } from 'geojson'

/** Una calle sin ciclovía por donde pasarían muchos viajes (data/derived/corredores.json). */
export interface Corridor {
  rank: number
  name: string
  /** Calles que cruzan en los extremos; "" si no tienen nombre. */
  between: [string, string]
  meters: number
  tripsPerDay: number
  kmPerDay: number
  /** Si sigue entre los primeros con otras distancias típicas de viaje. */
  robust: boolean
  /** Cuadras, cada una como lista de [lon, lat]. */
  lines: [number, number][][]
}

export interface Corridors {
  generatedAt: string
  tripsPerDay: number
  kmPerDay: number
  /** Proporción de los km que ya irían por ciclovía. */
  laneShare: number | null
  tripLengthMeters: number
  corridors: Corridor[]
}

/** "y" pasa a "e" antes de una palabra que suena con i ("Montevideo e Illia", pero "y Hierro"). */
function and(next: string): string {
  return /^(h?i)(?![aeiouáéíóú])/i.test(next) ? 'e' : 'y'
}

/** "entre Montevideo y Córdoba", "desde Montevideo" si un extremo no tiene nombre, o "". */
export function betweenText([a, b]: [string, string]): string {
  if (a && b) return `entre ${a} ${and(b)} ${b}`
  if (a || b) return `desde ${a || b}`
  return ''
}

/** Cada corredor como una línea múltiple; `id` es su puesto y `weight` su uso relativo (0,4–1). */
export function corridorsGeoJSON(data: Corridors | null): FeatureCollection {
  const list = data?.corridors ?? []
  const busiest = Math.max(...list.map((c) => c.kmPerDay), 1)
  return {
    type: 'FeatureCollection',
    features: list.map((c) => ({
      type: 'Feature',
      id: c.rank,
      geometry: { type: 'MultiLineString', coordinates: c.lines },
      properties: { rank: c.rank, weight: 0.4 + 0.6 * Math.sqrt(c.kmPerDay / busiest) },
    })),
  }
}

/** Rectángulo [[oeste, sur], [este, norte]] que contiene al corredor. */
export function corridorBounds(c: Corridor): [[number, number], [number, number]] {
  const points = c.lines.flat()
  const lons = points.map((p) => p[0])
  const lats = points.map((p) => p[1])
  return [
    [Math.min(...lons), Math.min(...lats)],
    [Math.max(...lons), Math.max(...lats)],
  ]
}
