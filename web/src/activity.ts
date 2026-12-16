/**
 * Vista de actividad: lógica pura sobre `data/derived/activity.json` (lo genera `mibici.activity`) y el
 * estado en vivo. El feed no tiene viajes ni ubicación de las bicis: todo es una estimación a partir de
 * cuántas bicis hay en cada estación.
 */
import type { DayType, StationStatus } from './data'

export interface ActivityDay {
  /** Préstamos en cada franja, llevados a 30 minutos observados. */
  departures: (number | null)[]
  /** Bicis fuera de las estaciones, en promedio. */
  inUse: (number | null)[]
}

export interface StationActivity {
  departures: number
  arrivals: number
  /** Bicis por hora que gana (+) o pierde (−), por tipo de día y hora (0–23, hora argentina). */
  net?: Partial<Record<DayType, (number | null)[]>>
}

export interface Activity {
  generatedAt: string
  from: string | null
  to: string | null
  observedDays: number
  days: Record<DayType, number>
  bucketMinutes: number
  fleet: number
  departuresPerDay: number
  stations: Record<string, StationActivity>
  typical: Partial<Record<DayType, ActivityDay>>
}

/**
 * Bicis fuera de las estaciones ahora: la flota menos las estacionadas (habilitadas o no). Incluye las
 * que están en el taller o en el camión. Null si no hay flota o el estado en vivo está incompleto.
 */
export function bikesOut(fleet: number, live: Iterable<StationStatus>): number | null {
  let docked = 0
  for (const s of live) docked += s.bikes + s.bikesDisabled
  if (!fleet || !docked) return null
  return Math.max(0, fleet - docked)
}

export interface Ranked {
  id: number
  perDay: number
}

/** Las estaciones que más prestan (o reciben) por día, de mayor a menor; a igualdad, por id. */
export function topStations(activity: Activity, key: 'departures' | 'arrivals', n: number): Ranked[] {
  return Object.entries(activity.stations)
    .map(([id, s]) => ({ id: Number(id), perDay: s[key] }))
    .filter((r) => r.perDay > 0)
    .sort((a, b) => b.perDay - a.perDay || a.id - b.id)
    .slice(0, n)
}

/** La franja con más bicis en la calle de un día típico, o null si no hay datos. */
export function peakBucket(values: (number | null)[]): number | null {
  let best: number | null = null
  values.forEach((v, i) => {
    if (v !== null && (best === null || v > values[best]!)) best = i
  })
  return best
}

/** A esta hora, ¿la estación se vacía o se llena? Por bicis netas por hora. */
export type Flow = 'empties-fast' | 'empties' | 'even' | 'fills' | 'fills-fast'

export const FLOWS: Flow[] = ['empties-fast', 'empties', 'even', 'fills', 'fills-fast']

export function flowOf(net: number | null | undefined): Flow | null {
  if (net === null || net === undefined) return null
  if (net <= -3) return 'empties-fast'
  if (net <= -1) return 'empties'
  if (net < 1) return 'even'
  return net < 3 ? 'fills' : 'fills-fast'
}

export interface StationFlow {
  /** Préstamos + devoluciones por día. */
  moves: number
  /** Bicis netas por hora a esta hora y tipo de día, si hay datos. */
  net: number | null
  flow: Flow | null
  /** Escala del círculo en el mapa (0,6 a 1,5) según cuánto se mueve, comparado con la más movida. */
  size: number
}

export function stationFlows(activity: Activity, kind: DayType, hour: number): Map<number, StationFlow> {
  const entries = Object.entries(activity.stations)
  const busiest = Math.max(1, ...entries.map(([, s]) => s.departures + s.arrivals))
  return new Map(
    entries.map(([id, s]) => {
      const moves = s.departures + s.arrivals
      const net = s.net?.[kind]?.[hour] ?? null
      // Raíz: el área del círculo (no el radio) crece con los movimientos.
      const size = 0.6 + 0.9 * Math.sqrt(moves / busiest)
      return [Number(id), { moves, net, flow: flowOf(net), size: Math.round(size * 100) / 100 }]
    }),
  )
}
