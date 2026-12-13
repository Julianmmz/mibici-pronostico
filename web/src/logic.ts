import type { DayProfile, DayType, Station, StationStatus } from './data'

/** Qué quiere hacer el usuario: sacar una bici o dejarla. */
export type Mode = 'retirar' | 'dejar'

export type Level = 'none' | 'low' | 'ok' | 'off'

export const LOW_THRESHOLD = 2

/** Cuántas unidades le sirven al usuario según lo que quiere hacer. */
export function available(status: StationStatus, mode: Mode): number {
  return mode === 'retirar' ? status.bikes : status.docks
}

/**
 * Estación que probablemente anda mal: tiene bicis pero no presta, o tiene lugar pero no recibe. Pasa cuando una
 * estación se cuelga (p. ej. Corrientes y 9 de Julio el 12/12/2026: dejó de prestar con 15 bicis y no cambió
 * más). Que diga que recibe no alcanza para mandar a alguien a dejar la bici ahí.
 */
export function looksBroken(status: StationStatus): boolean {
  return (!status.renting && status.bikes > 0) || (!status.returning && status.docks > 0)
}

export function level(status: StationStatus | undefined, mode: Mode): Level {
  if (!status) return 'off'
  const working = mode === 'retirar' ? status.renting : status.returning
  if (!working) return 'off'
  const n = available(status, mode)
  if (n === 0) return 'none'
  return n <= LOW_THRESHOLD ? 'low' : 'ok'
}

const ARGENTINA_OFFSET_MINUTES = -3 * 60

/** Hora local de Argentina (sin horario de verano) para cualquier zona del navegador. */
export function argentinaTime(date: Date): { weekday: number; minutes: number } {
  const local = new Date(date.getTime() + ARGENTINA_OFFSET_MINUTES * 60_000)
  return { weekday: local.getUTCDay(), minutes: local.getUTCHours() * 60 + local.getUTCMinutes() }
}

/** Fecha (AAAA-MM-DD) en hora argentina. */
export function argentinaDate(date: Date): string {
  return new Date(date.getTime() + ARGENTINA_OFFSET_MINUTES * 60_000).toISOString().slice(0, 10)
}

/** Nombre del feriado de ese día, si lo es. */
export function holidayOf(date: Date, holidays: ReadonlyMap<string, string>): string | undefined {
  return holidays.get(argentinaDate(date))
}

/** Tipo de día en hora argentina. Un feriado se comporta como un domingo. */
export function dayTypeOf(date: Date, holidays: ReadonlyMap<string, string> = new Map()): DayType {
  if (holidayOf(date, holidays)) return 'domingo'
  const { weekday } = argentinaTime(date)
  if (weekday === 6) return 'sabado'
  if (weekday === 0) return 'domingo'
  return 'habil'
}

export function bucketOf(date: Date, bucketMinutes: number): number {
  return Math.floor(argentinaTime(date).minutes / bucketMinutes)
}

export function formatBucket(index: number, bucketMinutes: number): string {
  const total = index * bucketMinutes
  const h = Math.floor(total / 60) % 24
  const m = total % 60
  return `${h}:${String(m).padStart(2, '0')}`
}

/**
 * Resume en qué franjas la estación suele quedarse sin bicis (o sin lugar), p. ej.
 * ["8:00–9:30", "18:00–19:00"]. Solo cuenta franjas donde pasa al menos `threshold` del tiempo.
 */
export function riskyWindows(
  profile: DayProfile,
  mode: Mode,
  bucketMinutes: number,
  threshold = 0.3,
): string[] {
  const shares = mode === 'retirar' ? profile.empty : profile.full
  const windows: string[] = []
  let start: number | null = null
  for (let i = 0; i <= shares.length; i++) {
    const risky = i < shares.length && (shares[i] ?? 0) >= threshold
    if (risky && start === null) start = i
    if (!risky && start !== null) {
      windows.push(`${formatBucket(start, bucketMinutes)}–${formatBucket(i, bucketMinutes)}`)
      start = null
    }
  }
  return windows
}

/** Distancia en metros entre dos puntos (fórmula del haversine). */
export function distanceMeters(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLon = (b.lon - a.lon) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h))
}

/** Las estaciones más cercanas que tienen lo que el usuario necesita ahora. */
export function nearestUseful(
  from: { lat: number; lon: number },
  stations: Station[],
  statuses: Map<number, StationStatus>,
  mode: Mode,
  limit = 3,
): { station: Station; meters: number; count: number }[] {
  return stations
    .map((station) => ({ station, status: statuses.get(station.id) }))
    .filter(({ status }) => {
      const l = level(status, mode)
      return l === 'ok' || l === 'low'
    })
    .map(({ station, status }) => ({
      station,
      meters: distanceMeters(from, station),
      count: available(status!, mode),
    }))
    .sort((a, b) => a.meters - b.meters)
    .slice(0, limit)
}

export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters / 10) * 10} m`
  return `${(meters / 1000).toFixed(1).replace('.', ',')} km`
}

export function minutesAgo(date: Date, now: Date): number {
  return Math.max(0, Math.round((now.getTime() - date.getTime()) / 60_000))
}
