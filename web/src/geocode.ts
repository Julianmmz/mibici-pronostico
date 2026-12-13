/**
 * Búsqueda de direcciones y lugares en Rosario con Nominatim (OpenStreetMap).
 *
 * Política de uso del servidor público: como mucho una búsqueda por segundo y nada de autocompletar
 * mientras se escribe, así que se busca solo al enviar el formulario. Se limita a la zona de Rosario.
 */

export interface Place {
  /** Lo que se muestra en grande: el nombre del lugar o "calle número". */
  label: string
  /** Contexto para distinguir resultados parecidos: dirección y barrio. */
  detail: string
  lat: number
  lon: number
}

/** Rectángulo de búsqueda (oeste, norte, este, sur): Rosario y alrededores cercanos. */
export const ROSARIO_VIEWBOX = '-60.80,-32.86,-60.58,-33.05'
const ENDPOINT = 'https://nominatim.openstreetmap.org/search'

export function searchUrl(query: string, limit = 5): string {
  const params = new URLSearchParams({
    q: query.trim(),
    format: 'jsonv2',
    addressdetails: '1',
    limit: String(limit),
    countrycodes: 'ar',
    viewbox: ROSARIO_VIEWBOX,
    bounded: '1',
    'accept-language': 'es',
  })
  return `${ENDPOINT}?${params}`
}

interface NominatimResult {
  lat: string
  lon: string
  name?: string
  display_name?: string
  address?: Record<string, string | undefined>
}

export function parsePlaces(json: unknown): Place[] {
  if (!Array.isArray(json)) return []
  const places: Place[] = []
  const seen = new Set<string>()
  for (const r of json as NominatimResult[]) {
    const lat = Number(r.lat)
    const lon = Number(r.lon)
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue
    const a = r.address ?? {}
    const street = [a.road ?? a.pedestrian ?? a.footway, a.house_number].filter(Boolean).join(' ')
    const area = a.suburb ?? a.neighbourhood ?? a.city_district ?? a.city ?? a.town
    const name = r.name?.trim()
    // Si el nombre es solo la calle, se prefiere "calle número".
    const label = name && name !== a.road ? name : street || name || r.display_name?.split(',')[0] || ''
    const detail = [label === street ? '' : street, area].filter(Boolean).join(' · ')
    const key = `${label}|${detail}`
    if (!label || seen.has(key)) continue
    seen.add(key)
    places.push({ label, detail, lat, lon })
  }
  return places
}

export async function searchPlaces(query: string): Promise<Place[]> {
  const res = await fetch(searchUrl(query), { headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return parsePlaces(await res.json())
}
