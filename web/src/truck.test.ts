import { describe, expect, it } from 'vitest'
import {
  busyHours,
  lastVisitText,
  patternText,
  truckPatterns,
  type TruckPattern,
  type TruckReport,
} from './truck'

const pattern = (extra: Partial<TruckPattern> = {}): TruckPattern => ({
  kind: 'habil',
  direction: 'pone',
  from: '19:00',
  to: '20:45',
  days: 3,
  ofDays: 3,
  bikes: 7,
  level: 'regular',
  ...extra,
})

it('busyHours junta las horas seguidas con al menos la mitad del pico', () => {
  const hours = Array<number>(24).fill(0)
  hours[7] = 4
  hours[9] = 5
  hours[19] = 8
  hours[20] = 5
  hours[16] = 3
  expect(busyHours(hours)).toEqual(['7', '9', '19 a 21'])
  expect(busyHours(Array<number>(24).fill(0))).toEqual([])
})

it('patternText', () => {
  expect(patternText(pattern())).toBe('deja ~7 bicis entre 19:00 y 20:45 los días hábiles (3 de 3 días)')
  expect(patternText(pattern({ direction: 'saca', kind: 'finde', days: 2, ofDays: 2 }))).toBe(
    'se lleva ~7 bicis entre 19:00 y 20:45 los fines de semana (2 de 2 días)',
  )
})

describe('lastVisitText', () => {
  // Miércoles 16/12/2026 a las 21 de Argentina.
  const now = new Date('2026-12-17T00:00:00Z')
  it('hoy o ayer, en hora argentina', () => {
    expect(lastVisitText([['2026-12-16T22:05:00Z', 7]], now)).toBe('hoy a las 19:05 dejó 7')
    expect(lastVisitText([['2026-12-15T10:10:00Z', -6]], now)).toBe('ayer a las 7:10 se llevó 6')
  })
  it('nada si no hubo o fue antes', () => {
    expect(lastVisitText([], now)).toBeNull()
    expect(lastVisitText([['2026-12-14T10:10:00Z', 6]], now)).toBeNull()
  })
})

it('truckPatterns: regulares y de más días primero', () => {
  const report = {
    stations: {
      '2': {
        placed: 0,
        removed: 0,
        visits: 0,
        recent: [],
        patterns: [pattern({ level: 'a veces', days: 2 })],
      },
      '7': { placed: 0, removed: 0, visits: 0, recent: [], patterns: [pattern({ from: '7:00' })] },
      '9': { placed: 0, removed: 0, visits: 0, recent: [], patterns: [pattern({ from: '19:00' })] },
    },
  } as unknown as TruckReport
  expect(truckPatterns(report).map((t) => t.id)).toEqual([7, 9, 2])
})
