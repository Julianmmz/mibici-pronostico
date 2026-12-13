import { describe, expect, it } from 'vitest'
import { parseRoute, routeGeoJSON, routeUrl, straightLeg } from './route'

const A = { lat: -32.95, lon: -60.65 }
const B = { lat: -32.94, lon: -60.64 }

describe('routeUrl', () => {
  it('arma la consulta OSRM con lon,lat y el perfil', () => {
    expect(routeUrl('bike', A, B)).toBe(
      'https://routing.openstreetmap.de/routed-bike/route/v1/driving/-60.65,-32.95;-60.64,-32.94?overview=full&geometries=geojson',
    )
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
    const leg = parseRoute(json, 'bike')!
    expect(leg.meters).toBe(1922.7)
    expect(leg.minutes).toBeCloseTo(9.23, 2)
    expect(leg.coordinates).toHaveLength(2)
    expect(leg.routed).toBe(true)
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
