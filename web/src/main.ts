import 'maplibre-gl/dist/maplibre-gl.css'
import './style.css'
import type { FeatureCollection } from 'geojson'
import {
  Map as MapLibre,
  Marker,
  NavigationControl,
  setWorkerUrl,
  type ExpressionSpecification,
  type GeoJSONSource,
  type MapLayerMouseEvent,
} from 'maplibre-gl'
// MapLibre busca su worker al lado de su propio archivo; al empaquetar con Vite hay que decirle dónde quedó.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import {
  bikesOut,
  FLOWS,
  peakBucket,
  stationFlows,
  topStations,
  type Activity,
  type Flow,
  type Ranked,
  type StationFlow,
} from './activity'
import { renderActivityChart, renderDayChart } from './chart'
import {
  chipText,
  NEED_FOR_MODE,
  rescueList,
  rescueOf,
  rescueText,
  type RescueItem,
  type RescueReport,
} from './rescue'
import { busyHours, lastVisitText, patternText, truckPatterns, type TruckReport } from './truck'
import { betweenText, corridorBounds, corridorsGeoJSON, type Corridors } from './corridors'
import { currentTheme, initTheme, type Theme } from './theme'
import { currentHour, describeCode, formatHour, isRainy, rainAhead, type WeatherHour } from './weather'
import {
  loadActivity,
  loadBikeLanes,
  loadCorridors,
  loadRescue,
  loadTrucks,
  loadHolidays,
  loadLive,
  loadProfiles,
  loadStations,
  loadWeather,
  type Holidays,
  type LiveState,
  type Profiles,
  type Station,
} from './data'
import {
  available,
  bucketOf,
  dayTypeOf,
  formatBucket,
  formatDistance,
  holidayOf,
  level,
  minutesAgo,
  nearestUseful,
  riskyWindows,
  type Level,
  type Mode,
} from './logic'
import { searchPlaces, type Place } from './geocode'
import { fetchBike, fetchLeg, routeGeoJSON, type BikeChoice, type Leg } from './route'
import { buildIndex, type BikeLanes, type LaneIndex } from './bikelanes'
import {
  formatClock,
  formatPoint,
  parsePoint,
  planTrip,
  totalMinutes,
  type Chance,
  type Point,
  type TripOption,
  type TripPlan,
} from './trip'

const REFRESH_MS = 2 * 60_000
const ROSARIO: [number, number] = [-60.645, -32.948]

const MAP_STYLE: Record<Theme, string> = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  dark: 'https://tiles.openfreemap.org/styles/dark',
}

/** Anillo de cada estación (el color de la superficie) y de la seleccionada (el de la tinta). */
const RING: Record<Theme, { normal: string; selected: string }> = {
  light: { normal: '#ffffff', selected: '#191919' },
  dark: { normal: '#191919', selected: '#efefef' },
}

/** Ciclovías: verde azulado, distinto del azul del recorrido y del verde de "disponible". */
const LANE_COLOR: Record<Theme, string> = { light: '#0d7f73', dark: '#3fb8a8' }
/** Calles sin ciclovía con mucho uso estimado (violeta de la paleta, distinto de estaciones y ciclovías). */
const CORRIDOR_COLOR: Record<Theme, string> = { light: '#6a4ce2', dark: '#9887ef' }
/** Anillo de "Bici al rescate": magenta, que no se confunde con los colores de estado. */
const RESCUE_COLOR: Record<Theme, string> = { light: '#e24d8b', dark: '#ee7fac' }
/** Corredor elegido en la lista de "Dónde faltan ciclovías" (su puesto), resaltado en el mapa. */
let focusedCorridor: number | null = null
let bikeLanes: FeatureCollection | null = null
/** Índice de las ciclovías para medir cuánto de un recorrido va por ellas (null hasta que cargan). */
let laneIndex: LaneIndex | null = null
/** Si se ven las ciclovías; la elección queda guardada. */
let showLanes = readPref('ciclovias') !== 'no'

/** localStorage puede no estar disponible (por ejemplo, en algunas ventanas privadas). */
function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function writePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // sin localStorage, la elección dura hasta recargar
  }
}

/** Recorrido del planificador: en bici, el azul de la serie; a pie, puntos en la tinta secundaria. */
const ROUTE: Record<Theme, { bike: string; walk: string }> = {
  light: { bike: '#257de0', walk: '#474747' },
  dark: { bike: '#338ced', walk: '#c2c2c2' },
}

const LEVEL_COLOR: Record<Level, string> = {
  none: '#dc3c3d',
  low: '#fbb315',
  ok: '#0aac23',
  off: '#9c9c9c',
}

/**
 * Vista de actividad en el mapa: divergente rojo (se vacía) ↔ gris (parejo) ↔ azul (se llena), con el
 * mismo texto oscuro o blanco que pide cada fondo. Siempre acompañado de la leyenda con etiquetas.
 */
const FLOW_STYLE: Record<Flow, { color: string; ink: string; label: string }> = {
  'empties-fast': { color: '#c62f30', ink: '#ffffff', label: 'Se vacía rápido' },
  empties: { color: '#f08a8b', ink: '#0b0b0b', label: 'Se vacía' },
  even: { color: '#b0b0b0', ink: '#0b0b0b', label: 'Pareja' },
  fills: { color: '#6aabf1', ink: '#0b0b0b', label: 'Se llena' },
  'fills-fast': { color: '#1f63b8', ink: '#ffffff', label: 'Se llena rápido' },
}
const NO_FLOW = { color: '#dcdcdc', ink: '#0b0b0b' }

const DAY_LABEL = { habil: 'día hábil', sabado: 'sábado', domingo: 'domingo' } as const
/** Para la nota "Basado en N …": el perfil del domingo también suma los feriados. */
const DATA_DAYS = {
  habil: ['día hábil', 'días hábiles'],
  sabado: ['sábado', 'sábados'],
  domingo: ['domingo o feriado', 'domingos o feriados'],
} as const

interface AppState {
  mode: Mode
  stations: Station[]
  live: LiveState | null
  profiles: Profiles | null
  holidays: Holidays
  weather: WeatherHour[] | null
  selected: number | null
  userLocation: { lat: number; lon: number } | null
  /** Vista de actividad: datos (llegan después de lo principal) y si está abierta. */
  activity: Activity | null
  showActivity: boolean
  /** Dónde faltan ciclovías: se muestra en la vista de actividad. */
  corridors: Corridors | null
  /** Qué tan seguido aciertan los avisos de "Bici al rescate". */
  rescue: RescueReport | null
  /** Reposiciones con camión: cuándo y dónde suele pasar. */
  trucks: TruckReport | null
  /** Planificador de viaje: activo, y los puntos de salida y llegada que se marcaron. */
  trip: { active: boolean; origin: TripPoint | null; destination: TripPoint | null }
}

/** Un punto del viaje con el nombre que se muestra ("Tu ubicación", un lugar buscado, una estación…). */
type TripPoint = Point & { label: string }

const atPoint = (p: Point | null): TripPoint | null => p && { ...p, label: 'Punto en el mapa' }

const params = new URLSearchParams(location.search)

