import { describe, expect, it } from 'vitest'
import { parsePlaces, searchUrl } from './geocode'

// Formato de Nominatim (jsonv2 con addressdetails), recortado de respuestas reales.
const facultad = {
  lat: '-32.9589224',
  lon: '-60.6285692',
  name: 'Facultad de Ciencias Exactas, Ingeniería y Agrimensura - UNR',
  address: { road: 'Avenida Carlos Pellegrini', house_number: '250', suburb: 'Martin', city: 'Rosario' },
}
const edificio = {
  lat: '-32.9589050',
  lon: '-60.6283870',
  name: '',
  address: { road: 'Avenida Carlos Pellegrini', house_number: '250', suburb: 'Martin', city: 'Rosario' },
}
const calle = (suburb: string, lat = '-32.9445663') => ({
  lat,
  lon: '-60.6485445',
  name: 'Córdoba',
  address: { road: 'Córdoba', suburb, city: 'Rosario' },
})

describe('parsePlaces', () => {
  it('usa el nombre del lugar y deja la dirección como detalle', () => {
    expect(parsePlaces([facultad])[0]).toEqual({
      label: 'Facultad de Ciencias Exactas, Ingeniería y Agrimensura - UNR',
      detail: 'Avenida Carlos Pellegrini 250 · Martin',
      lat: -32.9589224,
      lon: -60.6285692,
    })
  })

  it('sin nombre, muestra calle y número', () => {
    expect(parsePlaces([edificio])[0]).toMatchObject({
      label: 'Avenida Carlos Pellegrini 250',
      detail: 'Martin',
    })
  })

  it('distingue tramos de una misma calle por barrio y saca los repetidos', () => {
    const places = parsePlaces([calle('Parque'), calle('Martin'), calle('Parque', '-32.94')])
    expect(places.map((p) => p.detail)).toEqual(['Parque', 'Martin'])
    expect(places[0].label).toBe('Córdoba')
  })

  it('tolera respuestas inesperadas', () => {
    expect(parsePlaces({ error: 'x' })).toEqual([])
    expect(parsePlaces([{ lat: 'x', lon: '1' }])).toEqual([])
  })
})

describe('searchUrl', () => {
  it('busca solo en Rosario y en español', () => {
    const url = new URL(searchUrl('  Monumento a la Bandera '))
    expect(url.hostname).toBe('nominatim.openstreetmap.org')
    expect(url.searchParams.get('q')).toBe('Monumento a la Bandera')
    expect(url.searchParams.get('bounded')).toBe('1')
    expect(url.searchParams.get('viewbox')).toBe('-60.80,-32.86,-60.58,-33.05')
    expect(url.searchParams.get('accept-language')).toBe('es')
  })
})
