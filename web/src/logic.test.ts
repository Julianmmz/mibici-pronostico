import { describe, expect, it } from 'vitest'
import { parseCsv, parseState, parseStations } from './data'
import {
  bucketOf,
  dayTypeOf,
  holidayOf,
  distanceMeters,
  formatDistance,
  level,
  nearestUseful,
  riskyWindows,
} from './logic'

const status = (bikes: number, docks: number, renting = true, returning = true) => ({
  bikes,
  docks,
  bikesDisabled: 0,
  docksDisabled: 0,
  renting,
  returning,
})

describe('level', () => {
  it('clasifica según lo que quiere hacer el usuario', () => {
    expect(level(status(0, 10), 'retirar')).toBe('none')
    expect(level(status(2, 10), 'retirar')).toBe('low')
    expect(level(status(5, 10), 'retirar')).toBe('ok')
    expect(level(status(5, 0), 'dejar')).toBe('none')
  })

  it('una estación que no presta o no recibe está fuera de servicio para ese uso', () => {
    expect(level(status(5, 5, false), 'retirar')).toBe('off')
    expect(level(status(5, 5, false), 'dejar')).toBe('ok')
    expect(level(undefined, 'retirar')).toBe('off')
  })
})

describe('hora de Argentina', () => {
  it('usa UTC-3 sin importar la zona del navegador', () => {
    // Sábado 12/12/2026 02:00 UTC = viernes 23:00 en Argentina.
    expect(dayTypeOf(new Date('2026-12-12T02:00:00Z'))).toBe('habil')
    expect(dayTypeOf(new Date('2026-12-12T15:00:00Z'))).toBe('sabado')
    expect(dayTypeOf(new Date('2026-12-13T15:00:00Z'))).toBe('domingo')
  })

  it('trata un feriado como domingo, según la fecha argentina', () => {
    const holidays = new Map([['2026-12-25', 'Navidad']])
    expect(dayTypeOf(new Date('2026-12-25T18:00:00Z'), holidays)).toBe('domingo')
    expect(dayTypeOf(new Date('2026-12-25T18:00:00Z'))).toBe('habil')
    // 02:00 UTC del 26 todavía es 25 en Argentina.
    expect(holidayOf(new Date('2026-12-26T02:00:00Z'), holidays)).toBe('Navidad')
    expect(holidayOf(new Date('2026-12-26T04:00:00Z'), holidays)).toBeUndefined()
    // 11:45 UTC = 08:45 ART -> franja 17 de 30 minutos.
    expect(bucketOf(new Date('2026-12-14T11:45:00Z'), 30)).toBe(17)
  })
})

describe('riskyWindows', () => {
  it('agrupa franjas consecutivas con riesgo', () => {
    const empty = Array<number | null>(48).fill(0)
    empty[16] = 0.5
    empty[17] = 0.4
    empty[36] = 0.9
    empty[37] = null
    const profile = { bikes: [], docks: [], empty, full: [] }
    expect(riskyWindows(profile, 'retirar', 30)).toEqual(['8:00–9:00', '18:00–18:30'])
  })
})

describe('distancias', () => {
  it('calcula distancias razonables en Rosario', () => {
    // Monumento a la Bandera -> Plaza Pringles: unos 900 m.
    const d = distanceMeters({ lat: -32.9477, lon: -60.6305 }, { lat: -32.9469, lon: -60.6403 })
    expect(d).toBeGreaterThan(800)
    expect(d).toBeLessThan(1000)
    expect(formatDistance(942)).toBe('940 m')
    expect(formatDistance(1534)).toBe('1,5 km')
  })

  it('nearestUseful ignora estaciones vacías y ordena por distancia', () => {
    const stations = [
      { id: 1, name: 'Cerca vacía', lat: 0, lon: 0.001, address: '', capacity: 20 },
      { id: 2, name: 'Lejos', lat: 0, lon: 0.01, address: '', capacity: 20 },
      { id: 3, name: 'Media', lat: 0, lon: 0.005, address: '', capacity: 20 },
    ]
    const statuses = new Map([
      [1, status(0, 20)],
      [2, status(5, 15)],
      [3, status(1, 19)],
    ])
    const result = nearestUseful({ lat: 0, lon: 0 }, stations, statuses, 'retirar')
    expect(result.map((r) => r.station.name)).toEqual(['Media', 'Lejos'])
    expect(result[0].count).toBe(1)
  })
})

describe('parseo de datos', () => {
  it('lee CSV con comillas y comas internas', () => {
    expect(parseCsv('a,b\n1,"Oroño 1658, PB"\n2,"dice ""hola"""\n')).toEqual([
      { a: '1', b: 'Oroño 1658, PB' },
      { a: '2', b: 'dice "hola"' },
    ])
  })

  it('lee estaciones y estado', () => {
    const [s] = parseStations(
      'station_id,name,lat,lon,address,capacity\n1,Museo Castagnino,-32.954214,-60.655987,Oroño 1658,20\n',
    )
    expect(s).toEqual({
      id: 1,
      name: 'Museo Castagnino',
      lat: -32.954214,
      lon: -60.655987,
      address: 'Oroño 1658',
      capacity: 20,
    })
    const live = parseState({ updated_at: '2026-12-12T19:33:01Z', stations: { '1': [6, 12, 0, 2, 1, 0] } })
    expect(live.stations.get(1)).toEqual({
      bikes: 6,
      docks: 12,
      bikesDisabled: 0,
      docksDisabled: 2,
      renting: true,
      returning: false,
    })
    expect(live.updatedAt.toISOString()).toBe('2026-12-12T19:33:01.000Z')
  })
})