const state: AppState = {
  mode: (params.get('modo') as Mode) === 'dejar' ? 'dejar' : 'retirar',
  stations: [],
  live: null,
  profiles: null,
  holidays: new Map(),
  weather: null,
  selected: Number(params.get('estacion')) || null,
  userLocation: null,
  activity: null,
  corridors: null,
  rescue: null,
  trucks: null,
  showActivity: params.has('actividad') && !params.has('desde') && !params.has('viaje'),
  trip: {
    active: params.has('desde') || params.has('viaje'),
    origin: atPoint(parsePoint(params.get('desde'))),
    destination: atPoint(parsePoint(params.get('hasta'))),
  },
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T
const panel = $('#panel')
const panelBody = $('#panel-body')

setWorkerUrl(workerUrl)

const theme = initTheme((t) => {
  renderThemeButton()
  // Al cambiar el estilo del mapa se pierden las capas propias: se vuelven a agregar en 'style.load'.
  map.setStyle(MAP_STYLE[t])
})

const map = new MapLibre({
  container: 'map',
  style: MAP_STYLE[currentTheme()],
  center: ROSARIO,
  zoom: 12.6,
  attributionControl: { compact: true },
})
map.addControl(new NavigationControl({ showCompass: false }), 'bottom-right')
// Las capas propias se agregan cada vez que termina de cargar un estilo (el inicial y los cambios de tema).
// Se registra acá, antes de esperar los datos, para no perderse el evento si el estilo carga primero.
map.on('style.load', () => addLayers())

/** Estación con anillo marcado: la seleccionada o una recomendada por el planificador de viaje. */
const MARKED: ExpressionSpecification = [
  'any',
  ['boolean', ['feature-state', 'selected'], false],
  ['boolean', ['feature-state', 'trip'], false],
]

/** En la vista de actividad: cuánto se mueve cada estación y si a esta hora se vacía o se llena. */
function currentFlows(): Map<number, StationFlow> | null {
  if (!state.showActivity || !state.activity) return null
  const now = new Date()
  return stationFlows(state.activity, dayTypeOf(now, state.holidays), bucketOf(now, 60))
}

/**
 * Estaciones donde ayudás en el modo elegido: si querés retirar, las que se llenan; si querés dejar, las
 * que se vacían. Solo en el mapa normal (ni actividad ni viaje), con datos en vivo y actividad.
 */
function rescueTargets(): RescueItem[] {
  if (state.showActivity || state.trip.active || !state.live || !state.activity) return []
  const need = NEED_FOR_MODE[state.mode]
  return rescueList(state.stations, state.live.stations, state.activity, new Date(), state.holidays).filter(
    (r) => r.need === need,
  )
}

function geojson(): FeatureCollection {
  const flows = currentFlows()
  const rescue = new Set(flows ? [] : rescueTargets().map((r) => r.station.id))
  return {
    type: 'FeatureCollection',
    features: state.stations.map((s) => {
      const geometry = { type: 'Point' as const, coordinates: [s.lon, s.lat] }
      if (flows) {
        const f = flows.get(s.id)
        const style = f?.flow ? FLOW_STYLE[f.flow] : NO_FLOW
        return {
          type: 'Feature',
          id: s.id,
          geometry,
          properties: {
            id: s.id,
            color: style.color,
            ink: style.ink,
            size: f?.size ?? 0.6,
            label: f ? String(Math.round(f.moves)) : '–',
          },
        }
      }
      const status = state.live?.stations.get(s.id)
      // Las estaciones del viaje se pintan según su papel: bicis donde retirás, lugares donde dejás.
      const mode = tripRoles.get(s.id) ?? state.mode
      const lvl = level(status, mode)
      return {
        type: 'Feature',
        id: s.id,
        geometry,
        properties: {
          id: s.id,
          color: LEVEL_COLOR[lvl],
          // Texto oscuro sobre amarillo para que se lea; blanco sobre el resto.
          ink: lvl === 'low' ? '#0b0b0b' : '#ffffff',
          size: 1,
          rescue: rescue.has(s.id) ? 1 : 0,
          label: status && lvl !== 'off' ? String(available(status, mode)) : '–',
        },
      }
    }),
  }
}

function addLayers() {
  if (map.getSource('stations')) return
  const ring = RING[currentTheme()]
  const route = ROUTE[currentTheme()]
  // Ciclovías primero: quedan debajo del recorrido y de las estaciones.
  map.addSource('bike-lanes', {
    type: 'geojson',
    data: bikeLanes ?? { type: 'FeatureCollection', features: [] },
  })
  map.addLayer({
    id: 'bike-lanes',
    type: 'line',
    source: 'bike-lanes',
    layout: { 'line-join': 'round', 'line-cap': 'round', visibility: showLanes ? 'visible' : 'none' },
    paint: {
      'line-color': LANE_COLOR[currentTheme()],
      // Los carriles pintados, más finos que las ciclovías separadas y las sendas.
      'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.2, 16, 3.5],
      'line-opacity': ['match', ['get', 'tipo'], 'carril', 0.6, 0.95],
    },
  })
  // Corredores sin ciclovía: arriba de las ciclovías, debajo del recorrido y las estaciones.
  const corridorVisibility = corridorsShown() ? 'visible' : 'none'
  map.addSource('corridors', { type: 'geojson', data: corridorsGeoJSON(state.corridors) })
  const focused: ExpressionSpecification = ['boolean', ['feature-state', 'focused'], false]
  map.addLayer({
    id: 'corridors-casing',
    type: 'line',
    source: 'corridors',
    layout: { 'line-join': 'round', 'line-cap': 'round', visibility: corridorVisibility },
    paint: {
      'line-color': ring.normal,
      'line-width': [
        'interpolate',
        ['linear'],
        ['zoom'],
        12,
        ['+', ['*', 4, ['get', 'weight']], ['case', focused, 4, 2]],
        16,
        ['+', ['*', 9, ['get', 'weight']], ['case', focused, 6, 3]],
      ],
    },
  })
  map.addLayer({
    id: 'corridors',
    type: 'line',
    source: 'corridors',
    layout: { 'line-join': 'round', 'line-cap': 'round', visibility: corridorVisibility },
    paint: {
      'line-color': CORRIDOR_COLOR[currentTheme()],
      'line-width': [
        'interpolate',
        ['linear'],
        ['zoom'],
        12,
        ['+', ['*', 4, ['get', 'weight']], ['case', focused, 2, 0]],
        16,
        ['+', ['*', 9, ['get', 'weight']], ['case', focused, 3, 0]],
      ],
    },
  })
  map.addSource('trip-route', { type: 'geojson', data: routeGeoJSON(routeLegs ?? []) })
  map.addLayer({
    id: 'trip-bike-casing',
    type: 'line',
    source: 'trip-route',
    filter: ['==', ['get', 'profile'], 'bike'],
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': ring.normal, 'line-width': 8 },
  })
  map.addLayer({
    id: 'trip-bike',
    type: 'line',
    source: 'trip-route',
    filter: ['==', ['get', 'profile'], 'bike'],
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': route.bike, 'line-width': 4.5 },
  })
  map.addLayer({
    id: 'trip-walk',
    type: 'line',
    source: 'trip-route',
    filter: ['==', ['get', 'profile'], 'foot'],
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    // Puntos: guiones de largo 0 con punta redonda.
    paint: { 'line-color': route.walk, 'line-width': 4, 'line-dasharray': [0, 2] },
  })
  map.addSource('stations', { type: 'geojson', data: geojson() })
  // Anillo de "Bici al rescate", por fuera del círculo de la estación.
  map.addLayer({
    id: 'stations-rescue',
    type: 'circle',
    source: 'stations',
    filter: ['==', ['get', 'rescue'], 1],
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 10, 14, 17, 16, 21],
      'circle-opacity': 0,
      'circle-stroke-color': RESCUE_COLOR[currentTheme()],
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 11, 2.5, 14, 3.5],
    },
  })
  map.addLayer({
    id: 'stations-circle',
    type: 'circle',
    source: 'stations',
    // Las chicas arriba de las grandes, para que no queden tapadas.
    layout: { 'circle-sort-key': ['-', 0, ['get', 'size']] },
    paint: {
      // `size` es 1 en el mapa normal; en la vista de actividad crece con cuánto se mueve la estación.
      'circle-radius': [
        'interpolate',
        ['linear'],
        ['zoom'],
        11,
        ['*', 6, ['get', 'size']],
        14,
        ['*', 12, ['get', 'size']],
        16,
        ['*', 16, ['get', 'size']],
      ],
      'circle-color': ['get', 'color'],
      'circle-stroke-color': ['case', MARKED, ring.selected, ring.normal],
      'circle-stroke-width': ['case', MARKED, 3, 2],
    },
  })
  map.addLayer({
    id: 'stations-label',
    type: 'symbol',
    source: 'stations',
    minzoom: 12.5,
    layout: {
      'text-field': ['get', 'label'],
      'text-font': ['Noto Sans Bold'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 12.5, 9, 16, 13],
      'text-allow-overlap': true,
      'symbol-sort-key': ['-', 0, ['get', 'size']],
    },
    paint: { 'text-color': ['get', 'ink'] },
  })
  if (state.selected) map.setFeatureState({ source: 'stations', id: state.selected }, { selected: true })
  if (focusedCorridor) map.setFeatureState({ source: 'corridors', id: focusedCorridor }, { focused: true })
  for (const id of tripMarked) map.setFeatureState({ source: 'stations', id }, { trip: true })
}

let mapUpdate: Promise<void> = Promise.resolve()
let mapUpdatePending = false

/**
 * Actualiza las estaciones del mapa de a una: dos `setData` casi seguidos (por ejemplo, los datos
 * principales y la actividad al abrir con `?actividad`) dejaban algunas zonas del mapa con los datos
 * viejos. Si ya hay una actualización en espera, esa usa los datos más nuevos.
 */
function refreshMap() {
  if (mapUpdatePending) return
  mapUpdatePending = true
  mapUpdate = mapUpdate
    .then(() => {
      mapUpdatePending = false
      // La leyenda suma o saca el anillo solo cuando aparecen o desaparecen estaciones a rescatar.
      if (renderChip()) renderLegend()
      return (map.getSource('stations') as GeoJSONSource | undefined)?.setData(geojson())
    })
    .catch(() => undefined)
}

