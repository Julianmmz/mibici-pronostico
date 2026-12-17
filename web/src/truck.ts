import { argentinaDate, argentinaTime } from './logic'

/**
 * Reposiciones con camión (data/derived/camion.json, lo genera mibici.camion): cuándo y dónde suele
 * pasar. Son probables: se detectan por saltos de 6 bicis o más entre dos fotos.
 */

export interface TruckPattern {
  kind: 'habil' | 'finde'
  direction: 'pone' | 'saca'
  from: string
  to: string
  days: number
  ofDays: number
  bikes: number
  level: 'regular' | 'a veces'
}

export interface TruckStation {
  placed: number
  removed: number
  visits: number
  patterns: TruckPattern[]
  /** Últimos 2 días: [momento UTC, bicis (+ puso, − sacó)]. */
  recent: [string, number][]
}

export interface TruckReport {
  generatedAt: string
  days: { habil: string[]; finde: string[] }
  visitsPerDay: number | null
  bikesPerDay: number | null
  byHour: number[]
  stations: Record<string, TruckStation>
}

const KIND_LABEL = { habil: 'los días hábiles', finde: 'los fines de semana' } as const

/** Horas en que más trabaja (al menos la mitad del pico), juntando las seguidas: "7", "19 a 21". */
export function busyHours(byHour: number[]): string[] {
  const peak = Math.max(...byHour, 0)
  if (!peak) return []
  const ranges: [number, number][] = []
  byHour.forEach((n, h) => {
    if (n < peak / 2) return
    const last = ranges[ranges.length - 1]
    if (last && last[1] === h - 1) last[1] = h
    else ranges.push([h, h])
  })
  return ranges.map(([a, b]) => (a === b ? `${a}` : `${a} a ${b + 1}`))
}

/** "deja ~7 bicis entre 19:00 y 20:45 los días hábiles (3 de 3 días)". */
export function patternText(p: TruckPattern): string {
  const verb = p.direction === 'pone' ? 'deja' : 'se lleva'
  return `${verb} ~${p.bikes} bicis entre ${p.from} y ${p.to} ${KIND_LABEL[p.kind]} (${p.days} de ${p.ofDays} días)`
}

function clock(d: Date): string {
  const { minutes } = argentinaTime(d)
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`
}

const argDay = argentinaDate

/** La última pasada reciente: "hoy a las 19:05 dejó 7", "ayer a las 7:10 se llevó 6"; null si no hubo. */
export function lastVisitText(recent: [string, number][], now: Date): string | null {
  const last = recent[recent.length - 1]
  if (!last) return null
  const at = new Date(last[0])
  const today = argDay(now)
  const yesterday = argDay(new Date(now.getTime() - 86_400_000))
  const day = argDay(at) === today ? 'hoy' : argDay(at) === yesterday ? 'ayer' : null
  if (!day) return null
  const what = last[1] > 0 ? `dejó ${last[1]}` : `se llevó ${-last[1]}`
  return `${day} a las ${clock(at)} ${what}`
}

export interface TruckItem {
  id: number
  pattern: TruckPattern
}

/** Horarios con algo de repetición, los regulares y de más días primero. */
export function truckPatterns(report: TruckReport): TruckItem[] {
  return Object.entries(report.stations)
    .flatMap(([id, s]) => s.patterns.map((pattern) => ({ id: Number(id), pattern })))
    .sort(
      (a, b) =>
        Number(b.pattern.level === 'regular') - Number(a.pattern.level === 'regular') ||
        b.pattern.days - a.pattern.days ||
        a.pattern.from.localeCompare(b.pattern.from, 'es', { numeric: true }),
    )
}
