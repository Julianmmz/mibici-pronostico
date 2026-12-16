import type { FeatureCollection } from 'geojson'
import { BIKE_METERS_PER_MINUTE, rideMinutes, walkMinutes, type Point } from './trip'
import { distanceMeters } from './logic'
import { chooseRoute, laneMeters, nearestLanePoint, type LaneIndex } from './bikelanes'

/**
 * Recorridos por calles para el planificador: a pie hasta la estación, en bici entre estaciones y a pie hasta
 * el destino. Usa los servidores OSRM públicos de FOSSGIS (routing.openstreetmap.de), que tienen perfiles de
 * bici y de peatón. Si fallan, el tramo se dibuja en línea recta con el tiempo estimado.
 */

export type Profile = 'foot' | 'bike'

export interface Leg {
  profile: Profile
  coordinates: [number, number][]
  meters: number
  minutes: number
  /** true si viene del servidor de recorridos; false si es la línea recta de respaldo. */
  routed: boolean
}

const ENDPOINT = 'https://routing.openstreetmap.de'

/**
 * Consulta OSRM por los puntos dados (salida, paradas intermedias, llegada). Con `alternatives` pide
 * hasta 3 recorridos distintos; con paradas, `continue_straight` evita que dé la vuelta en ellas.
 */
export function routeUrl(profile: Profile, points: Point[], alternatives = false): string {
  const coords = points.map((p) => `${round(p.lon)},${round(p.lat)}`).join(';')
  const extra = `${alternatives ? '&alternatives=3' : ''}${points.length > 2 ? '&continue_straight=true' : ''}`
  return `${ENDPOINT}/routed-${profile}/route/v1/driving/${coords}?overview=full&geometries=geojson${extra}`
}

const round = (x: number) => Math.round(x * 1e6) / 1e6

interface OsrmResponse {
  code?: string
  routes?: { distance: number; duration: number; geometry?: { coordinates?: [number, number][] } }[]
}

/**
 * Minutos de un tramo por calles. A pie, los de OSRM. En bici, la distancia a 15 km/h: OSRM suma mucho por
 * semáforos y giros (~13 km/h en Rosario) y Google Maps calcula ~17 km/h; en 10 viajes de prueba 15 km/h
 * quedó en el medio (141 min contra 151 de OSRM y 131 de Google). Recalibrar si aparecen viajes reales.
 */
export function legMinutes(profile: Profile, meters: number, osrmSeconds: number): number {
  return profile === 'bike' ? meters / BIKE_METERS_PER_MINUTE : osrmSeconds / 60
}

/** Todos los recorridos de la respuesta (el primero es el más rápido según OSRM). */
export function parseRoutes(json: unknown, profile: Profile): Leg[] {
  const r = json as OsrmResponse
  if (r?.code !== 'Ok') return []
  return (r.routes ?? [])
    .filter((route) => route.geometry?.coordinates?.length)
    .map((route) => ({
      profile,
      coordinates: route.geometry!.coordinates!,
      meters: route.distance,
      minutes: legMinutes(profile, route.distance, route.duration),
      routed: true,
    }))
}

export function parseRoute(json: unknown, profile: Profile): Leg | null {
  return parseRoutes(json, profile)[0] ?? null
}

export function straightLeg(profile: Profile, from: Point, to: Point): Leg {
  const meters = distanceMeters(from, to)
  return {
    profile,
    coordinates: [
      [from.lon, from.lat],
      [to.lon, to.lat],
    ],
    meters,
    minutes: profile === 'foot' ? walkMinutes(meters) : rideMinutes(meters),
    routed: false,
  }
}

const cache = new Map<string, Promise<Leg[]>>()

/** Recorridos por calles ([] si falla); se cachean porque el plan se recalcula con cada actualización. */
function fetchRoutes(profile: Profile, points: Point[], alternatives = false): Promise<Leg[]> {
  const url = routeUrl(profile, points, alternatives)
  let routes = cache.get(url)
  if (!routes) {
    routes = fetch(url)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => parseRoutes(json, profile))
      .catch(() => [])
    cache.set(url, routes)
  }
  return routes
}

/** Un tramo por calles; si el servidor falla, la línea recta con el tiempo estimado. */
export async function fetchLeg(profile: Profile, from: Point, to: Point): Promise<Leg> {
  return (await fetchRoutes(profile, [from, to]))[0] ?? straightLeg(profile, from, to)
}

/** El tramo en bici elegido, y cuánto va por ciclovía comparado con el más rápido. */
export interface BikeChoice {
  leg: Leg
  laneMeters: number
  /** Minutos y metros de ciclovía del más rápido, para explicar la elección. */
  fastestMinutes: number
  fastestLaneMeters: number
}

/**
 * Puntos de ciclovía para forzar recorridos alternativos que pasen por ellas: el más cercano a la mitad
 * del viaje, y los más cercanos a 1/3 y 2/3. Solo si quedan cerca de la línea recta.
 */
export function laneWaypoints(from: Point, to: Point, index: LaneIndex): Point[][] {
  const along = (t: number): [number, number] => [
    from.lon + (to.lon - from.lon) * t,
    from.lat + (to.lat - from.lat) * t,
  ]
  const radius = Math.min(600, 0.3 * distanceMeters(from, to))
  const snap = (t: number) => {
    const q = nearestLanePoint(along(t), index, radius)
    return q && { lon: q[0], lat: q[1] }
  }
  const options: Point[][] = []
  const mid = snap(0.5)
  if (mid) options.push([mid])
  const [a, b] = [snap(1 / 3), snap(2 / 3)]
  if (a && b) options.push([a, b])
  return options
}

/**
 * Recorrido en bici entre estaciones. Sin ciclovías cargadas, el más rápido. Con ciclovías, compara las
 * alternativas de OSRM y los recorridos forzados por `laneWaypoints`, y elige con `chooseRoute`.
 */
export async function fetchBike(from: Point, to: Point, index: LaneIndex | null): Promise<BikeChoice> {
  const forced = index ? laneWaypoints(from, to, index) : []
  const results = await Promise.all([
    fetchRoutes('bike', [from, to], Boolean(index)),
    ...forced.map((via) => fetchRoutes('bike', [from, ...via, to]).then((r) => r.slice(0, 1))),
  ])
  const legs = results.flat()
  if (!legs.length) {
    const leg = straightLeg('bike', from, to)
    return { leg, laneMeters: 0, fastestMinutes: leg.minutes, fastestLaneMeters: 0 }
  }
  const lanes = legs.map((leg) => (index ? laneMeters(leg.coordinates, index) : 0))
  const { chosen, fastest } = chooseRoute(
    legs.map((leg, i) => ({ minutes: leg.minutes, laneMeters: lanes[i] })),
  )
  return {
    leg: legs[chosen],
    laneMeters: lanes[chosen],
    fastestMinutes: legs[fastest].minutes,
    fastestLaneMeters: lanes[fastest],
  }
}

export function routeGeoJSON(legs: Leg[]): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: legs.map((leg) => ({
      type: 'Feature',
      properties: { profile: leg.profile },
      geometry: { type: 'LineString', coordinates: leg.coordinates },
    })),
  }
}
