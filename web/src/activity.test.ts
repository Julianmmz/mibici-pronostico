import { describe, expect, it } from 'vitest'
import { bikesOut, peakBucket, topStations, type Activity } from './activity'
import type { StationStatus } from './data'

const status = (bikes: number, bikesDisabled = 0): StationStatus => ({
  bikes,
  docks: 10,
  bikesDisabled,
  docksDisabled: 0,
  renting: true,
  returning: true,
})

const activity = (stations: Activity['stations']): Activity => ({
  generatedAt: '2026-12-16T00:00:00Z',
  from: null,
  to: null,
  observedDays: 3,
  days: { habil: 2, sabado: 1, domingo: 1 },
  bucketMinutes: 30,
  fleet: 100,
  departuresPerDay: 10,
  stations,
  typical: {},
})

describe('bikesOut', () => {
  it('resta de la flota las bicis estacionadas, también las fuera de servicio', () => {
    expect(bikesOut(100, [status(50), status(20, 5)])).toBe(25)
  })
  it('no da negativo si hoy hay más bicis que la flota estimada', () => {
    expect(bikesOut(100, [status(110)])).toBe(0)
  })
  it('sin flota o sin estado en vivo no estima', () => {
    expect(bikesOut(0, [status(5)])).toBeNull()
    expect(bikesOut(100, [])).toBeNull()
  })
})

describe('topStations', () => {
  const a = activity({
    '1': { departures: 10, arrivals: 2 },
    '2': { departures: 30, arrivals: 0 },
    '3': { departures: 10, arrivals: 8 },
    '4': { departures: 0, arrivals: 40 },
  })
  it('ordena de mayor a menor y desempata por id', () => {
    expect(topStations(a, 'departures', 3)).toEqual([
      { id: 2, perDay: 30 },
      { id: 1, perDay: 10 },
      { id: 3, perDay: 10 },
    ])
  })
  it('deja afuera las que no tienen movimiento', () => {
    expect(topStations(a, 'arrivals', 10).map((r) => r.id)).toEqual([4, 3, 1])
  })
})

describe('peakBucket', () => {
  it('encuentra la franja más alta salteando huecos', () => {
    expect(peakBucket([null, 3, 9, null, 9, 2])).toBe(2)
    expect(peakBucket([null, null])).toBeNull()
  })
})
