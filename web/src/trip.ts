import type { DayProfile, Holidays, Profiles, Station, StationStatus } from './data'
import { bucketOf, dayTypeOf, distanceMeters, looksBroken } from './logic'

/**
 * Planificador de viaje: de dónde salís y adónde vas → en qué estación conviene retirar y en cuál dejar.
 *
 * Para cada estación cercana estima cuántas bicis (o anclajes libres) va a haber cuando llegues: el estado
 * actual más cómo suele cambiar esa estación entre ahora y esa hora (la "tendencia típica"). Lo combina con
 * qué tan seguido suele estar vacía (o llena) a esa hora para dar una chance alta/media/baja, y ordena por
 * minutos caminando más una penalización según la chance.
 */

export interface Point {
  lat: number
  lon: number
}

export type Chance = 'alta' | 'media' | 'baja'

export interface TripOption {
  station: Station
  /** Metros caminando: del origen a la estación (retiro) o de la estación al destino (entrega). */
  walkMeters: number
  walkMinutes: number
  /** Cuándo llegarías a la estación. */
  arrival: Date
  /** Bicis (retiro) o anclajes libres (entrega) ahora. */
  current: number
  /** Estimación para cuando llegues. */
  expected: number
  /** Qué tan seguido suele estar vacía (retiro) o llena (entrega) a esa hora; null si no hay datos. */
  share: number | null
  chance: Chance
  score: number
}

export interface TripPlan {
  pickup: TripOption[]
  dropoff: TripOption[]
  /** Minutos en bici entre la estación de retiro recomendada y la de entrega recomendada. */
  rideMinutes: number | null
  /** Minutos caminando directo del origen al destino, para comparar. */
  directWalkMinutes: number
}

export interface TripInput {
  origin: Point
  destination: Point
  stations: Station[]
  statuses: Map<number, StationStatus>
  profiles: Profiles | null
  holidays: Holidays
  now: Date
}

/** Las calles no son una línea recta: se estira la distancia en línea recta. */
export const DETOUR = 1.3
export const WALK_METERS_PER_MINUTE = 80 // ~4,8 km/h
export const BIKE_METERS_PER_MINUTE = 250 // ~15 km/h
/** Hasta dónde buscar estaciones caminando. Si no hay ninguna tan cerca, se usan las más cercanas igual. */
export const MAX_WALK_METERS = 900
export const OPTIONS = 3

const PENALTY: Record<Chance, number> = { alta: 0, media: 4, baja: 15 }

export function walkMinutes(meters: number): number {
  return (meters * DETOUR) / WALK_METERS_PER_MINUTE
}

export function rideMinutes(meters: number): number {
  return (meters * DETOUR) / BIKE_METERS_PER_MINUTE
}

/**
 * Cuántas unidades va a haber a la hora de llegada: lo de ahora más lo que suele cambiar entre las dos franjas.
 * Sin perfil (o con franjas sin datos) se queda con lo de ahora.
 */
export function expectedAt(
  current: number,
  typical: (number | null)[] | undefined,
  nowBucket: number,
  arrivalBucket: number,
  max: number,
): number {
  const from = typical?.[nowBucket]
  const to = typical?.[arrivalBucket]
  if (from == null || to == null) return current
  return Math.min(max, Math.max(0, current + to - from))
}

export function chanceOf(expected: number, share: number | null): Chance {
  const s = share ?? 0
  if (expected < 1 || s >= 0.5) return 'baja'
  if (expected < 3 || s >= 0.2) return 'media'
  return 'alta'
}

type Need = 'bikes' | 'docks'

function profileAt(
  profiles: Profiles | null,
  id: number,
  date: Date,
  holidays: Holidays,
): DayProfile | undefined {
  return profiles?.stations[String(id)]?.[dayTypeOf(date, holidays)]
}