let chipTargets: number[] = []
let chipIndex = 0
let chipClosed = false

/**
 * Aviso flotante: cuántas estaciones necesitan ayuda; cada clic abre la siguiente. Devuelve si cambió
 * entre haber y no haber estaciones a rescatar (para la leyenda).
 */
function renderChip(): boolean {
  const ids = rescueTargets().map((r) => r.station.id)
  const changed = ids.length > 0 !== chipTargets.length > 0
  if (ids.join() !== chipTargets.join()) chipIndex = 0
  chipTargets = ids
  const chip = $('#rescue-chip')
  chip.hidden = chipClosed || ids.length === 0
  if (!chip.hidden) $('#rescue-chip-text').textContent = chipText(ids.length, state.mode)
  return changed
}

function nextRescue() {
  if (!chipTargets.length) return
  const id = chipTargets[chipIndex % chipTargets.length]
  chipIndex++
  select(id)
}

function updateUrl() {
  const params = new URLSearchParams()
  if (state.mode === 'dejar') params.set('modo', 'dejar')
  if (state.selected) params.set('estacion', String(state.selected))
  if (state.showActivity) params.set('actividad', '')
  const { trip } = state
  if (trip.active && !trip.origin) params.set('viaje', '')
  if (trip.active && trip.origin) params.set('desde', formatPoint(trip.origin))
  if (trip.active && trip.destination) params.set('hasta', formatPoint(trip.destination))
  const q = params.toString()
  history.replaceState(null, '', q ? `?${q}` : location.pathname)
}

function select(id: number | null) {
  // Si las capas todavía no están, addLayers() marca la seleccionada cuando se agregan.
  const layers = Boolean(map.getSource('stations'))
  if (layers && state.selected)
    map.setFeatureState({ source: 'stations', id: state.selected }, { selected: false })
  state.selected = id
  if (layers && id) map.setFeatureState({ source: 'stations', id }, { selected: true })
  updateUrl()
  renderPanel()
  if (id) reveal(id)
}

/** Mueve el mapa solo si la estación quedó fuera de la vista o tapada por el panel. */
function reveal(id: number) {
  const s = state.stations.find((x) => x.id === id)
  if (!s) return
  const box = map.getContainer().getBoundingClientRect()
  const cover = panel.getBoundingClientRect()
  const sheet = window.matchMedia('(max-width: 640px)').matches
  const right = sheet ? 0 : box.right - cover.left
  const bottom = sheet ? box.bottom - cover.top : 0
  const pt = map.project([s.lon, s.lat])
  const margin = 40
  const visible =
    pt.x > margin && pt.x < box.width - right - margin && pt.y > margin && pt.y < box.height - bottom - margin
  if (visible) return
  map.easeTo({ center: [s.lon, s.lat], zoom: Math.max(map.getZoom(), 14), offset: [-right / 2, -bottom / 2] })
}

function renderSummary() {
  const live = state.live
  if (!live) return
  let bikes = 0
  let empty = 0
  let full = 0
  for (const s of live.stations.values()) {
    bikes += s.bikes
    if (s.renting && s.bikes === 0) empty++
    if (s.returning && s.docks === 0) full++
  }
  const ago = minutesAgo(live.updatedAt, new Date())
  $('#summary').innerHTML = `${weatherSummary()}
    <span><strong>${bikes}</strong> bicis disponibles</span>
    <span><strong>${empty}</strong> estaciones sin bicis</span>
    <span><strong>${full}</strong> sin lugar</span>
    <span class="muted">Actualizado hace ${ago} min</span>`
}

/** "☁️ 27 °C · nublado" y, si viene lluvia, un aviso. Vacío si no hay pronóstico reciente. */
function weatherSummary(): string {
  const hours = state.weather
  const now = new Date()
  const current = hours && currentHour(hours, now)
  if (!hours || !current) return ''
  const { icon, label } = describeCode(current.code)
  const temp = current.temperature === null ? '' : `${Math.round(current.temperature)} °C`
  const parts = [
    `<span class="weather" title="Clima en Rosario (Open-Meteo)">${icon} ${[temp, label]
      .filter(Boolean)
      .join(' · ')}</span>`,
  ]
  const rain = isRainy(current) ? null : rainAhead(hours, now)
  if (isRainy(current)) parts.push(`<span class="rain">🌧️ Está lloviendo</span>`)
  else if (rain) parts.push(`<span class="rain">🌧️ Lluvia desde las ${formatHour(rain.time)}</span>`)
  return parts.join('')
}

function renderPanel() {
  if (state.trip.active) {
    renderTrip()
    return
  }
  const station = state.stations.find((s) => s.id === state.selected)
  if (!station && state.showActivity) {
    renderActivity()
    return
  }
  if (!station) {
    panel.classList.remove('open')
    renderIntro()
    return
  }
  panel.classList.add('open')
  const status = state.live?.stations.get(station.id)
  const lvl = level(status, state.mode)
  const now = new Date()
  const unit = state.mode === 'retirar' ? 'bicis' : 'lugares para dejar'
  const statusText: Record<Level, string> = {
    ok: 'Disponible',
    low: 'Quedan pocas',
    none: state.mode === 'retirar' ? 'Sin bicis' : 'Sin lugar',
    off: 'Fuera de servicio',
  }

  const moves = state.activity?.stations[String(station.id)]
  const rescue = rescueOf(status, moves?.net, now, state.holidays)
  panelBody.innerHTML = `
    <button class="close" aria-label="Cerrar">×</button>
    ${state.showActivity ? '<button class="back">← Actividad</button>' : ''}
    <h2>${station.name}</h2>
    <p class="muted">${station.address} · ${station.capacity} anclajes</p>
    <div class="now">
      <span class="badge" style="--c:${LEVEL_COLOR[lvl]}">${icon(lvl)} ${statusText[lvl]}</span>
      <div class="big"><strong>${status ? available(status, state.mode) : '–'}</strong> ${unit} ahora</div>
      ${
        status
          ? `<p class="muted">${status.bikes} bicis · ${status.docks} anclajes libres${
              status.bikesDisabled ? ` · ${status.bikesDisabled} bicis fuera de servicio` : ''
            }</p>`
          : ''
      }
      ${
        moves
          ? `<p class="muted">Por día presta ≈ ${Math.round(moves.departures)} bicis y recibe ≈ ${Math.round(
              moves.arrivals,
            )} (estimado).</p>`
          : ''
      }
    </div>
    ${rescue ? `<p class="rescue">🦸 <strong>Bici al rescate:</strong> ${rescueAdvice(rescue)}</p>` : ''}
    ${stationTruck(station.id, now)}
    <section id="typical"></section>`
  panelBody.querySelector<HTMLButtonElement>('.close')!.onclick = () => {
    if (state.showActivity) setActivity(false)
    select(null)
  }
  const back = panelBody.querySelector<HTMLButtonElement>('.back')
  if (back) back.onclick = () => select(null)

  const typical = panelBody.querySelector<HTMLElement>('#typical')!
  const profiles = state.profiles
  const kind = dayTypeOf(now, state.holidays)
  const holiday = holidayOf(now, state.holidays)
  const holidayNote = holiday
    ? `<p class="muted">Hoy es feriado (${holiday}): lo comparamos con un domingo.</p>`
    : ''
  const profile = profiles?.stations[String(station.id)]?.[kind]
  if (!profiles || !profile) {
    typical.innerHTML = `<h3>Un ${DAY_LABEL[kind]} típico</h3>${holidayNote}
      <p class="muted">Todavía no hay suficientes datos de esta estación para un ${DAY_LABEL[kind]}.
      El recolector guarda el estado cada 5 minutos: en unos días va a aparecer acá.</p>`
    return
  }

  const days = profiles.days[kind]
  const windows = riskyWindows(profile, state.mode, profiles.bucketMinutes)
  typical.innerHTML = `<h3>Un ${DAY_LABEL[kind]} típico</h3>${holidayNote}
    <p>${
      windows.length
        ? `Suele quedarse ${state.mode === 'retirar' ? 'sin bicis' : 'sin lugar'} entre las <strong>${windows.join('</strong> y las <strong>')}</strong>.`
        : `No suele quedarse ${state.mode === 'retirar' ? 'sin bicis' : 'sin lugar'}.`
    }</p>
    <div id="chart"></div>
    <p class="note">Basado en ${days} ${DATA_DAYS[kind][days === 1 ? 0 : 1]} de datos${
      days < 4 ? '. Todavía son pocos: el patrón se va a ir afinando con el tiempo' : ''
    }.</p>`
  renderDayChart(typical.querySelector<HTMLElement>('#chart')!, {
    profile,
    mode: state.mode,
    capacity: station.capacity,
    bucketMinutes: profiles.bucketMinutes,
    nowBucket: bucketOf(now, profiles.bucketMinutes),
    nowValue: status && lvl !== 'off' ? available(status, state.mode) : null,
  })
}

