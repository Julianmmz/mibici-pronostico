import { describe, expect, it } from 'vitest'
import { betweenText, corridorBounds, corridorsGeoJSON, type Corridor, type Corridors } from './corridors'

const corridor = (rank: number, kmPerDay: number, lines: [number, number][][]): Corridor => ({
  rank,
  name: `Calle ${rank}`,
  between: ['A', 'B'],
  meters: 1000,
  tripsPerDay: 10,
  kmPerDay,
  robust: true,
  lines,
})

describe('betweenText', () => {
  it('nombra los dos extremos', () => {
    expect(betweenText(['Montevideo', 'Córdoba'])).toBe('entre Montevideo y Córdoba')
  })
  it('usa "e" antes de un sonido i, pero no antes de "hie"', () => {
    expect(betweenText(['Montevideo', 'Avenida Arturo Illia'])).toBe(
      'entre Montevideo y Avenida Arturo Illia',
    )
    expect(betweenText(['Montevideo', 'Italia'])).toBe('entre Montevideo e Italia')
    expect(betweenText(['Montevideo', 'Hipólito Yrigoyen'])).toBe('entre Montevideo e Hipólito Yrigoyen')
    expect(betweenText(['Montevideo', 'Hierro'])).toBe('entre Montevideo y Hierro')
  })
  it('con un solo nombre o ninguno', () => {
    expect(betweenText(['', 'Jujuy'])).toBe('desde Jujuy')
    expect(betweenText(['', ''])).toBe('')
  })
})

describe('corridorsGeoJSON', () => {
  it('una línea múltiple por corredor, más gruesa cuanto más uso', () => {
    const data = {
      corridors: [
        corridor(1, 100, [
          [
            [0, 0],
            [1, 1],
          ],
        ]),
        corridor(2, 25, [
          [
            [2, 2],
            [3, 3],
          ],
        ]),
      ],
    } as Corridors
    const fc = corridorsGeoJSON(data)
    expect(fc.features.map((f) => f.id)).toEqual([1, 2])
    expect(fc.features[0]!.properties!.weight).toBe(1)
    expect(fc.features[1]!.properties!.weight).toBeCloseTo(0.7)
  })
  it('sin datos, vacío', () => {
    expect(corridorsGeoJSON(null).features).toEqual([])
  })
})

it('corridorBounds abarca todas las cuadras', () => {
  const c = corridor(1, 1, [
    [
      [-60.7, -32.95],
      [-60.69, -32.94],
    ],
    [
      [-60.65, -32.97],
      [-60.66, -32.96],
    ],
  ])
  expect(corridorBounds(c)).toEqual([
    [-60.7, -32.97],
    [-60.65, -32.94],
  ])
})
