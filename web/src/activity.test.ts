import { describe, expect, it } from 'vitest'
import { bikesOut, flowOf, peakBucket, stationFlows, topStations, type Activity } from './activity'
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

describe('flowOf', () => {
  it('clasifica por bicis netas por hora', () => {
    expect([-4, -3, -2, -1, -0.5, 0, 0.5, 1, 2.5, 3, 7].map(flowOf)).toEqual([
      'empties-fast',
      'empties-fast',
      'empties',
      'empties',
      'even',
      'even',
      'even',
      'fills',
      'fills',
      'fills-fast',
      'fills-fast',
    ])
  })
  it('sin datos no clasifica', () => {
    expect(flowOf(null)).toBeNull()
    expect(flowOf(undefined)).toBeNull()
  })
})

describe('stationFlows', () => {
  const a = activity({
    '1': { departures: 50, arrivals: 50, net: { habil: [null, -4, 2] } },
    '2': { departures: 20, arrivals: 5 },
  })
  it('toma el balance de la hora y el tipo de día', () => {
    const flows = stationFlows(a, 'habil', 1)
    expect(flows.get(1)).toEqual({ moves: 100, net: -4, flow: 'empties-fast', size: 1.5 })
    expect(flows.get(2)).toEqual({ moves: 25, net: null, flow: null, size: 1.05 })
  })
  it('sin datos para ese tipo de día u hora, sin clasificar', () => {
    expect(stationFlows(a, 'sabado', 1).get(1)!.flow).toBeNull()
    expect(stationFlows(a, 'habil', 0).get(1)!.flow).toBeNull()
  })
})
