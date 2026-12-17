/**
 * Lo que comparten las dos páginas (el mapa y "Cómo se mueve Rosario"): estilos del mapa, colores de
 * capas, formatos y preferencias guardadas. Sin efectos al importarlo.
 */
import type { LayerSpecification } from 'maplibre-gl'
import type { Flow } from './activity'
import type { Theme } from './theme'

export const ROSARIO: [number, number] = [-60.645, -32.948]

export const MAP_STYLE: Record<Theme, string> = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  dark: 'https://tiles.openfreemap.org/styles/dark',
}

/** Anillo de cada estación (el color de la superficie) y de la seleccionada (el de la tinta). */
export const RING: Record<Theme, { normal: string; selected: string }> = {
  light: { normal: '#ffffff', selected: '#191919' },
  dark: { normal: '#191919', selected: '#efefef' },
}

/** Ciclovías: verde azulado, distinto del azul del recorrido y del verde de "disponible". */
export const LANE_COLOR: Record<Theme, string> = { light: '#0d7f73', dark: '#3fb8a8' }
/** Calles sin ciclovía con mucho uso estimado (violeta de la paleta, distinto de estaciones y ciclovías). */
export const CORRIDOR_COLOR: Record<Theme, string> = { light: '#6a4ce2', dark: '#9887ef' }

/** Capa de ciclovías de OpenStreetMap (fuente `bike-lanes`); los carriles pintados, más finos y claros. */
export function laneLayer(theme: Theme, visible = true): LayerSpecification {
  return {
    id: 'bike-lanes',
    type: 'line',
    source: 'bike-lanes',
    layout: { 'line-join': 'round', 'line-cap': 'round', visibility: visible ? 'visible' : 'none' },
    paint: {
      'line-color': LANE_COLOR[theme],
      'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.2, 16, 3.5],
      'line-opacity': ['match', ['get', 'tipo'], 'carril', 0.6, 0.95],
    },
  }
}

/**
 * Se vacía o se llena: divergente rojo (se vacía) ↔ gris (parejo) ↔ azul (se llena), con el texto oscuro
 * o blanco que pide cada fondo. Siempre acompañado de la leyenda con etiquetas.
 */
export const FLOW_STYLE: Record<Flow, { color: string; ink: string; label: string }> = {
  'empties-fast': { color: '#c62f30', ink: '#ffffff', label: 'Se vacía rápido' },
  empties: { color: '#f08a8b', ink: '#0b0b0b', label: 'Se vacía' },
  even: { color: '#b0b0b0', ink: '#0b0b0b', label: 'Pareja' },
  fills: { color: '#6aabf1', ink: '#0b0b0b', label: 'Se llena' },
  'fills-fast': { color: '#1f63b8', ink: '#ffffff', label: 'Se llena rápido' },
}
export const NO_FLOW = { color: '#dcdcdc', ink: '#0b0b0b' }

export const DAY_LABEL = { habil: 'día hábil', sabado: 'sábado', domingo: 'domingo' } as const

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

export const formatInt = (n: number) => Math.round(n).toLocaleString('es-AR')

export const formatKm = (meters: number) =>
  `${(meters / 1000).toLocaleString('es-AR', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} km`

/** localStorage puede no estar disponible (por ejemplo, en algunas ventanas privadas). */
export function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // sin localStorage, la elección dura hasta recargar
  }
}

/** Botón de tema: el ícono muestra a qué modo se pasa. */
export function renderThemeButton(button: HTMLElement, theme: Theme) {
  const dark = theme === 'dark'
  button.textContent = dark ? '☀️' : '🌙'
  button.setAttribute('aria-label', dark ? 'Pasar a modo claro' : 'Pasar a modo oscuro')
  button.title = button.getAttribute('aria-label')!
}

/** Link al mapa con una estación abierta. */
export const stationLink = (id: number) => `./?estacion=${id}`
