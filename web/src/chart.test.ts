import { describe, expect, it } from 'vitest'
import { rampStep } from './chart'

describe('rampStep', () => {
  it('reserva el paso 0 para "nunca" y null para "sin datos"', () => {
    expect(rampStep(0)).toBe(0)
    expect(rampStep(null)).toBeNull()
  })

  it('sube de paso a medida que pasa más seguido', () => {
    expect([0.05, 0.1, 0.2, 0.5, 0.75, 0.9, 1].map(rampStep)).toEqual([1, 1, 2, 3, 4, 5, 5])
  })
})
