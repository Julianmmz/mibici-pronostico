import { describe, expect, it } from 'vitest'
import type { Activity } from './activity'
import type { Corridors } from './corridors'
import { corridorList, joinAnd, peakText, rankList, rescueAccuracy, truckList, truckSummary } from './report'
import type { RescueReport } from './rescue'
import type { TruckReport } from './truck'

const names = (id: number) => (id === 1 ? 'Plaza <López>' : `Estación ${id}`)

it('joinAnd junta con comas y "y"', () => {
  expect(joinAnd([])).toBe('')
  expect(joinAnd(['7'])).toBe('7')
  expect(joinAnd(['7', '9', '19 a 21'])).toBe('7, 9 y 19 a 21')
})

it('rankList lleva al mapa con la estación abierta y escapa el nombre', () => {
  const html = rankList(
    [
      { id: 1, perDay: 80 },
      { id: 2, perDay: 40 },
    ],
    names,
    80,
  )
  expect(html).toContain('href="./?estacion=1"')
  expect(html).toContain('Plaza &#60;López&#62;')
  expect(html).toContain('width:50.0%')
})

describe('peakText', () => {
  const activity = {
    bucketMinutes: 30,
    typical: { habil: { inUse: [null, 10, 160, 40], departures: [] } },
  } as unknown as Activity

  it('da la franja con más bicis en la calle', () => {
    const text = peakText(activity, 'habil').replace(/\s+/g, ' ')
    expect(text).toContain('<strong>1:00</strong> y las <strong>1:30</strong>')
    expect(text).toContain('~160 bicis')
  })

  it('vacío sin datos de ese tipo de día', () => {
    expect(peakText(activity, 'domingo')).toBe('')
  })
})

describe('camión', () => {
  const byHour = Array<number>(24).fill(0)
  byHour[7] = 4
  byHour[19] = 8
  const report: TruckReport = {
    generatedAt: '',
    days: { habil: ['a', 'b', 'c'], finde: [] },
    visitsPerDay: 12.2,
    bikesPerDay: 84,
    byHour,
    stations: {
      '1': {
        placed: 21,
        removed: 0,
        visits: 3,
        recent: [],
        patterns: [
          {
            kind: 'habil',
            direction: 'pone',
            from: '19:00',
            to: '20:45',
            days: 3,
            ofDays: 3,
            bikes: 7,
            level: 'regular',
          },
        ],
      },
    },
  }

  it('resume por día y horas', () => {
    expect(truckSummary(report)).toBe(
      'Se ven ~12 reposiciones por día que mueven ~84 bicis, sobre todo a las 7 y 19 h.',
    )
  })

  it('lista los horarios fijos con link a la estación', () => {
    const html = truckList(report, names, 6)
    expect(html).toContain('href="./?estacion=1"')
    expect(html).toContain('fijo')
    expect(truckList({ ...report, stations: {} }, names, 6)).toContain('Todavía no')
  })
})

it('corridorList marca el corredor elegido', () => {
  const corridor = (rank: number) => ({
    rank,
    name: 'Oroño',
    between: ['Pellegrini', 'Córdoba'] as [string, string],
    meters: 1200,
    tripsPerDay: 300,
    kmPerDay: 400 / rank,
    robust: true,
    lines: [],
  })
  const data: Corridors = {
    generatedAt: '',
    tripsPerDay: 2700,
    kmPerDay: 5000,
    laneShare: 0.67,
    tripLengthMeters: 2000,
    corridors: [corridor(1), corridor(2)],
  }
  const html = corridorList(data, 8, 2)
  expect(html).toContain('data-corridor="2" aria-pressed="true"')
  expect(html).toContain('data-corridor="1" aria-pressed="false"')
  expect(html).toContain('entre Pellegrini y Córdoba')
})

describe('rescueAccuracy', () => {
  const score = (precision: number | null, baseRate: number | null) => ({
    alerts: 10,
    hits: 3,
    events: 8,
    precision,
    recall: 0.3,
    baseRate,
  })
  const report: RescueReport = {
    generatedAt: '',
    horizonMinutes: 60,
    testedDays: ['a', 'b'],
    samples: 100,
    bikes: score(0.33, 0.017),
    docks: score(0.32, 0.008),
  }

  it('compara con el azar en los dos sentidos', () => {
    const text = rescueAccuracy(report).replace(/\s+/g, ' ')
    expect(text).toContain('Con los datos de 2 días')
    expect(text).toContain('se vacía acierta 3 de cada 10 veces (al azar sería 0,2)')
    expect(text).toContain('y cuando avisa que una estación se llena acierta 3 de cada 10')
  })

  it('vacío si todavía no se evaluó', () => {
    expect(rescueAccuracy(null)).toBe('')
    expect(rescueAccuracy({ ...report, bikes: score(null, null), docks: score(null, null) })).toBe('')
  })
})