function setActivity(show: boolean) {
  if (show && state.trip.active) endTrip()
  state.showActivity = show
  $('#activity').setAttribute('aria-pressed', String(show))
  updateCorridorLayers()
  renderLegend()
  refreshMap()
  if (show && state.selected) select(null)
  else {
    updateUrl()
    renderPanel()
  }
}

const formatInt = (n: number) => Math.round(n).toLocaleString('es-AR')

type ActivityTab = 'ahora' | 'tipico' | 'camion' | 'ciclovias'
const ACTIVITY_TABS: [ActivityTab, string][] = [
  ['ahora', 'Ahora'],
  ['tipico', 'Día típico'],
  ['camion', 'Camión'],
  ['ciclovias', 'Ciclovías'],
]
let activityTab: ActivityTab = ACTIVITY_TABS.some(([t]) => t === readPref('actividad-pestana'))
  ? (readPref('actividad-pestana') as ActivityTab)
  : 'ahora'

/** Las líneas de "dónde faltan ciclovías" solo se ven en su pestaña. */
const corridorsShown = () => state.showActivity && activityTab === 'ciclovias'

function updateCorridorLayers() {
  if (!corridorsShown()) focusCorridor(null)
  for (const id of ['corridors-casing', 'corridors'])
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', corridorsShown() ? 'visible' : 'none')
}

