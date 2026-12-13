import { describe, expect, it } from 'vitest'
import type { DayProfile, Profiles, Station, StationStatus } from './data'
import {
  chanceOf,
  expectedAt,
  formatClock,
  formatPoint,
  parsePoint,
  planTrip,
  totalMinutes,
  walkMinutes,
  type TripInput,
} from './trip'

const status = (bikes: number, docks: number, renting = true, returning = true): StationStatus => ({
  bikes,
  docks,
  bikesDisabled: 0,
  docksDisabled: 0,
  renting,
  returning,
})

// Una cuadra en Rosario ≈ 0,001° de latitud ≈ 111 m.
const station = (id: number, lat: number, lon = -60.64): Station => ({
  id,
  name: `Estación ${id}`,
  lat,
  lon,
  address: '',
  capacity: 20,
})

const flat = (value: number | null): (number | null)[] => Array(48).fill(value)

const profile = (over: Partial<DayProfile> = {}): DayProfile => ({
  bikes: flat(null),
  docks: flat(null),
  empty: flat(0),
  full: flat(0),
  ...over,
})

const profiles = (stations: Profiles['stations']): Profiles => ({
  generatedAt: '',
  bucketMinutes: 30,
  days: { habil: 5, sabado: 1, domingo: 1 },
  from: null,
  to: null,
  stations,
})

// Miércoles 9/12/2026, 10:00 en Argentina (13:00 UTC): franja 20.
const NOW = new Date('2026-12-09T13:00:00Z')

function input(over: Partial<TripInput>): TripInput {
  return {
    origin: { lat: -32.95, lon: -60.64 },
    destination: { lat: -32.93, lon: -60.64 },
    stations: [],
    statuses: new Map(),
    profiles: null,
    holidays: new Map(),
    now: NOW,
    ...over,
  }
}

describe('expectedAt', () => {
  it('suma lo que suele cambiar entre ahora y la llegada', () => {
    const typical = flat(10)
    typical[21] = 6
    expect(expectedAt(8, typical, 20, 21, 20)).toBe(4)
  })

  it('no baja de 0 ni pasa la capacidad', () => {
    const typical = flat(10)
    typical[21] = 0
    expect(expectedAt(3, typical, 20, 21, 20)).toBe(0)
    typical[21] = 30
    expect(expectedAt(3, typical, 20, 21, 20)).toBe(20)
  })

  it('sin datos se queda con lo de ahora', () => {
    expect(expectedAt(5, undefined, 20, 21, 20)).toBe(5)
    expect(expectedAt(5, flat(null), 20, 21, 20)).toBe(5)
  })
})

describe('chanceOf', () => {
  it('combina la estimación con qué tan seguido suele estar vacía o llena', () => {
    expect(chanceOf(8, 0)).toBe('alta')
    expect(chanceOf(2, 0)).toBe('media')
    expect(chanceOf(8, 0.3)).toBe('media')
    expect(chanceOf(0.4, 0)).toBe('baja')
    expect(chanceOf(8, 0.6)).toBe('baja')
    expect(chanceOf(8, null)).toBe('alta')
  })
})

