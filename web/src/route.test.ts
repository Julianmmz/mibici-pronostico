import { describe, expect, it } from 'vitest'
import { buildIndex, type BikeLanes } from './bikelanes'
import { laneWaypoints, parseRoute, parseRoutes, routeGeoJSON, routeUrl, straightLeg } from './route'

const A = { lat: -32.95, lon: -60.65 }
const B = { lat: -32.94, lon: -60.64 }

describe('routeUrl', () => {
  it('arma la consulta OSRM con lon,lat y el perfil', () => {
    expect(routeUrl('bike', [A, B])).toBe(
      'https://routing.openstreetmap.de/routed-bike/route/v1/driving/-60.65,-32.95;-60.64,-32.94?overview=full&geometries=geojson',
    )
  })

  it('con alternativas y paradas intermedias', () => {
    const url = routeUrl('bike', [A, { lat: -32.945, lon: -60.645 }, B], true)
    expect(url).toContain('/-60.65,-32.95;-60.645,-32.945;-60.64,-32.94?')
    expect(url).toContain('&alternatives=3')
    expect(url).toContain('&continue_straight=true')
  })
})

describe('parseRoute', () => {
  it('lee distancia, duración y geometría', () => {
    const json = {
      code: 'Ok',
      routes: [
        {
          distance: 1922.7,
          duration: 553.6,
          geometry: {
            coordinates: [
              [-60.65, -32.95],
              [-60.64, -32.94],
            ],
          },
        },
      ],
    }
    const leg = parseRoute(json, 'foot')!
    expect(leg.meters).toBe(1922.7)
    expect(leg.minutes).toBeCloseTo(9.23, 2)
    expect(leg.coordinates).toHaveLength(2)
    expect(leg.routed).toBe(true)
    // En bici no se usa la duración de OSRM: distancia a 15 km/h (250 m por minuto).
    expect(parseRoute(json, 'bike')!.minutes).toBeCloseTo(7.69, 2)
  })

  it('devuelve null si el servidor no encontró recorrido', () => {
    expect(parseRoute({ code: 'NoRoute', routes: [] }, 'foot')).toBeNull()
    expect(parseRoute(null, 'foot')).toBeNull()
  })
})

describe('straightLeg y routeGeoJSON', () => {
  it('la línea recta de respaldo usa los tiempos estimados', () => {
    const walk = straightLeg('foot', A, B)
    const ride = straightLeg('bike', A, B)
    expect(walk.routed).toBe(false)
    expect(walk.minutes).toBeGreaterThan(ride.minutes)
    const fc = routeGeoJSON([walk, ride])
    expect(fc.features.map((f) => f.properties?.profile)).toEqual(['foot', 'bike'])
  })
})

describe('parseRoutes', () => {
  it('lee todas las alternativas', () => {
    const route = (d: number) => ({
      distance: d,
      duration: d / 4,
      geometry: {
        coordinates: [
          [0, 0],
          [1, 1],
        ],
      },
    })
    expect(
      parseRoutes({ code: 'Ok', routes: [route(1000), route(1200)] }, 'bike').map((l) => l.meters),
    ).toEqual([1000, 1200])
  })
})

describe('laneWaypoints', () => {
  const lanes: BikeLanes = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { tipo: 'ciclovia' },
        // Paralela al viaje, a ~190 m.
        geometry: {
          type: 'LineString',
          coordinates: [
            [-60.648, -32.96],
            [-60.648, -32.93],
          ],
        },
      },
    ],
  }

  it('propone pasar por la ciclovía cercana a la mitad y a los tercios', () => {
    const via = laneWaypoints({ lat: -32.955, lon: -60.65 }, { lat: -32.935, lon: -60.65 }, buildIndex(lanes))
    expect(via).toHaveLength(2)
    expect(via[0][0].lon).toBeCloseTo(-60.648, 6)
    expect(via[0][0].lat).toBeCloseTo(-32.945, 6)
    expect(via[1]).toHaveLength(2)
  })

  it('sin ciclovía cerca, no propone nada', () => {
    const via = laneWaypoints({ lat: -32.955, lon: -60.7 }, { lat: -32.935, lon: -60.7 }, buildIndex(lanes))
    expect(via).toEqual([])
  })
})
