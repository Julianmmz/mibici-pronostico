import type { FeatureCollection, LineString } from 'geojson'

/**
 * Ciclovías (de OpenStreetMap, ver `mibici.ciclovias`) y cuánto de un recorrido va por ellas.
 *
 * Para medir, se recorre la línea del recorrido cada ~10 m y se cuenta cuánto queda a menos de
 * `TOLERANCE` metros de alguna ciclovía. Las ciclovías se guardan en una grilla para no comparar contra
 * todos los tramos de la ciudad.
 */

export type LaneKind = 'ciclovia' | 'carril' | 'senda'

export type BikeLanes = FeatureCollection<LineString, { tipo: LaneKind; osm: number; nombre?: string }>

type Coord = [number, number] // lon, lat

/** Las coordenadas de OSM y del recorrido no coinciden exacto (cada uno dibuja su eje de calle). */
export const TOLERANCE = 15
const STEP = 10
const CELL = 0.002 // grados, ~200 m

/**
 * Cuántos minutos más vale la pena pedalear por cada km extra de ciclovía. Con 2, un recorrido 3 min más
 * largo conviene si suma al menos 1,5 km de ciclovía.
 */
export const MINUTES_PER_LANE_KM = 2
/** Nunca más que esto de rodeo respecto del más rápido, por más ciclovía que tenga. */
export const MAX_EXTRA = 0.25

// Metros por grado cerca de Rosario (alcanza para distancias cortas).
const M_LAT = 110_900
const M_LON = 93_400

interface Segment {
  a: Coord
  b: Coord
}

export interface LaneIndex {
  cells: Map<string, Segment[]>
}

const key = (x: number, y: number) => `${x},${y}`

export function buildIndex(lanes: BikeLanes): LaneIndex {
  const cells = new Map<string, Segment[]>()
  for (const f of lanes.features) {
    const c = f.geometry.coordinates as Coord[]
    for (let i = 1; i < c.length; i++) {
      const seg = { a: c[i - 1], b: c[i] }
      // El tramo se anota en todas las celdas de su rectángulo (los tramos de OSM son cortos).
      const [x0, x1] = [
        Math.floor(Math.min(seg.a[0], seg.b[0]) / CELL),
        Math.floor(Math.max(seg.a[0], seg.b[0]) / CELL),
      ]
      const [y0, y1] = [
        Math.floor(Math.min(seg.a[1], seg.b[1]) / CELL),
        Math.floor(Math.max(seg.a[1], seg.b[1]) / CELL),
      ]
      for (let x = x0; x <= x1; x++)
        for (let y = y0; y <= y1; y++) {
          const k = key(x, y)
          const list = cells.get(k)
          if (list) list.push(seg)
          else cells.set(k, [seg])
        }
    }
  }
  return { cells }
}

/** Distancia en metros de un punto a un tramo (proyección plana local). */
function toSegment(p: Coord, s: Segment): number {
  const ax = (s.a[0] - p[0]) * M_LON
  const ay = (s.a[1] - p[1]) * M_LAT
  const bx = (s.b[0] - p[0]) * M_LON
  const by = (s.b[1] - p[1]) * M_LAT
  const dx = bx - ax
  const dy = by - ay
  const len = dx * dx + dy * dy
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len))
  return Math.hypot(ax + t * dx, ay + t * dy)
}

/** Distancia en metros a la ciclovía más cercana, mirando solo las celdas vecinas (Infinity si no hay). */
export function distanceToLane(p: Coord, index: LaneIndex): number {
  const cx = Math.floor(p[0] / CELL)
  const cy = Math.floor(p[1] / CELL)
  let best = Infinity
  for (let x = cx - 1; x <= cx + 1; x++)
    for (let y = cy - 1; y <= cy + 1; y++)
      for (const s of index.cells.get(key(x, y)) ?? []) best = Math.min(best, toSegment(p, s))
  return best
}

function meters(a: Coord, b: Coord): number {
  return Math.hypot((b[0] - a[0]) * M_LON, (b[1] - a[1]) * M_LAT)
}

/** Metros de la línea que van por ciclovía. */
export function laneMeters(line: Coord[], index: LaneIndex, tolerance = TOLERANCE): number {
  let total = 0
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]]
    const length = meters(a, b)
    const steps = Math.max(1, Math.round(length / STEP))
    for (let k = 0; k < steps; k++) {
      // Se mide en el medio de cada pedacito.
      const t = (k + 0.5) / steps
      const p: Coord = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
      if (distanceToLane(p, index) <= tolerance) total += length / steps
    }
  }
  return total
}

/** El punto de ciclovía más cercano a `p` dentro de `radius` metros (para forzar un recorrido por ahí). */
export function nearestLanePoint(p: Coord, index: LaneIndex, radius: number): Coord | null {
  const reach = Math.ceil(radius / M_LAT / CELL)
  const cx = Math.floor(p[0] / CELL)
  const cy = Math.floor(p[1] / CELL)
  let best: { d: number; q: Coord } | null = null
  for (let x = cx - reach; x <= cx + reach; x++)
    for (let y = cy - reach; y <= cy + reach; y++)
      for (const s of index.cells.get(key(x, y)) ?? []) {
        const d = toSegment(p, s)
        if (d <= radius && (!best || d < best.d)) {
          // Proyección del punto sobre el tramo.
          const dx = (s.b[0] - s.a[0]) * M_LON
          const dy = (s.b[1] - s.a[1]) * M_LAT
          const len = dx * dx + dy * dy
          const t =
            len === 0
              ? 0
              : Math.max(0, Math.min(1, ((p[0] - s.a[0]) * M_LON * dx + (p[1] - s.a[1]) * M_LAT * dy) / len))
          best = { d, q: [s.a[0] + (s.b[0] - s.a[0]) * t, s.a[1] + (s.b[1] - s.a[1]) * t] }
        }
      }
  return best?.q ?? null
}

export interface Candidate {
  minutes: number
  laneMeters: number
}

/**
 * Elige entre recorridos alternativos: el que minimiza minutos − MINUTES_PER_LANE_KM × km por ciclovía,
 * sin pasarse de MAX_EXTRA sobre el más rápido. Devuelve el índice elegido y el del más rápido.
 */
export function chooseRoute(candidates: Candidate[]): { chosen: number; fastest: number } {
  if (!candidates.length) return { chosen: -1, fastest: -1 }
  let fastest = 0
  candidates.forEach((c, i) => {
    if (c.minutes < candidates[fastest].minutes) fastest = i
  })
  const limit = candidates[fastest].minutes * (1 + MAX_EXTRA)
  let chosen = fastest
  const score = (c: Candidate) => c.minutes - (MINUTES_PER_LANE_KM * c.laneMeters) / 1000
  candidates.forEach((c, i) => {
    if (c.minutes <= limit && score(c) < score(candidates[chosen]) - 1e-9) chosen = i
  })
  return { chosen, fastest }
}
