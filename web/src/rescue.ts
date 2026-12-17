import type { Activity } from './activity'
import type { DayType, Holidays, Station, StationStatus } from './data'
import { argentinaTime, dayTypeOf, looksBroken, type Mode } from './logic'

/**
 * Bici al rescate: estaciones que se están por quedar sin bicis o sin lugar, para que quien pasa ayude
 * (devolviendo en la que se vacía, retirando de la que se llena). Misma cuenta que `mibici/rescate.py`:
 * las bicis de ahora más el balance de costumbre de la próxima hora, en pasos de 5 minutos.
 */

export const STEP_MINUTES = 5
export const HORIZON_MINUTES = 60

type Net = Partial<Record<DayType, (number | null)[]>> | undefined

/** Qué le hace falta a la estación: bicis (se vacía) o lugares (se llena). */
export type Need = 'bikes' | 'docks'

export interface Rescue {
  need: Need
  /** En cuántos minutos, a este ritmo; 0 si ya está vacía (o llena) y no se recupera sola. */
  minutes: number
}

/** Bicis previstas cada STEP_MINUTES hasta el horizonte. */
export function projection(
  net: Net,
  bikes: number,
  at: Date,
  holidays: Holidays = new Map(),
  horizon = HORIZON_MINUTES,
): number[] {
  const values: number[] = []
  for (let k = 1; k <= horizon / STEP_MINUTES; k++) {
    const middle = new Date(at.getTime() + (k - 0.5) * STEP_MINUTES * 60_000)
    const hours = net?.[dayTypeOf(middle, holidays)]
    const rate = hours?.[Math.floor(argentinaTime(middle).minutes / 60)] ?? 0
    bikes += (rate * STEP_MINUTES) / 60
    values.push(bikes)
  }
  return values
}

export function riskOf(
  net: Net,
  bikes: number,
  docks: number,
  at: Date,
  holidays: Holidays = new Map(),
): Rescue | null {
  const total = bikes + docks
  const path = projection(net, bikes, at, holidays)
  const last = path[path.length - 1] ?? bikes
  if (bikes === 0 && last < 0.5) return { need: 'bikes', minutes: 0 }
  if (docks === 0 && last > total - 0.5) return { need: 'docks', minutes: 0 }
  for (let k = 0; k < path.length; k++) {
    if (path[k]! < 0.5) return { need: 'bikes', minutes: (k + 1) * STEP_MINUTES }
    if (path[k]! > total - 0.5) return { need: 'docks', minutes: (k + 1) * STEP_MINUTES }
  }
  return null
}

/**
 * Si la estación necesita ayuda y se le puede dar. Tiene que prestar y recibir: una que no presta figura
 * fuera de servicio y devolver ahí no ayuda a nadie (pasa con las que se apagan vacías, como Parque
 * Independencia o la "Estación de Prueba").
 */
export function rescueOf(
  status: StationStatus | undefined,
  net: Net,
  at: Date,
  holidays: Holidays = new Map(),
): Rescue | null {
  if (!status || !status.renting || !status.returning || looksBroken(status)) return null
  return riskOf(net, status.bikes, status.docks, at, holidays)
}

export interface RescueItem extends Rescue {
  station: Station
  /** Bicis (si se vacía) o lugares (si se llena) que le quedan ahora. */
  left: number
}

/** Las que necesitan ayuda, las más urgentes primero. */
export function rescueList(
  stations: Station[],
  statuses: Map<number, StationStatus>,
  activity: Activity,
  at: Date,
  holidays: Holidays = new Map(),
): RescueItem[] {
  const items: RescueItem[] = []
  for (const station of stations) {
    const status = statuses.get(station.id)
    const rescue = rescueOf(status, activity.stations[String(station.id)]?.net, at, holidays)
    if (rescue && status)
      items.push({ ...rescue, station, left: rescue.need === 'bikes' ? status.bikes : status.docks })
  }
  return items.sort((a, b) => a.minutes - b.minutes || a.left - b.left)
}

/** Texto corto para el aviso: "ya no tiene bicis", "se queda sin bicis en ~20 min". */
export function rescueText(r: Rescue): string {
  const what = r.need === 'bikes' ? 'bicis' : 'lugar'
  if (r.minutes === 0) return r.need === 'bikes' ? 'ya no tiene bicis' : 'ya no tiene lugar'
  return `se queda sin ${what} en ~${r.minutes} min`
}

/** Qué tan seguido aciertan los avisos (data/derived/rescate.json, lo genera mibici.rescate). */
export interface RescueReport {
  generatedAt: string
  horizonMinutes: number
  testedDays: string[]
  samples: number
  bikes: RescueScore
  docks: RescueScore
}

export interface RescueScore {
  alerts: number
  hits: number
  events: number
  precision: number | null
  recall: number | null
  baseRate: number | null
}

/**
 * En el mapa se marca solo la ayuda que sirve para lo que estás haciendo: si querés retirar, las que se
 * están llenando (retirar ahí ayuda); si querés dejar, las que se están quedando sin bicis.
 */
export const NEED_FOR_MODE: Record<Mode, Need> = { retirar: 'docks', dejar: 'bikes' }

/** Texto del aviso flotante del mapa. */
export function chipText(count: number, mode: Mode): string {
  const stations = count === 1 ? '1 estación' : `${count} estaciones`
  return mode === 'retirar'
    ? `${stations} se ${count === 1 ? 'está' : 'están'} llenando: retirá ahí y ayudás`
    : `${stations} se ${count === 1 ? 'queda' : 'quedan'} sin bicis: dejá la tuya ahí`
}

/**
 * Para el planificador: en qué estaciones ayudás retirando (las que se llenan) y en cuáles dejando la
 * bici (las que se vacían).
 */
export function tripHelp(items: RescueItem[]): { pickup: Set<number>; dropoff: Set<number> } {
  const ids = (need: Need) => new Set(items.filter((r) => r.need === need).map((r) => r.station.id))
  return { pickup: ids('docks'), dropoff: ids('bikes') }
}

/** Cuánto más se está dispuesto a caminar para ayudar. */
export const MAX_EXTRA_WALK_MINUTES = 5

interface HelpCandidate {
  station: { id: number }
  walkMinutes: number
  chance: 'alta' | 'media' | 'baja'
}

/**
 * Entre las opciones de un tramo (ordenadas, la primera es la recomendada), la primera que ayuda y queda
 * a pocos minutos más a pie, con chance alta o media. Null si la recomendada ya ayuda (lleva la etiqueta)
 * o si ninguna conviene.
 */
export function helpfulOption<T extends HelpCandidate>(
  options: T[],
  helps: Set<number>,
  maxExtra = MAX_EXTRA_WALK_MINUTES,
): { option: T; extraMinutes: number } | null {
  const [best] = options
  if (!best || helps.has(best.station.id)) return null
  for (const option of options.slice(1)) {
    const extraMinutes = Math.max(0, option.walkMinutes - best.walkMinutes)
    if (helps.has(option.station.id) && option.chance !== 'baja' && extraMinutes <= maxExtra)
      return { option, extraMinutes }
  }
  return null
}