function renderActivity() {
  panel.classList.add('open')
  const a = state.activity
  const close = '<button class="close" aria-label="Cerrar">×</button>'
  if (!a || !a.fleet) {
    panelBody.innerHTML = `${close}<h2>Actividad</h2>
      <p class="muted">${a ? 'Todavía no hay datos suficientes.' : 'Cargando…'}</p>`
  } else {
    const now = new Date()
    const kind = dayTypeOf(now, state.holidays)
    const usual = a.typical[kind]?.inUse[bucketOf(now, a.bucketMinutes)] ?? null
    const out = state.live ? bikesOut(a.fleet, state.live.stations.values()) : null
    panelBody.innerHTML = `${close}
      <h2>Actividad</h2>
      <div class="now">
        <div class="big">≈ <strong>${out === null ? '–' : formatInt(out)}</strong> bicis en la calle ahora</div>
        <p class="muted">De una flota de ~${formatInt(a.fleet)}${
          usual !== null ? `. Un ${DAY_LABEL[kind]} a esta hora suele haber ~${formatInt(usual)}` : ''
        }.</p>
      </div>
      <div class="tabs" role="tablist" aria-label="Secciones de actividad">${ACTIVITY_TABS.map(
        ([tab, label]) =>
          `<button role="tab" id="tab-${tab}" data-tab="${tab}" aria-selected="${tab === activityTab}"
            aria-controls="activity-tab" tabindex="${tab === activityTab ? 0 : -1}">${label}</button>`,
      ).join('')}</div>
      <div id="activity-tab" role="tabpanel" aria-labelledby="tab-${activityTab}"></div>`
    const tabs = [...panelBody.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    tabs.forEach((b, i) => {
      b.onclick = () => setActivityTab(b.dataset.tab as ActivityTab)
      // Flechas para moverse entre pestañas, como pide el patrón de pestañas accesibles.
      b.onkeydown = (e) => {
        const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
        if (!step) return
        const next = tabs[(i + step + tabs.length) % tabs.length]!
        next.focus()
        setActivityTab(next.dataset.tab as ActivityTab)
      }
    })
    renderActivityTab(out)
  }
  panelBody.querySelector<HTMLButtonElement>('.close')!.onclick = () => setActivity(false)
}

function setActivityTab(tab: ActivityTab) {
  if (tab === activityTab) return
  activityTab = tab
  writePref('actividad-pestana', tab)
  panelBody.querySelectorAll<HTMLButtonElement>('[role="tab"]').forEach((b) => {
    const selected = b.dataset.tab === tab
    b.setAttribute('aria-selected', String(selected))
    b.tabIndex = selected ? 0 : -1
  })
  panelBody.querySelector('#activity-tab')?.setAttribute('aria-labelledby', `tab-${tab}`)
  updateCorridorLayers()
  renderLegend()
  const a = state.activity
  renderActivityTab(a && state.live ? bikesOut(a.fleet, state.live.stations.values()) : null)
}

/** Solo el contenido de la pestaña: cambiar de pestaña no redibuja el resto del panel. */
function renderActivityTab(out: number | null) {
  const body = panelBody.querySelector<HTMLElement>('#activity-tab')
  const a = state.activity
  if (!body || !a) return
  const now = new Date()
  const kind = dayTypeOf(now, state.holidays)
  const days = Math.max(1, Math.round(a.observedDays))
  const loading = '<p class="muted">Todavía no hay datos.</p>'
  if (activityTab === 'ahora') {
    body.innerHTML = `${rescueSection(now) || loading}
      <p class="muted">En el mapa, cada estación es más grande cuanto más se mueve, en rojo si a esta hora
        se suele vaciar y en azul si se suele llenar.</p>`
  } else if (activityTab === 'tipico') {
    const typical = a.typical[kind]
    const peak = typical ? peakBucket(typical.inUse) : null
    const lend = topStations(a, 'departures', 8)
    const take = topStations(a, 'arrivals', 8)
    const scale = Math.max(...lend.map((r) => r.perDay), ...take.map((r) => r.perDay), 1)
    body.innerHTML = `
      ${
        typical
          ? `<h3>Un ${DAY_LABEL[kind]} típico</h3>
             ${
               peak !== null
                 ? `<p>El pico es entre las <strong>${formatBucket(peak, a.bucketMinutes)}</strong> y las
                    <strong>${formatBucket(peak + 1, a.bucketMinutes)}</strong>, con ~${formatInt(
                      typical.inUse[peak]!,
                    )} bicis en la calle.</p>`
                 : ''
             }
             <div id="activity-chart"></div>`
          : ''
      }
      <p>Se hacen al menos <strong>${formatInt(a.departuresPerDay)}</strong> préstamos por día.</p>
      <h3>Dónde más se presta</h3>
      ${rankList(lend, scale)}
      <h3>Dónde más se devuelve</h3>
      ${rankList(take, scale)}
      <p class="note">Cómo se calcula: el feed oficial no publica viajes ni dónde está cada bici, así que
        comparamos cuántas bicis tiene cada estación entre una foto y la siguiente, en los últimos ${days}
        ${days === 1 ? 'día' : 'días'}. Es un mínimo: si en esos 5 minutos alguien retira y otro devuelve en la
        misma estación, no se ve. Los cambios de 6 bicis o más son del camión y no cuentan. "En la calle"
        incluye las que están en el taller.</p>`
    const chart = body.querySelector<HTMLElement>('#activity-chart')
    if (chart && typical)
      renderActivityChart(chart, {
        inUse: typical.inUse,
        departures: typical.departures,
        bucketMinutes: a.bucketMinutes,
        nowBucket: bucketOf(now, a.bucketMinutes),
        nowValue: out,
      })
  } else if (activityTab === 'camion') {
    body.innerHTML = truckSection() || loading
  } else {
    body.innerHTML = corridorSection() || loading
  }
  body.querySelectorAll<HTMLButtonElement>('button[data-id]').forEach((b) => {
    b.onclick = () => select(Number(b.dataset.id))
  })
  body.querySelectorAll<HTMLButtonElement>('button[data-corridor]').forEach((b) => {
    b.onclick = () => focusCorridor(Number(b.dataset.corridor), true)
  })
}

const SHOWN_CORRIDORS = 8
const SHOWN_RESCUES = 5
const SHOWN_TRUCKS = 6

/** En el panel de estación: a qué hora suele pasar el camión y cuándo pasó por última vez. */
function stationTruck(id: number, now: Date): string {
  const s = state.trucks?.stations[String(id)]
  if (!s) return ''
  const lines = s.patterns.map((p) => `${p.level === 'regular' ? 'Fijo' : 'A veces'}: ${patternText(p)}.`)
  const last = lastVisitText(s.recent, now)
  if (!lines.length && !last) return ''
  if (last) lines.push(`Último paso: ${last}.`)
  return `<p class="truck">🚚 <strong>Camión:</strong> ${lines.join(' ')}</p>`
}

function truckSection(): string {
  const t = state.trucks
  if (!t?.visitsPerDay) return ''
  const name = (id: number) => state.stations.find((s) => s.id === id)?.name ?? `Estación ${id}`
  const hours = busyHours(t.byHour)
  const items = truckPatterns(t).slice(0, SHOWN_TRUCKS)
  const days = t.days.habil.length + t.days.finde.length
  return `<p>Se ven ~${formatInt(t.visitsPerDay)} reposiciones por día que mueven ~${formatInt(t.bikesPerDay ?? 0)}
      bicis${hours.length ? `, sobre todo a las ${hours.join(', ').replace(/, ([^,]*)$/, ' y $1')} h` : ''}.</p>
    ${
      items.length
        ? `<ol class="rank truck-list">${items
            .map(
              ({ id, pattern }) => `<li><button data-id="${id}">
                <span class="rank-name">${escapeHtml(name(id))}<small>${escapeHtml(patternText(pattern))}</small></span>
                <span class="rank-value">${pattern.level === 'regular' ? 'fijo' : 'a veces'}</span>
              </button></li>`,
            )
            .join('')}</ol>`
        : '<p class="muted">Todavía no se ve ningún horario que se repita.</p>'
    }
    <p class="note">Cómo se calcula: el feed no dice nada del camión, pero se nota cuando una estación gana o
      pierde 6 bicis o más en 5 minutos. Los saltos que se deshacen enseguida son errores del feed y no
      cuentan. "Fijo" es en la misma franja de hora y media en al menos 3 días y en la mayoría de los
      observados (${days} ${days === 1 ? 'día' : 'días'} hasta ahora). Es un mínimo: si deja menos de 6 bicis
      no se distingue de la gente.</p>`
}

/** Qué hacer para ayudar a una estación, en una frase. */
function rescueAdvice(r: RescueItem | { need: 'bikes' | 'docks'; minutes: number }): string {
  const when = r.minutes === 0 ? rescueText(r) : `a este ritmo ${rescueText(r)}`
  return r.need === 'bikes'
    ? `${when}. Si terminás tu viaje cerca, devolvé tu bici acá.`
    : `${when}. Si salís de por acá, llevate una de esta.`
}

function rescueSection(now: Date): string {
  if (!state.activity || !state.live) return ''
  const all = rescueList(state.stations, state.live.stations, state.activity, now, state.holidays)
  const list = (need: 'bikes' | 'docks') => {
    const items = all.filter((r) => r.need === need).slice(0, SHOWN_RESCUES)
    if (!items.length) return '<p class="muted">Ninguna por ahora.</p>'
    return `<ol class="rank rescue-list">${items
      .map(
        (r) => `<li><button data-id="${r.station.id}">
          <span class="rank-name">${escapeHtml(r.station.name)}</span>
          <span class="rank-value">${
            r.minutes === 0 ? (need === 'bikes' ? 'vacía' : 'llena') : `~${r.minutes} min`
          }</span>
        </button></li>`,
      )
      .join('')}</ol>`
  }
  const score = state.rescue?.bikes
  const accuracy =
    score?.precision != null && score.baseRate
      ? ` Con los datos de ${state.rescue!.testedDays.length} ${
          state.rescue!.testedDays.length === 1 ? 'día' : 'días'
        }, cuando avisa que una estación se vacía acierta ${Math.round(score.precision * 10)} de cada 10
        veces (al azar sería ${(score.baseRate * 10).toLocaleString('es-AR', { maximumFractionDigits: 1 })}).`
      : ''
  return `<h3>🦸 Bici al rescate</h3>
    <p>Ayudá a que no falten bicis ni lugares, sin esperar al camión.</p>
    <h4>Se están quedando sin bicis: devolvé acá</h4>
    ${list('bikes')}
    <h4>Se están llenando: retirá de acá</h4>
    ${list('docks')}
    <p class="note">Cómo se calcula: las bicis de ahora más lo que suele ganar o perder la estación en la
      próxima hora (préstamos y devoluciones de los últimos días, sin el camión). El tiempo es a este ritmo.${accuracy}</p>`
}

function corridorSection(): string {
  const data = state.corridors
  if (!data?.corridors.length) return ''
  const list = data.corridors.slice(0, SHOWN_CORRIDORS)
  const scale = Math.max(...list.map((c) => c.kmPerDay), 1)
  const share = data.laneShare === null ? '' : `${Math.round(data.laneShare * 100)} %`
  return `<h3 id="corridors-title">Dónde faltan ciclovías</h3>
    <p>Calles sin ciclovía por donde pasarían más viajes, en violeta en el mapa.${
      share ? ` Hoy ~${share} de los kilómetros ya podrían ir por ciclovía.` : ''
    }</p>
    <ol class="rank corridors">${list
      .map(
        (c) => `<li><button data-corridor="${c.rank}" aria-pressed="${c.rank === focusedCorridor}">
          <span class="rank-name">${escapeHtml(c.name)}
            <small>${escapeHtml(betweenText(c.between))}</small></span>
          <span class="rank-value">~${formatInt(c.tripsPerDay)} viajes/día<small>${formatKm(c.meters)}</small></span>
          <i class="rank-bar corridor-bar" style="width:${((c.kmPerDay / scale) * 100).toFixed(1)}%"></i>
        </button></li>`,
      )
      .join('')}</ol>
    <p class="note">Cómo se estima: no hay datos públicos de viajes, así que lo que presta cada estación se
      reparte entre las demás según cuánto reciben y cuán cerca están (un viaje típico de ~${formatKm(
        data.tripLengthMeters,
      )}), y cada viaje va por el camino más corto en bici por las calles de OpenStreetMap, prefiriendo
      ciclovías si el rodeo es chico. La barra es lo recorrido por día en ese tramo. Señala candidatas, no es
      un conteo; si OpenStreetMap no tiene cargada una ciclovía, acá aparece como faltante.</p>`
}

const formatKm = (meters: number) =>
  `${(meters / 1000).toLocaleString('es-AR', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} km`

/** Resalta un corredor en el mapa (null para ninguno) y, si `fit`, lo encuadra. */
function focusCorridor(rank: number | null, fit = false) {
  if (map.getSource('corridors')) {
    if (focusedCorridor) map.setFeatureState({ source: 'corridors', id: focusedCorridor }, { focused: false })
    if (rank) map.setFeatureState({ source: 'corridors', id: rank }, { focused: true })
  }
  focusedCorridor = rank
  panelBody.querySelectorAll<HTMLButtonElement>('button[data-corridor]').forEach((b) => {
    b.setAttribute('aria-pressed', String(Number(b.dataset.corridor) === rank))
  })
  const corridor = state.corridors?.corridors.find((c) => c.rank === rank)
  if (!fit || !corridor) return
  const sheet = window.matchMedia('(max-width: 640px)').matches
  const side = sheet ? 0 : panel.getBoundingClientRect().width + 24
  const bottom = sheet ? panel.getBoundingClientRect().height + 24 : 0
  map.fitBounds(
    corridorBounds(corridor),
    sheet
      ? { padding: { top: 90, left: 30, right: 30, bottom: 30 + bottom }, maxZoom: 15.5 }
      : { padding: { top: 70, left: 60, right: 60 + side, bottom: 70 }, maxZoom: 15.5 },
  )
}

function rankList(rows: Ranked[], scale: number): string {
  const name = (id: number) => state.stations.find((s) => s.id === id)?.name ?? `Estación ${id}`
  return `<ol class="rank">${rows
    .map(
      (r) => `<li><button data-id="${r.id}">
        <span class="rank-name">${escapeHtml(name(r.id))}</span>
        <span class="rank-value">${formatInt(r.perDay)} por día</span>
        <i class="rank-bar" style="width:${((r.perDay / scale) * 100).toFixed(1)}%"></i>
      </button></li>`,
    )
    .join('')}</ol>`
}

function renderIntro() {
  const near =
    state.userLocation && state.live
      ? nearestUseful(state.userLocation, state.stations, state.live.stations, state.mode)
      : []
  panelBody.innerHTML = near.length
    ? `<h2>Cerca tuyo</h2>
       <ol class="near">${near
         .map(
           (n) => `<li><button data-id="${n.station.id}">
              <strong>${n.station.name}</strong>
              <span>${n.count} ${state.mode === 'retirar' ? 'bicis' : 'lugares'} · ${formatDistance(n.meters)}</span>
            </button></li>`,
         )
         .join('')}</ol>`
    : ''
  panelBody.querySelectorAll<HTMLButtonElement>('.near button').forEach((b) => {
    b.onclick = () => {
      select(Number(b.dataset.id))
    }
  })
  panel.classList.toggle('open', near.length > 0)
}

function renderThemeButton() {
  const dark = currentTheme() === 'dark'
  const button = $('#theme')
  button.textContent = dark ? '☀️' : '🌙'
  button.setAttribute('aria-label', dark ? 'Pasar a modo claro' : 'Pasar a modo oscuro')
  button.title = button.getAttribute('aria-label')!
}

function icon(lvl: Level): string {
  return { ok: '●', low: '▲', none: '✕', off: '–' }[lvl]
}

function setMode(mode: Mode) {
  state.mode = mode
  document.querySelectorAll<HTMLButtonElement>('.mode button').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.mode === mode))
  })
  updateUrl()
  refreshMap()
  renderPanel()
  renderLegend()
}