describe('planTrip', () => {
  it('recomienda la estación más cercana cuando todas tienen lugar', () => {
    const stations = [station(1, -32.951), station(2, -32.953), station(3, -32.931), station(4, -32.935)]
    const statuses = new Map(stations.map((s) => [s.id, status(8, 8)]))
    const plan = planTrip(input({ stations, statuses }))
    expect(plan.pickup[0].station.id).toBe(1)
    expect(plan.dropoff[0].station.id).toBe(3)
    expect(plan.pickup[0].chance).toBe('alta')
    expect(totalMinutes(plan)).toBeGreaterThan(0)
  })

  it('prefiere caminar un poco más antes que ir a una estación sin bicis', () => {
    const stations = [station(1, -32.9505), station(2, -32.952)]
    const statuses = new Map([
      [1, status(0, 20)],
      [2, status(6, 10)],
    ])
    const plan = planTrip(input({ stations, statuses }))
    expect(plan.pickup[0].station.id).toBe(2)
    expect(plan.pickup.find((o) => o.station.id === 1)?.chance).toBe('baja')
  })

  it('usa la tendencia típica para estimar los lugares al llegar', () => {
    // La estación 3 tiene 6 lugares ahora, pero a esa hora suele llenarse: a la llegada estima 0.
    const docks = flat(6)
    for (let i = 21; i < 48; i++) docks[i] = 0
    const full = flat(0)
    for (let i = 21; i < 48; i++) full[i] = 0.7
    const stations = [station(1, -32.95), station(3, -32.9305), station(4, -32.932)]
    const statuses = new Map([
      [1, status(8, 8)],
      [3, status(14, 6)],
      [4, status(16, 4)],
    ])
    const plan = planTrip(
      input({
        stations,
        statuses,
        profiles: profiles({ '3': { habil: profile({ docks, full }) } }),
        now: new Date('2026-12-09T13:25:00Z'), // 10:25: se llega pasadas las 10:30
      }),
    )
    const three = plan.dropoff.find((o) => o.station.id === 3)!
    expect(three.expected).toBe(0)
    expect(three.chance).toBe('baja')
    expect(plan.dropoff[0].station.id).toBe(4)
  })

  it('ignora estaciones que no reciben o no prestan bicis', () => {
    const stations = [station(1, -32.9501), station(2, -32.951), station(3, -32.9301), station(4, -32.931)]
    const statuses = new Map([
      [1, status(10, 10, false, true)],
      [2, status(5, 5)],
      [3, status(10, 10, true, false)],
      [4, status(5, 5)],
    ])
    const plan = planTrip(input({ stations, statuses }))
    expect(plan.pickup.map((o) => o.station.id)).not.toContain(1)
    expect(plan.dropoff.map((o) => o.station.id)).not.toContain(3)
  })

  it('no manda a dejar la bici a una estación colgada (tiene bicis pero no presta)', () => {
    // Como Corrientes y 9 de Julio el 12/12/2026: 15 bicis, 5 lugares, no presta, "recibe".
    const stations = [station(1, -32.951), station(2, -32.953), station(3, -32.9301), station(4, -32.932)]
    const statuses = new Map([
      [1, status(8, 8)],
      [2, status(8, 8)],
      [3, status(15, 5, false, true)],
      [4, status(8, 8)],
    ])
    const plan = planTrip(input({ stations, statuses }))
    expect(plan.dropoff.map((o) => o.station.id)).not.toContain(3)
    expect(plan.dropoff[0].station.id).toBe(4)
  })

  it('una estación vacía que no presta sigue sirviendo para dejar', () => {
    const stations = [station(1, -32.951), station(3, -32.9301), station(4, -32.932)]
    const statuses = new Map([
      [1, status(8, 8)],
      [3, status(0, 20, false, true)],
      [4, status(8, 8)],
    ])
    const plan = planTrip(input({ stations, statuses }))
    expect(plan.dropoff[0].station.id).toBe(3)
  })

  it('si no hay estaciones a distancia caminable, ofrece las más cercanas igual', () => {
    const stations = [station(1, -32.97), station(2, -32.91)]
    const statuses = new Map(stations.map((s) => [s.id, status(5, 5)]))
    const plan = planTrip(input({ stations, statuses }))
    expect(plan.pickup.length).toBe(2)
    expect(plan.pickup[0].station.id).toBe(1)
  })

  it('la llegada a la entrega suma caminata y pedaleo', () => {
    const stations = [station(1, -32.95), station(3, -32.93)]
    const statuses = new Map(stations.map((s) => [s.id, status(5, 5)]))
    const plan = planTrip(input({ stations, statuses }))
    const minutes = (plan.dropoff[0].arrival.getTime() - NOW.getTime()) / 60_000
    expect(minutes).toBeCloseTo(plan.rideMinutes! + plan.pickup[0].walkMinutes, 3)
  })
})

describe('utilidades', () => {
  it('camina ~1 km en unos 16 minutos', () => {
    expect(Math.round(walkMinutes(1000))).toBe(16)
  })

  it('formatea la hora en Argentina', () => {
    expect(formatClock(new Date('2026-12-09T13:05:00Z'))).toBe('10:05')
  })

  it('ida y vuelta de un punto en la URL', () => {
    const p = { lat: -32.948123, lon: -60.645678 }
    expect(parsePoint(formatPoint(p))).toEqual({ lat: -32.94812, lon: -60.64568 })
    expect(parsePoint('hola')).toBeNull()
    expect(parsePoint(null)).toBeNull()
    expect(parsePoint('-200,10')).toBeNull()
  })
})
