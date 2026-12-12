import { describe, expect, it } from 'vitest'
import { currentHour, describeCode, formatHour, isRainy, rainAhead, type WeatherHour } from './weather'

const hour = (iso: string, code: number, precipitation = 0, temperature = 20): WeatherHour => ({
  time: new Date(iso),
  temperature,
  precipitation,
  code,
})

// 18:00 UTC = 15:00 en Argentina.
const NOW = new Date('2026-12-13T18:10:00Z')
const HOURS = [
  hour('2026-12-13T18:00:00Z', 3, 0, 27),
  hour('2026-12-13T19:00:00Z', 3, 0.1),
  hour('2026-12-13T20:00:00Z', 61, 1.5),
  hour('2026-12-13T21:00:00Z', 95, 6),
]

describe('clima', () => {
  it('describe los códigos WMO', () => {
    expect(describeCode(0).label).toBe('despejado')
    expect(describeCode(3).label).toBe('nublado')
    expect(describeCode(63).label).toBe('lluvia')
    expect(describeCode(96).label).toBe('tormenta')
    expect(describeCode(null)).toEqual({ icon: '', label: '' })
  })

  it('cuenta como lluvia por milímetros o por código', () => {
    expect(isRainy(HOURS[1])).toBe(false) // 0,1 mm: apenas una gota
    expect(isRainy(HOURS[2])).toBe(true)
    expect(isRainy(hour('2026-12-13T22:00:00Z', 3, 0.5))).toBe(true)
  })

  it('toma la hora más cercana y no una vieja', () => {
    expect(currentHour(HOURS, NOW)?.temperature).toBe(27)
    expect(currentHour(HOURS, new Date('2026-12-14T03:00:00Z'))).toBeNull()
  })

  it('avisa la primera lluvia de las próximas horas', () => {
    const rain = rainAhead(HOURS, NOW)
    expect(rain && formatHour(rain.time)).toBe('17 h')
    expect(rainAhead(HOURS, NOW, 1)).toBeNull()
    expect(rainAhead([], NOW)).toBeNull()
  })
})