function renderLegend() {
  const lanesButton = () => {
    const label = showLanes ? 'Ocultar ciclovías' : 'Mostrar ciclovías'
    return `<button class="lanes-toggle" aria-pressed="${showLanes}" title="${label}">
    <i class="lane-key" aria-hidden="true"></i>Ciclovías</button>`
  }
  $('#legend').classList.toggle('activity', state.showActivity)
  if (state.showActivity) {
    const flows = FLOWS.map(
      (f) =>
        `<span><b class="dot" style="background:${FLOW_STYLE[f].color}" aria-hidden="true"></b>${FLOW_STYLE[f].label}</span>`,
    )
    const corridorKey =
      corridorsShown() && state.corridors?.corridors.length
        ? `<span><i class="corridor-key" aria-hidden="true"></i>Sin ciclovía, mucho uso estimado</span>`
        : ''
    $('#legend').innerHTML = `<span class="legend-title">A esta hora, la estación:</span>${flows.join('')}
      <span class="legend-title">Tamaño y número: cuánto se mueve (préstamos + devoluciones por día)</span>${corridorKey}${lanesButton()}`
    $('#legend').querySelector<HTMLButtonElement>('.lanes-toggle')!.onclick = toggleLanes
    return
  }
  const none = state.mode === 'retirar' ? 'Sin bicis' : 'Sin lugar'
  const levels = (
    [
      ['ok', '5', 'Disponible'],
      ['low', '2', 'Quedan 1 o 2'],
      ['none', '0', none],
      ['off', '–', 'Fuera de servicio'],
    ] as [Level, string, string][]
  ).map(
    ([l, n, t]) =>
      `<span><b class="dot${l === 'low' ? ' dark' : ''}" style="background:${LEVEL_COLOR[l]}">${n}</b>${t}</span>`,
  )
  const rescueKey = chipTargets.length
    ? `<span><i class="rescue-key" aria-hidden="true"></i>Ayudás si ${state.mode === 'retirar' ? 'retirás' : 'dejás'} ahí</span>`
    : ''
  $('#legend').innerHTML = [...levels, rescueKey, lanesButton()].join('')
  $('#legend').querySelector<HTMLButtonElement>('.lanes-toggle')!.onclick = toggleLanes
}

function toggleLanes() {
  showLanes = !showLanes
  writePref('ciclovias', showLanes ? 'si' : 'no')
  if (map.getLayer('bike-lanes'))
    map.setLayoutProperty('bike-lanes', 'visibility', showLanes ? 'visible' : 'none')
  renderLegend()
}

async function refreshLive() {
  try {
    const [live, weather] = await Promise.all([loadLive(), loadWeather()])
    state.live = live
    state.weather = weather ?? state.weather
    refreshMap()
    renderSummary()
    const typing = state.trip.active && !(state.trip.origin && state.trip.destination)
    if ((state.selected || state.trip.active || state.showActivity) && !typing) renderPanel()
  } catch (err) {
    $('#summary').innerHTML = `<span class="error">No se pudo actualizar (${(err as Error).message})</span>`
  }
}

function locate() {
  if (!navigator.geolocation) return
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const here = { lat: pos.coords.latitude, lon: pos.coords.longitude }
      if (!state.userLocation) new Marker({ color: '#257de0' }).setLngLat([here.lon, here.lat]).addTo(map)
      state.userLocation = here
      if (state.trip.active) {
        // En el planificador, "mi ubicación" es el punto de salida.
        setTripPoint('origin', { ...here, label: 'Tu ubicación' })
        return
      }
      map.flyTo({ center: [here.lon, here.lat], zoom: 15 })
      select(null)
    },
    () => alert('No pudimos obtener tu ubicación.'),
    { enableHighAccuracy: true, timeout: 10_000 },
  )
}

// ---------------------------------------------------------------------------------------------------------
// Planificador de viaje

type End = 'origin' | 'destination'

const tripMarkers: Partial<Record<End, Marker>> = {}
let tripMarked: number[] = []
/** Papel de cada estación del viaje: dónde retirás y dónde dejás. */
let tripRoles = new Map<number, Mode>()
let tripPlan: TripPlan | null = null
/** Recorrido dibujado: a pie, en bici, a pie. `routeKey` identifica para qué puntos y estaciones es. */
let routeKey = ''
let routeLegs: Leg[] | null = null
/** El tramo en bici elegido y cuánto va por ciclovía. */
let bikeChoice: BikeChoice | null = null
let lastSearch = 0

const END_TEXT: Record<End, { ask: string; set: string; letter: string }> = {
  origin: { ask: '¿De dónde salís?', set: 'Salís de', letter: 'A' },
  destination: { ask: '¿Adónde vas?', set: 'Vas a', letter: 'B' },
}

const CHANCE: Record<Chance, { level: Level; label: string }> = {
  alta: { level: 'ok', label: 'Chance alta' },
  media: { level: 'low', label: 'Chance media' },
  baja: { level: 'none', label: 'Chance baja' },
}

function cursor(): string {
  return state.trip.active ? 'crosshair' : ''
}

function startTrip() {
  if (state.showActivity) {
    state.showActivity = false
    $('#activity').setAttribute('aria-pressed', 'false')
    renderLegend()
  }
  refreshMap()
  if (state.selected) map.setFeatureState({ source: 'stations', id: state.selected }, { selected: false })
  state.selected = null
  state.trip.active = true
  $('#trip').setAttribute('aria-pressed', 'true')
  map.getCanvas().style.cursor = cursor()
  for (const kind of ['origin', 'destination'] as const) {
    const p = state.trip[kind]
    if (p) placeTripMarker(kind, p)
  }
  updateUrl()
  renderPanel()
  fitTrip()
}

function endTrip() {
  state.trip = { active: false, origin: null, destination: null }
  for (const kind of ['origin', 'destination'] as const) clearTripMarker(kind)
  markTripStations(null)
  setRoute(null)
  $('#trip').setAttribute('aria-pressed', 'false')
  map.getCanvas().style.cursor = cursor()
  updateUrl()
  renderPanel()
  refreshMap()
}

function setTripPoint(kind: End, point: TripPoint) {
  state.trip[kind] = point
  placeTripMarker(kind, point)
  updateUrl()
  renderPanel()
  if (state.trip.origin && state.trip.destination) fitTrip()
  else map.easeTo({ center: [point.lon, point.lat], zoom: Math.max(map.getZoom(), 14) })
}

/** "Cambiar": borra ese punto y vuelve a pedirlo. */
function clearTripPoint(kind: End) {
  state.trip[kind] = null
  clearTripMarker(kind)
  updateUrl()
  renderPanel()
  panelBody.querySelector<HTMLInputElement>(`form[data-kind="${kind}"] input`)?.focus()
}

function clearTripMarker(kind: End) {
  tripMarkers[kind]?.remove()
  delete tripMarkers[kind]
}

function placeTripMarker(kind: End, p: Point) {
  let marker = tripMarkers[kind]
  if (!marker) {
    // MapLibre posiciona el elemento con su propio transform: la gota rotada va adentro.
    const el = document.createElement('div')
    el.className = 'trip-marker'
    const pin = el.appendChild(document.createElement('span'))
    pin.className = `pin pin-${kind === 'origin' ? 'a' : 'b'}`
    pin.dataset.letter = END_TEXT[kind].letter
    el.title = kind === 'origin' ? 'Salida (arrastrá para mover)' : 'Llegada (arrastrá para mover)'
    marker = new Marker({ element: el, draggable: true, anchor: 'bottom' })
    marker.on('dragend', () => {
      const { lat, lng } = marker!.getLngLat()
      state.trip[kind] = { lat, lon: lng, label: 'Punto en el mapa' }
      updateUrl()
      renderPanel()
    })
    tripMarkers[kind] = marker.setLngLat([p.lon, p.lat]).addTo(map)
    return
  }
  marker.setLngLat([p.lon, p.lat])
}

/** Encuadra salida, llegada y las estaciones recomendadas, dejando lugar para el panel. */
function fitTrip() {
  const { origin, destination } = state.trip
  if (!origin || !destination) return
  const points: Point[] = [origin, destination]
  for (const o of [tripPlan?.pickup[0], tripPlan?.dropoff[0]]) if (o) points.push(o.station)
  const lats = points.map((p) => p.lat)
  const lons = points.map((p) => p.lon)
  const sheet = window.matchMedia('(max-width: 640px)').matches
  const side = sheet ? 0 : panel.getBoundingClientRect().width + 24
  const bottom = sheet ? panel.getBoundingClientRect().height + 24 : 0
  map.fitBounds(
    [
      [Math.min(...lons), Math.min(...lats)],
      [Math.max(...lons), Math.max(...lats)],
    ],
    sheet
      ? { padding: { top: 90, left: 30, right: 30, bottom: 30 + bottom }, maxZoom: 15.5 } // arriba va la leyenda
      : { padding: { top: 70, left: 60, right: 60 + side, bottom: 70 }, maxZoom: 15.5 },
  )
}

