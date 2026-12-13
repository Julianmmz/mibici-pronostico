import type { FeatureCollection } from 'geojson'
import { rideMinutes, walkMinutes, type Point } from './trip'
import { distanceMeters } from './logic'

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

export function routeUrl(profile: Profile, from: Point, to: Point): string {
  const coords = `${from.lon},${from.lat};${to.lon},${to.lat}`
  return `${ENDPOINT}/routed-${profile}/route/v1/driving/${coords}?overview=full&geometries=geojson`
}

interface OsrmResponse {
  code?: string
  routes?: { distance: number; duration: number; geometry?: { coordinates?: [number, number][] } }[]
}

export function parseRoute(json: unknown, profile: Profile): Leg | null {
  const r = json as OsrmResponse
  const route = r?.code === 'Ok' ? r.routes?.[0] : undefined
  const coordinates = route?.geometry?.coordinates
  if (!route || !coordinates?.length) return null
  return { profile, coordinates, meters: route.distance, minutes: route.duration / 60, routed: true }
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

const cache = new Map<string, Promise<Leg>>()

/** Un tramo por calles; se cachea porque el plan se recalcula con cada actualización del estado. */
export function fetchLeg(profile: Profile, from: Point, to: Point): Promise<Leg> {
  const url = routeUrl(profile, from, to)
  let leg = cache.get(url)
  if (!leg) {
    leg = fetch(url)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => parseRoute(json, profile) ?? straightLeg(profile, from, to))
      .catch(() => straightLeg(profile, from, to))
    cache.set(url, leg)
  }
  return leg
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