function option(
  station: Station,
  status: StationStatus,
  need: Need,
  walk: number,
  arrival: Date,
  input: TripInput,
): TripOption {
  const { profiles, holidays, now } = input
  const minutes = profiles?.bucketMinutes ?? 30
  const current = need === 'bikes' ? status.bikes : status.docks
  const nowProfile = profileAt(profiles, station.id, now, holidays)
  const arrivalProfile = profileAt(profiles, station.id, arrival, holidays)
  const nowBucket = bucketOf(now, minutes)
  const arrivalBucket = bucketOf(arrival, minutes)
  // Si la llegada cae en otro tipo de día (pasada la medianoche), la tendencia no es comparable.
  const typical = nowProfile === arrivalProfile ? nowProfile?.[need] : undefined
  const expected = expectedAt(current, typical, nowBucket, arrivalBucket, status.bikes + status.docks)
  const share = (need === 'bikes' ? arrivalProfile?.empty : arrivalProfile?.full)?.[arrivalBucket] ?? null
  const chance = chanceOf(expected, share)
  const walkMin = walkMinutes(walk)
  return {
    station,
    walkMeters: walk,
    walkMinutes: walkMin,
    arrival,
    current,
    expected,
    share,
    chance,
    score: walkMin + PENALTY[chance],
  }
}

/** Estaciones que funcionan para lo que se necesita, ordenadas por distancia a `point`. */
function candidates(point: Point, need: Need, input: TripInput) {
  const all = input.stations
    .map((station) => ({ station, status: input.statuses.get(station.id) }))
    .filter((c): c is { station: Station; status: StationStatus } =>
      Boolean(
        c.status && (need === 'bikes' ? c.status.renting : c.status.returning) && !looksBroken(c.status),
      ),
    )
    .map((c) => ({ ...c, meters: distanceMeters(point, c.station) }))
    .sort((a, b) => a.meters - b.meters)
  const near = all.filter((c) => c.meters <= MAX_WALK_METERS)
  return near.length >= OPTIONS ? near : all.slice(0, OPTIONS)
}

const byScore = (a: TripOption, b: TripOption) => a.score - b.score || a.walkMeters - b.walkMeters

export function planTrip(input: TripInput): TripPlan {
  const { origin, destination, now } = input
  const pickup = candidates(origin, 'bikes', input)
    .map(({ station, status, meters }) =>
      option(station, status, 'bikes', meters, addMinutes(now, walkMinutes(meters)), input),
    )
    .sort(byScore)
    .slice(0, OPTIONS)

  // La hora de llegada a cada estación de entrega sale de retirar en la estación recomendada.
  const start = pickup[0]
  const dropoff = candidates(destination, 'docks', input)
    .map(({ station, status, meters }) => {
      const ride = start ? rideMinutes(distanceMeters(start.station, station)) : 0
      const arrival = addMinutes(start?.arrival ?? now, ride)
      return option(station, status, 'docks', meters, arrival, input)
    })
    .sort(byScore)
    .slice(0, OPTIONS)

  const end = dropoff[0]
  return {
    pickup,
    dropoff,
    rideMinutes: start && end ? rideMinutes(distanceMeters(start.station, end.station)) : null,
    directWalkMinutes: walkMinutes(distanceMeters(origin, destination)),
  }
}

/** Minutos totales puerta a puerta con la opción recomendada. */
export function totalMinutes(plan: TripPlan): number | null {
  const [p] = plan.pickup
  const [d] = plan.dropoff
  if (!p || !d || plan.rideMinutes === null) return null
  return p.walkMinutes + plan.rideMinutes + d.walkMinutes
}

function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000)
}

/** "14:35" en hora argentina. */
export function formatClock(date: Date): string {
  const local = new Date(date.getTime() - 3 * 60 * 60_000)
  return `${local.getUTCHours()}:${String(local.getUTCMinutes()).padStart(2, '0')}`
}

/** "lat,lon" con 5 decimales (~1 m) para la URL, y su lectura. */
export function formatPoint(p: Point): string {
  return `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`
}

export function parsePoint(text: string | null): Point | null {
  if (!text) return null
  const [lat, lon] = text.split(',').map(Number)
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  return { lat, lon }
}
