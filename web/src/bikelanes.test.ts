import { describe, expect, it } from 'vitest'
import {
  buildIndex,
  chooseRoute,
  distanceToLane,
  laneMeters,
  nearestLanePoint,
  type BikeLanes,
} from './bikelanes'

// Una ciclovía recta de norte a sur de ~1,1 km sobre la longitud -60.65.
const lanes: BikeLanes = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { tipo: 'ciclovia', osm: 1 },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-60.65, -32.95],
          [-60.65, -32.94],
        ],
      },
    },
  ],
}
const index = buildIndex(lanes)

describe('distanceToLane', () => {
  it('mide en metros hasta el tramo más cercano', () => {
    expect(distanceToLane([-60.65, -32.945], index)).toBeCloseTo(0, 5)
    expect(distanceToLane([-60.6495, -32.945], index)).toBeCloseTo(46.7, 0) // 0,0005° de longitud
    expect(distanceToLane([-60.6, -32.945], index)).toBe(Infinity) // lejos: fuera de las celdas vecinas
  })
})

describe('laneMeters', () => {
  it('cuenta lo que va sobre la ciclovía', () => {
    const along: [number, number][] = [
      [-60.65001, -32.95],
      [-60.65001, -32.94],
    ]
    expect(laneMeters(along, index)).toBeCloseTo(1109, -1)
  })

  it('cuenta solo el pedazo que coincide', () => {
    // 500 m por una calle paralela a 300 m y después ~550 m por la ciclovía.
    const route: [number, number][] = [
      [-60.6532, -32.955],
      [-60.6532, -32.95],
      [-60.65, -32.95],
      [-60.65, -32.945],
    ]
    expect(laneMeters(route, index)).toBeGreaterThan(540)
    expect(laneMeters(route, index)).toBeLessThan(580)
  })

  it('una calle paralela a una cuadra no cuenta', () => {
    const parallel: [number, number][] = [
      [-60.6512, -32.95],
      [-60.6512, -32.94],
    ]
    expect(laneMeters(parallel, index)).toBe(0)
  })
})

describe('nearestLanePoint', () => {
  it('proyecta sobre la ciclovía si está dentro del radio', () => {
    const q = nearestLanePoint([-60.652, -32.945], index, 400)!
    expect(q[0]).toBeCloseTo(-60.65, 6)
    expect(q[1]).toBeCloseTo(-32.945, 6)
    expect(nearestLanePoint([-60.66, -32.945], index, 400)).toBeNull()
  })
})

describe('chooseRoute', () => {
  it('sin ciclovías gana el más rápido', () => {
    expect(
      chooseRoute([
        { minutes: 12, laneMeters: 0 },
        { minutes: 10, laneMeters: 0 },
      ]),
    ).toEqual({
      chosen: 1,
      fastest: 1,
    })
  })

  it('vale la pena un rodeo corto con bastante ciclovía', () => {
    // 2 min más con 1,5 km más de ciclovía: 12 − 3 = 9 < 10.
    expect(
      chooseRoute([
        { minutes: 10, laneMeters: 0 },
        { minutes: 12, laneMeters: 1500 },
      ]).chosen,
    ).toBe(1)
  })

  it('no vale la pena si suma poca ciclovía', () => {
    expect(
      chooseRoute([
        { minutes: 10, laneMeters: 0 },
        { minutes: 12, laneMeters: 500 },
      ]).chosen,
    ).toBe(0)
  })

  it('nunca más de 25 % de rodeo', () => {
    expect(
      chooseRoute([
        { minutes: 10, laneMeters: 0 },
        { minutes: 13, laneMeters: 5000 },
      ]).chosen,
    ).toBe(0)
  })

  it('sin candidatos', () => {
    expect(chooseRoute([])).toEqual({ chosen: -1, fastest: -1 })
  })
})