function markTripStations(plan: TripPlan | null) {
  const pickup = plan?.pickup[0]?.station.id
  const dropoff = plan?.dropoff[0]?.station.id
  tripRoles = new Map()
  if (dropoff !== undefined) tripRoles.set(dropoff, 'dejar')
  if (pickup !== undefined) tripRoles.set(pickup, 'retirar') // si es la misma estación, manda el retiro
  const ids = [...tripRoles.keys()]
  const layers = Boolean(map.getSource('stations'))
  if (layers) for (const id of tripMarked) map.setFeatureState({ source: 'stations', id }, { trip: false })
  tripMarked = ids
  if (layers) for (const id of ids) map.setFeatureState({ source: 'stations', id }, { trip: true })
  refreshMap()
}

/** Pide el recorrido por calles del plan (si cambió) y lo dibuja; con `null` lo borra. */
function setRoute(plan: TripPlan | null) {
  const { origin, destination } = state.trip
  const [p, d] = [plan?.pickup[0], plan?.dropoff[0]]
  if (!origin || !destination || !p || !d) {
    routeKey = ''
    routeLegs = null
    bikeChoice = null
    ;(map.getSource('trip-route') as GeoJSONSource | undefined)?.setData(routeGeoJSON([]))
    return
  }
  const key = JSON.stringify([formatPoint(origin), p.station.id, d.station.id, formatPoint(destination)])
  if (key === routeKey) return
  routeKey = key
  routeLegs = null
  bikeChoice = null
  ;(map.getSource('trip-route') as GeoJSONSource | undefined)?.setData(routeGeoJSON([]))
  Promise.all([
    fetchLeg('foot', origin, p.station),
    fetchBike(p.station, d.station, laneIndex),
    fetchLeg('foot', d.station, destination),
  ]).then(([walkIn, bike, walkOut]) => {
    if (routeKey !== key) return // mientras tanto cambió el viaje
    const legs = [walkIn, bike.leg, walkOut]
    routeLegs = legs
    bikeChoice = bike
    ;(map.getSource('trip-route') as GeoJSONSource | undefined)?.setData(routeGeoJSON(legs))
    // Vuelve a dibujar el panel con los tiempos por calles, sin perder el desplazamiento. Usa el plan que
    // ya está (no lo recalcula), así la llegada del recorrido nunca dispara otro pedido.
    const scroll = panel.scrollTop
    renderTrip(true)
    panel.scrollTop = scroll
  })
}

function endsBlock(): string {
  const { origin } = state.trip
  const firstMissing = (['origin', 'destination'] as const).find((k) => !state.trip[k])
  return `<ol class="steps">${(['origin', 'destination'] as const)
    .map((kind) => {
      const point = state.trip[kind]
      const text = END_TEXT[kind]
      const pin = `<span class="pin pin-${kind === 'origin' ? 'a' : 'b'}" data-letter="${text.letter}" aria-hidden="true"></span>`
      if (point)
        return `<li class="done">${pin}<div class="end">
          <span class="muted">${text.set}</span> <strong>${escapeHtml(point.label)}</strong>
          <button class="link inline" data-change="${kind}">Cambiar</button></div></li>`
      return `<li class="${kind === firstMissing ? 'current' : ''}">${pin}<div class="end">
          <label for="q-${kind}"><strong>${text.ask}</strong></label>
          <form class="search" data-kind="${kind}" role="search">
            <input id="q-${kind}" type="search" name="q" placeholder="Dirección o lugar" autocomplete="off" />
            <button type="submit">Buscar</button>
          </form>
          <ul class="places" data-kind="${kind}" aria-live="polite"></ul>
          <span class="muted small">${
            kind === 'origin' && !origin
              ? `<button class="link inline" id="trip-here">📍 Usar mi ubicación</button> o tocá en el mapa`
              : 'o tocá en el mapa'
          }</span></div></li>`
    })
    .join('')}</ol>`
}

/** `reuse`: dibujar con el plan ya calculado (cuando llega el recorrido), sin recalcularlo. */
function renderTrip(reuse = false) {
  panel.classList.add('open')
  const { origin, destination } = state.trip
  const close = `<button class="close" aria-label="Salir del planificador">×</button>`
  const previous = tripPlan
  tripPlan = null

  if (!origin || !destination) {
    markTripStations(null)
    setRoute(null)
    panelBody.innerHTML = `${close}<h2>Planear viaje</h2>${endsBlock()}
      <p class="note">Te decimos en qué estación conviene retirar y en cuál vas a tener más chances de
      encontrar lugar para dejarla cuando llegues.</p>`
  } else if (!state.live) {
    panelBody.innerHTML = `${close}<h2>Tu viaje</h2>${endsBlock()}<p class="muted">Cargando el estado de las estaciones…</p>`
  } else {
    const plan =
      reuse && previous
        ? previous
        : planTrip({
            origin,
            destination,
            stations: state.stations,
            statuses: state.live.stations,
            profiles: state.profiles,
            holidays: state.holidays,
            now: new Date(),
          })
    tripPlan = plan
    if (!reuse) setRoute(plan)
    panelBody.innerHTML = `${close}<h2>Tu viaje</h2>${endsBlock()}${tripResults(plan)}`
    markTripStations(plan)
  }

  panelBody.querySelector<HTMLButtonElement>('.close')!.onclick = endTrip
  const here = panelBody.querySelector<HTMLButtonElement>('#trip-here')
  if (here) here.onclick = locate
  const reset = panelBody.querySelector<HTMLButtonElement>('#trip-reset')
  if (reset)
    reset.onclick = () => {
      endTrip()
      startTrip()
    }
  panelBody.querySelectorAll<HTMLButtonElement>('[data-change]').forEach((b) => {
    b.onclick = () => clearTripPoint(b.dataset.change as End)
  })
  panelBody.querySelectorAll<HTMLFormElement>('form.search').forEach((form) => {
    form.onsubmit = (e) => {
      e.preventDefault()
      void search(form.dataset.kind as End, new FormData(form).get('q') as string)
    }
  })
  panelBody.querySelectorAll<HTMLButtonElement>('.options button').forEach((b) => {
    b.onclick = () => {
      const s = state.stations.find((x) => x.id === Number(b.dataset.id))
      if (s) map.easeTo({ center: [s.lon, s.lat], zoom: Math.max(map.getZoom(), 15) })
    }
  })
}

async function search(kind: End, query: string) {
  const list = panelBody.querySelector<HTMLUListElement>(`.places[data-kind="${kind}"]`)
  if (!list || !query.trim()) return
  list.innerHTML = `<li class="muted">Buscando…</li>`
  // El servidor público de Nominatim pide como mucho una búsqueda por segundo.
  const wait = lastSearch + 1100 - Date.now()
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
  lastSearch = Date.now()
  let places: Place[]
  try {
    places = await searchPlaces(query)
  } catch {
    list.innerHTML = `<li class="muted">No pudimos buscar ahora. Tocá en el mapa para marcar el punto.</li>`
    return
  }
  if (!places.length) {
    list.innerHTML = `<li class="muted">No lo encontramos en Rosario. Probá con un lugar conocido o la calle
      sola, o tocá en el mapa.</li>`
    return
  }
  list.innerHTML = places
    .map(
      (p, i) =>
        `<li><button data-i="${i}"><strong>${escapeHtml(p.label)}</strong>${
          p.detail ? `<span class="muted">${escapeHtml(p.detail)}</span>` : ''
        }</button></li>`,
    )
    .join('')
  list.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
    b.onclick = () => {
      const p = places[Number(b.dataset.i)]
      setTripPoint(kind, { lat: p.lat, lon: p.lon, label: p.label })
    }
  })
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

