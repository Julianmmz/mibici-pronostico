import { describe, expect, it } from 'vitest'
import type { Activity } from './activity'
import type { Station, StationStatus } from './data'
import {
  chipText,
  helpfulOption,
  NEED_FOR_MODE,
  projection,
  rescueList,
  rescueOf,
  rescueText,
  riskOf,
  tripHelp,
} from './rescue'

// Lunes 14/12/2026 a las 9 de Argentina (12 UTC): día hábil. Mismos casos que tests/test_rescate.py.
const NINE = new Date('2026-12-14T12:00:00Z')
const hourly = (values: Record<number, number>) => ({
  habil: Array.from({ length: 24 }, (_, h) => values[h] ?? null),
})
const status = (bikes: number, docks: number, extra: Partial<StationStatus> = {}): StationStatus => ({
  bikes,
  docks,
  bikesDisabled: 0,
  docksDisabled: 0,
  renting: true,
  returning: true,
  ...extra,
})

describe('projection', () => {
  it('suma el balance de cada hora', () => {
    const path = projection(hourly({ 9: -6, 10: 6 }), 5, new Date(NINE.getTime() + 30 * 60_000))
    expect(path).toHaveLength(12)
    expect(path[5]).toBeCloseTo(2)
    expect(path[11]).toBeCloseTo(5)
  })
})

describe('riskOf', () => {
  it('avisa cuándo se vacía o se llena', () => {
    expect(riskOf(hourly({ 9: -6 }), 2, 8, NINE)).toEqual({ need: 'bikes', minutes: 20 })
    expect(riskOf(hourly({ 9: 6 }), 8, 2, NINE)).toEqual({ need: 'docks', minutes: 20 })
    expect(riskOf(hourly({ 9: -1 }), 8, 2, NINE)).toBeNull()
  })
  it('sin balance no avisa, salvo que ya esté vacía; vacía pero recibiendo, tampoco', () => {
    expect(riskOf(undefined, 5, 5, NINE)).toBeNull()
    expect(riskOf(undefined, 0, 10, NINE)).toEqual({ need: 'bikes', minutes: 0 })
    expect(riskOf(hourly({ 9: 6 }), 0, 10, NINE)).toBeNull()
  })
})

describe('rescueOf', () => {
  it('solo en estaciones que prestan y reciben', () => {
    const net = hourly({ 9: -6 })
    expect(rescueOf(status(2, 8), net, NINE)).toEqual({ need: 'bikes', minutes: 20 })
    expect(rescueOf(status(2, 8, { returning: false, docks: 0 }), net, NINE)).toBeNull()
    expect(rescueOf(undefined, net, NINE)).toBeNull()
    // Vacía y sin prestar (en el mapa, fuera de servicio): no se manda a nadie a devolver ahí.
    expect(rescueOf(status(0, 12, { renting: false }), undefined, NINE)).toBeNull()
    expect(rescueOf(status(0, 12), undefined, NINE)).toEqual({ need: 'bikes', minutes: 0 })
  })
})

it('rescueList ordena por urgencia', () => {
  const station = (id: number): Station => ({ id, name: `E${id}`, lat: 0, lon: 0, address: '', capacity: 10 })
  const activity = {
    stations: {
      '1': { departures: 0, arrivals: 0, net: hourly({ 9: -6 }) },
      '2': { departures: 0, arrivals: 0, net: hourly({ 9: 6 }) },
      '3': { departures: 0, arrivals: 0, net: hourly({ 9: -1 }) },
    },
  } as unknown as Activity
  const statuses = new Map([
    [1, status(2, 8)],
    [2, status(9, 1)],
    [3, status(5, 5)],
  ])
  const list = rescueList([1, 2, 3].map(station), statuses, activity, NINE)
  expect(list.map((r) => [r.station.id, r.need, r.minutes, r.left])).toEqual([
    [2, 'docks', 10, 1],
    [1, 'bikes', 20, 2],
  ])
})

it('rescueText', () => {
  expect(rescueText({ need: 'bikes', minutes: 20 })).toBe('se queda sin bicis en ~20 min')
  expect(rescueText({ need: 'docks', minutes: 0 })).toBe('ya no tiene lugar')
})

describe('en el mapa', () => {
  it('marca la ayuda que sirve para lo que estás haciendo', () => {
    expect(NEED_FOR_MODE.retirar).toBe('docks')
    expect(NEED_FOR_MODE.dejar).toBe('bikes')
  })
  it('chipText en singular y plural', () => {
    expect(chipText(1, 'retirar')).toBe('1 estación se está llenando: retirá ahí y ayudás')
    expect(chipText(3, 'dejar')).toBe('3 estaciones se quedan sin bicis: dejá la tuya ahí')
  })
})

describe('en el planificador', () => {
  const opt = (id: number, walkMinutes: number, chance: 'alta' | 'media' | 'baja' = 'alta') => ({
    station: { id },
    walkMinutes,
    chance,
  })

  it('tripHelp separa dónde ayudás retirando y dónde dejando', () => {
    const item = (id: number, need: 'bikes' | 'docks') =>
      ({ need, minutes: 20, left: 2, station: { id } }) as unknown as Parameters<typeof tripHelp>[0][number]
    const help = tripHelp([item(1, 'bikes'), item(2, 'docks')])
    expect([...help.dropoff]).toEqual([1])
    expect([...help.pickup]).toEqual([2])
  })

  it('sugiere la primera que ayuda a pocos minutos más', () => {
    const got = helpfulOption([opt(1, 3), opt(2, 6), opt(3, 7)], new Set([2, 3]))
    expect(got?.option.station.id).toBe(2)
    expect(got?.extraMinutes).toBe(3)
  })

  it('nada si la recomendada ya ayuda, si queda lejos o si tiene chance baja', () => {
    expect(helpfulOption([opt(1, 3), opt(2, 6)], new Set([1, 2]))).toBeNull()
    expect(helpfulOption([opt(1, 3), opt(2, 9)], new Set([2]))).toBeNull()
    expect(helpfulOption([opt(1, 3), opt(2, 4, 'baja')], new Set([2]))).toBeNull()
    expect(helpfulOption([], new Set([2]))).toBeNull()
  })
})
