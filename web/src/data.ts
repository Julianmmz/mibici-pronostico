/**
 * Carga de datos. La web no lee el feed oficial (no tiene CORS): lee los archivos que el
 * recolector commitea en el repo, servidos por raw.githubusercontent.com (que sí permite CORS).
 */
import type { FeatureCollection } from 'geojson'
import type { Activity } from './activity'
import type { Corridors } from './corridors'
import type { RescueReport } from './rescue'
import type { TruckReport } from './truck'
import type { WeatherHour } from './weather'

export type DayType = 'habil' | 'sabado' | 'domingo'

export interface Station {
  id: number
  name: string
  lat: number
  lon: number
  address: string
  capacity: number
}

export interface StationStatus {
  bikes: number
  docks: number
  bikesDisabled: number
  docksDisabled: number
  renting: boolean
  returning: boolean
}

export interface LiveState {
  updatedAt: Date
  stations: Map<number, StationStatus>
}

export interface DayProfile {
  bikes: (number | null)[]
  docks: (number | null)[]
  empty: (number | null)[]
  full: (number | null)[]
}

export interface Profiles {
  generatedAt: string
  bucketMinutes: number
  days: Record<DayType, number>
  from: string | null
  to: string | null
  stations: Record<string, Partial<Record<DayType, DayProfile>>>
}

const RAW_BASE = 'https://raw.githubusercontent.com/Julianmmz/mibici-pronostico/main/data/'

export const DATA_BASE: string = import.meta.env.VITE_DATA_BASE ?? (import.meta.env.DEV ? '/data/' : RAW_BASE)

async function get(path: string): Promise<Response> {
  // El parámetro evita que el navegador reutilice una copia vieja.
  const res = await fetch(`${DATA_BASE}${path}?t=${Math.floor(Date.now() / 60_000)}`)
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`)
  return res
}

/** Parser de CSV mínimo que respeta campos entre comillas (las direcciones pueden tener comas). */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false

  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (c === '"') {
        quoted = false
      } else {
        field += c
      }
    } else if (c === '"') {
      quoted = true
    } else if (c === ',') {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += c
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }

  const [header, ...body] = rows
  if (!header) return []
  return body
    .filter((r) => r.length === header.length)
    .map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])))
}

export function parseStations(csv: string): Station[] {
  return parseCsv(csv).map((r) => ({
    id: Number(r.station_id),
    name: r.name,
    lat: Number(r.lat),
    lon: Number(r.lon),
    address: r.address,
    capacity: Number(r.capacity),
  }))
}

/** `state.json` guarda por estación: [bicis, anclajes, bicis rotas, anclajes rotos, presta, recibe]. */
export function parseState(json: { updated_at: string; stations: Record<string, number[]> }): LiveState {
  const stations = new Map<number, StationStatus>()
  for (const [id, v] of Object.entries(json.stations)) {
    stations.set(Number(id), {
      bikes: v[0],
      docks: v[1],
      bikesDisabled: v[2],
      docksDisabled: v[3],
      renting: v[4] === 1,
      returning: v[5] === 1,
    })
  }
  return { updatedAt: new Date(json.updated_at), stations }
}

export async function loadStations(): Promise<Station[]> {
  return parseStations(await (await get('stations.csv')).text())
}

export async function loadLive(): Promise<LiveState> {
  return parseState(await (await get('state.json')).json())
}

/** Fecha ISO (AAAA-MM-DD, hora argentina) -> nombre del feriado. */
export type Holidays = Map<string, string>

export function parseHolidays(csv: string): Holidays {
  return new Map(parseCsv(csv).map((row) => [row.fecha, row.nombre]))
}

/** Sin la lista de feriados la web sigue andando: solo pierde ese ajuste. */
export async function loadHolidays(): Promise<Holidays> {
  try {
    return parseHolidays(await (await get('feriados.csv')).text())
  } catch {
    return new Map()
  }
}

/** Pronóstico del clima de las próximas horas (Open-Meteo), o null si no se pudo leer. */
/** Ciclovías de OpenStreetMap (ver `mibici.ciclovias`); null si el archivo no está. */
export async function loadBikeLanes(): Promise<FeatureCollection | null> {
  try {
    return (await (await get('ciclovias.geojson')).json()) as FeatureCollection
  } catch {
    return null
  }
}

export async function loadWeather(): Promise<WeatherHour[] | null> {
  try {
    const json = (await (await get('derived/clima_pronostico.json')).json()) as {
      hours: Record<string, string>[]
    }
    return parseWeather(json.hours)
  } catch {
    return null
  }
}

export function parseWeather(rows: Record<string, string>[]): WeatherHour[] {
  const num = (v: string | undefined) => (v === undefined || v === '' ? null : Number(v))
  return rows.map((r) => ({
    time: new Date(r.time),
    temperature: num(r.temperature),
    precipitation: num(r.precipitation),
    code: num(r.weather_code),
  }))
}

export async function loadProfiles(): Promise<Profiles | null> {
  try {
    return (await (await get('derived/profiles.json')).json()) as Profiles
  } catch {
    return null
  }
}

export async function loadActivity(): Promise<Activity | null> {
  try {
    return (await (await get('derived/activity.json')).json()) as Activity
  } catch {
    return null
  }
}

export async function loadTrucks(): Promise<TruckReport | null> {
  try {
    return (await (await get('derived/camion.json')).json()) as TruckReport
  } catch {
    return null
  }
}

export async function loadRescue(): Promise<RescueReport | null> {
  try {
    return (await (await get('derived/rescate.json')).json()) as RescueReport
  } catch {
    return null
  }
}

export async function loadCorridors(): Promise<Corridors | null> {
  try {
    return (await (await get('derived/corredores.json')).json()) as Corridors
  } catch {
    return null
  }
}
