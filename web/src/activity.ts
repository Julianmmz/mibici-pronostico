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

export interface Activity {
  generatedAt: string
  from: string | null
  to: string | null
  observedDays: number
  days: Record<DayType, number>
  bucketMinutes: number
  fleet: number
  departuresPerDay: number
  stations: Record<string, { departures: number; arrivals: number }>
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