function tripResults(plan: TripPlan): string {
  const estimate = totalMinutes(plan)
  if (!plan.pickup.length || !plan.dropoff.length || estimate === null) {
    return `<p>No encontramos estaciones funcionando cerca. Probá con otros puntos.</p>${tripFooter()}`
  }
  const [p, d] = [plan.pickup[0], plan.dropoff[0]]
  // Con el recorrido por calles, los tiempos salen de ahí; mientras tanto, de la estimación en línea recta.
  const legs = routeLegs
  const walkMin = legs ? legs[0].minutes + legs[2].minutes : p.walkMinutes + d.walkMinutes
  const rideMin = legs ? legs[1].minutes : plan.rideMinutes!
  const total = walkMin + rideMin
  const km = legs?.[1].routed ? `, ${formatDistance(legs[1].meters)} por calles` : ''
  const walkInstead =
    p.station.id === d.station.id || plan.directWalkMinutes <= total + 2
      ? `<p class="hint">Caminando directo son unos ${Math.round(plan.directWalkMinutes)} min: para este viaje capaz no conviene la bici.</p>`
      : ''
  return `
    <p class="trip-total">Unos <strong>${Math.max(1, Math.round(total))} min</strong> puerta a puerta
      <span class="muted">(${Math.round(walkMin)} caminando y ${Math.max(1, Math.round(rideMin))} en bici${km})</span>.</p>
    ${lanesNote()}
    ${walkInstead}
    <h3>Dónde retirar</h3>
    <ol class="options">${plan.pickup.map((o, i) => optionItem(o, 'retirar', i, legs?.[0])).join('')}</ol>
    <h3>Dónde dejarla</h3>
    <ol class="options">${plan.dropoff.map((o, i) => optionItem(o, 'dejar', i, legs?.[2])).join('')}</ol>
    ${tripFooter()}`
}

/** Cuánto del tramo en bici va por ciclovía y, si se eligió un rodeo, por qué. */
function lanesNote(): string {
  const choice = bikeChoice
  if (!choice || !choice.leg.routed || !laneIndex) return ''
  if (choice.laneMeters < 100)
    return `<p class="lanes-note muted">El tramo en bici casi no tiene ciclovía.</p>`
  const share = Math.round((100 * choice.laneMeters) / choice.leg.meters)
  const extra = Math.round(choice.leg.minutes - choice.fastestMinutes)
  const gain = choice.laneMeters - choice.fastestLaneMeters
  const detour =
    gain >= 100
      ? ` Elegimos un camino ${extra >= 1 ? `${extra} min más largo` : 'casi igual de rápido'} que el más directo,
        con ${formatDistance(gain)} más de ciclovía.`
      : ''
  return `<p class="lanes-note"><i class="lane-key" aria-hidden="true"></i><strong>${formatDistance(
    choice.laneMeters,
  )}</strong> por ciclovía (${share} % del tramo en bici).${detour}</p>`
}

function tripFooter(): string {
  return `<p class="note">En el mapa: <span class="route-key bike" aria-hidden="true"></span>en bici,
    <span class="route-key walk" aria-hidden="true"></span>a pie. Estimamos con el estado actual y cómo suele
    cambiar cada estación a esa hora${
      state.profiles ? '' : ' (todavía sin historial: por ahora solo el estado actual)'
    }. Arrastrá A o B para ajustar.</p>
    <button class="link" id="trip-reset">Nuevo viaje</button>`
}

/** `walkLeg`: el tramo a pie por calles de la opción recomendada, si ya llegó. */
function optionItem(o: TripOption, mode: Mode, index: number, walkLeg?: Leg): string {
  const chance = CHANCE[o.chance]
  const unit = mode === 'retirar' ? ['bici', 'bicis'] : ['lugar', 'lugares']
  const plural = (n: number) => `${n} ${unit[n === 1 ? 0 : 1]}`
  const expected = Math.round(o.expected)
  const minutes = index === 0 && walkLeg ? walkLeg.minutes : o.walkMinutes
  const walk = `${Math.max(1, Math.round(minutes))} min a pie`
  const when = formatClock(o.arrival)
  const forecast = expected === o.current ? '' : ` · ~${plural(expected)} a las ${when}`
  const details =
    mode === 'retirar'
      ? `${walk} · ${plural(o.current)} ahora${forecast}`
      : `Llegás ${when} · ${plural(o.current)} ahora${expected === o.current ? '' : `, ~${expected} al llegar`} · ${walk} hasta B`
  const usual =
    o.share !== null && o.share >= 0.2
      ? `<span class="muted">Suele estar ${mode === 'retirar' ? 'vacía' : 'llena'} a esa hora (${Math.round(o.share * 100)} % del tiempo)</span>`
      : ''
  return `<li><button data-id="${o.station.id}">
      <span class="option-head">
        ${index === 0 ? '<span class="pick">Recomendada</span>' : ''}
        <span class="badge" style="--c:${LEVEL_COLOR[chance.level]}">${icon(chance.level)} ${chance.label}</span>
      </span>
      <strong>${o.station.name}</strong>
      <span class="muted">${details}</span>
      ${usual}
    </button></li>`
}

async function start() {
  document.querySelectorAll<HTMLButtonElement>('.mode button').forEach((b) => {
    b.onclick = () => setMode(b.dataset.mode as Mode)
  })
  $('#locate').onclick = locate
  $('#theme').onclick = theme.toggle
  $('#trip').onclick = () => (state.trip.active ? endTrip() : startTrip())
  $('#activity').onclick = () => setActivity(!state.showActivity)
  $('#rescue-chip-next').onclick = nextRescue
  $('#rescue-chip-close').onclick = () => {
    chipClosed = true
    $('#rescue-chip').hidden = true
  }
  $('#activity').setAttribute('aria-pressed', String(state.showActivity))
  renderThemeButton()
  renderLegend()
  setMode(state.mode)

  const [stations, live, profiles, holidays, weather] = await Promise.all([
    loadStations(),
    loadLive(),
    loadProfiles(),
    loadHolidays(),
    loadWeather(),
  ])
  state.weather = weather
  state.stations = stations
  state.live = live
  state.profiles = profiles
  state.holidays = holidays
  renderSummary()

  // Los eventos por capa quedan registrados en el mapa, así que sobreviven a los cambios de estilo.
  map.on('click', 'stations-circle', (e: MapLayerMouseEvent) => {
    if (state.trip.active) return // lo resuelve el clic general del planificador
    const id = Number(e.features?.[0]?.properties?.id)
    if (id) select(id)
  })
  map.on('click', (e) => {
    if (!state.trip.active) return
    // Un toque sobre una estación usa su ubicación exacta; si no, el punto tocado.
    const hit = map.getLayer('stations-circle')
      ? map.queryRenderedFeatures(e.point, { layers: ['stations-circle'] })[0]
      : undefined
    const station = hit && state.stations.find((s) => s.id === Number(hit.properties?.id))
    const point = station
      ? { lat: station.lat, lon: station.lon, label: `Estación ${station.name}` }
      : { lat: e.lngLat.lat, lon: e.lngLat.lng, label: 'Punto en el mapa' }
    setTripPoint(state.trip.origin ? 'destination' : 'origin', point)
  })
  map.on('mouseenter', 'stations-circle', () => (map.getCanvas().style.cursor = 'pointer'))
  map.on('mouseleave', 'stations-circle', () => (map.getCanvas().style.cursor = cursor()))
  refreshMap() // si las capas ya estaban (el estilo cargó antes que los datos), ahora se llenan
  // Las ciclovías llegan después de lo principal y no lo frenan; si faltan, el mapa sigue igual.
  void loadBikeLanes().then((lanes) => {
    bikeLanes = lanes
    if (!lanes) return
    laneIndex = buildIndex(lanes as BikeLanes)
    ;(map.getSource('bike-lanes') as GeoJSONSource | undefined)?.setData(lanes)
    // Un viaje que ya tenía recorrido se vuelve a pedir una vez, ahora prefiriendo ciclovías.
    if (state.trip.active && routeKey) {
      routeKey = ''
      setRoute(tripPlan)
    }
  })
  // La actividad también llega aparte: solo hace falta para su vista y una línea del panel de estación.
  // Junto con lo que aciertan los avisos de "Bici al rescate", así el panel se dibuja una vez.
  void Promise.all([loadActivity(), loadRescue(), loadTrucks()]).then(([activity, rescue, trucks]) => {
    state.activity = activity
    state.rescue = rescue
    state.trucks = trucks
    refreshMap()
    if (state.showActivity || state.selected) renderPanel()
  })
  // Dónde faltan ciclovías: solo para la vista de actividad.
  void loadCorridors().then((corridors) => {
    state.corridors = corridors
    if (!corridors) return
    ;(map.getSource('corridors') as GeoJSONSource | undefined)?.setData(corridorsGeoJSON(corridors))
    if (state.showActivity) {
      renderLegend()
      if (!state.selected) renderPanel()
    }
  })
  if (state.trip.active) startTrip()
  else if (state.selected) select(state.selected)
  else if (state.showActivity) renderPanel()

  setInterval(refreshLive, REFRESH_MS)
}

start().catch((err) => {
  $('#summary').innerHTML =
    `<span class="error">No se pudieron cargar los datos (${(err as Error).message}).</span>`
})
