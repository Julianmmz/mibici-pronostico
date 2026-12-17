/**
 * "Cómo se mueve Rosario": la página de análisis. Un informe que se lee de arriba abajo (día típico,
 * estaciones que se vacían y se llenan, camión, dónde faltan ciclovías), separado del mapa de uso diario.
 */
import 'maplibre-gl/dist/maplibre-gl.css'
import './style.css'
import type { FeatureCollection } from 'geojson'
import {
  Map as MapLibre,
  NavigationControl,
  Popup,
  setWorkerUrl,
  type ExpressionSpecification,
  type GeoJSONSource,
  type MapLayerMouseEvent,
} from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { bikesOut, FLOWS, stationFlows, topStations, type Activity } from './activity'
import { renderActivityChart } from './chart'
import { corridorBounds, corridorsGeoJSON, type Corridors } from './corridors'
import {
  loadActivity,
  loadBikeLanes,
  loadCorridors,
  loadHolidays,
  loadLive,
  loadRescue,
  loadStations,
  loadTrucks,
  type DayType,
  type LiveState,
  type Station,
} from './data'
import { argentinaTime, bucketOf, dayTypeOf } from './logic'
import {
  corridorList,
  hourLabel,
  peakText,
  rankList,
  rescueAccuracy,
  truckList,
  truckSummary,
} from './report'
import { currentTheme, initTheme, type Theme } from './theme'
import {
  CORRIDOR_COLOR,
  DAY_LABEL,
  escapeHtml,
  FLOW_STYLE,
  formatInt,
  formatKm,
  laneLayer,
  MAP_STYLE,
  NO_FLOW,
  RING,
  renderThemeButton,
  ROSARIO,
  stationLink,
} from './ui'

const SHOWN_RANKS = 8
const SHOWN_TRUCKS = 6
const SHOWN_CORRIDORS = 8

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T

setWorkerUrl(workerUrl)

const now = new Date()
const state = {
  stations: [] as Station[],
  live: null as LiveState | null,
  activity: null as Activity | null,
  corridors: null as Corridors | null,
  bikeLanes: null as FeatureCollection | null,
  today: 'habil' as DayType,
  kind: 'habil' as DayType,
  hour: Math.floor(argentinaTime(now).minutes / 60),
  focused: null as number | null,
}

const nameOf = (id: number) => state.stations.find((s) => s.id === id)?.name ?? `Estación ${id}`

// Mapas dentro de una página que se desplaza: la rueda (o un dedo) mueve la página, no el mapa.
const COOPERATIVE = {
  'CooperativeGesturesHandler.WindowsHelpText': 'Usá Ctrl + rueda para hacer zoom en el mapa',
  'CooperativeGesturesHandler.MacHelpText': 'Usá ⌘ + rueda para hacer zoom en el mapa',
  'CooperativeGesturesHandler.MobileHelpText': 'Usá dos dedos para mover el mapa',
}

function newMap(container: string, onStyle: () => void): MapLibre {
  const map = new MapLibre({
    container,
    style: MAP_STYLE[currentTheme()],
    center: ROSARIO,
    zoom: 12.3,
    cooperativeGestures: true,
    locale: COOPERATIVE,
    attributionControl: { compact: true },
  })
  map.addControl(new NavigationControl({ showCompass: false }), 'top-right')
  map.on('style.load', onStyle)
  return map
}

const flowMap = newMap('flow-map', addFlowLayers)
const corridorMap = newMap('corridor-map', addCorridorLayers)

const theme = initTheme((t) => {
  renderThemeButton($('#theme'), t)
  flowMap.setStyle(MAP_STYLE[t])
  corridorMap.setStyle(MAP_STYLE[t])
})

// --- Estaciones que se vacían y se llenan ---

function flowGeoJSON(): FeatureCollection {
  const flows = state.activity ? stationFlows(state.activity, state.kind, state.hour) : new Map()
  return {
    type: 'FeatureCollection',
    features: state.stations.map((s) => {
      const f = flows.get(s.id)
      const style = f?.flow ? FLOW_STYLE[f.flow as keyof typeof FLOW_STYLE] : NO_FLOW
      return {
        type: 'Feature',
        id: s.id,
        geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
        properties: {
          id: s.id,
          color: style.color,
          ink: style.ink,
          size: f?.size ?? 0.6,
          label: f ? String(Math.round(f.moves)) : '–',
        },
      }
    }),
  }
}

function addFlowLayers() {
  if (flowMap.getSource('stations')) return
  flowMap.addSource('stations', { type: 'geojson', data: flowGeoJSON() })
  const size: ExpressionSpecification = ['get', 'size']
  flowMap.addLayer({
    id: 'stations-circle',
    type: 'circle',
    source: 'stations',
    layout: { 'circle-sort-key': ['-', 0, size] },
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, ['*', 6, size], 14, ['*', 12, size]],
      'circle-color': ['get', 'color'],
      'circle-stroke-color': RING[currentTheme()].normal,
      'circle-stroke-width': 1.5,
    },
  })
  flowMap.addLayer({
    id: 'stations-label',
    type: 'symbol',
    source: 'stations',
    minzoom: 12.5,
    layout: {
      'text-field': ['get', 'label'],
      'text-font': ['Noto Sans Bold'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 12.5, 9, 16, 13],
      'text-allow-overlap': true,
      'symbol-sort-key': ['-', 0, size],
    },
    paint: { 'text-color': ['get', 'ink'] },
  })
}

let popup: Popup | null = null

function showStation(e: MapLayerMouseEvent) {
  const id = Number(e.features?.[0]?.properties?.id)
  const s = state.stations.find((x) => x.id === id)
  const a = state.activity?.stations[String(id)]
  if (!s) return
  const net = a?.net?.[state.kind]?.[state.hour]
  const balance =
    net == null
      ? 'Sin datos a esta hora.'
      : Math.abs(net) < 1
        ? 'A esta hora suele estar pareja.'
        : `A esta hora suele ${net < 0 ? 'perder' : 'ganar'} ~${formatInt(Math.abs(net))} bicis por hora.`
  popup?.remove()
  popup = new Popup({ maxWidth: '260px' })
    .setLngLat([s.lon, s.lat])
    .setHTML(
      `<strong>${escapeHtml(s.name)}</strong><br>${
        a ? `Presta ≈ ${formatInt(a.departures)} y recibe ≈ ${formatInt(a.arrivals)} por día.<br>` : ''
      }${balance}<br><a href="${stationLink(id)}">Ver cómo está ahora →</a>`,
    )
    .addTo(flowMap)
}

flowMap.on('click', 'stations-circle', showStation)
flowMap.on('mouseenter', 'stations-circle', () => (flowMap.getCanvas().style.cursor = 'pointer'))
flowMap.on('mouseleave', 'stations-circle', () => (flowMap.getCanvas().style.cursor = ''))

function updateFlowMap() {
  ;(flowMap.getSource('stations') as GeoJSONSource | undefined)?.setData(flowGeoJSON())
  popup?.remove()
  // Con pocos días de historial puede no haber datos de ese tipo de día a esa hora: decirlo.
  const any = Object.values(state.activity?.stations ?? {}).some(
    (s) => s.net?.[state.kind]?.[state.hour] != null,
  )
  const note = $('#flow-empty')
  note.hidden = !state.activity || any
  note.textContent = `Todavía no hay datos de un ${DAY_LABEL[state.kind]} a las ${hourLabel(state.hour)}: las estaciones se ven en gris.`
}

function renderFlowLegend() {
  const items = FLOWS.map(
    (f) =>
      `<span><b class="dot" style="background:${FLOW_STYLE[f].color}" aria-hidden="true"></b>${FLOW_STYLE[f].label}</span>`,
  )
  $('#flow-legend').innerHTML = `${items.join('')}
    <span class="muted">Tamaño y número: préstamos + devoluciones por día</span>`
}

// --- Dónde faltan ciclovías ---

function addCorridorLayers() {
  if (corridorMap.getSource('corridors')) return
  const t: Theme = currentTheme()
  corridorMap.addSource('bike-lanes', {
    type: 'geojson',
    data: state.bikeLanes ?? { type: 'FeatureCollection', features: [] },
  })
  corridorMap.addLayer(laneLayer(t))
  corridorMap.addSource('corridors', { type: 'geojson', data: corridorsGeoJSON(state.corridors) })
  const focused: ExpressionSpecification = ['boolean', ['feature-state', 'focused'], false]
  const weight: ExpressionSpecification = ['get', 'weight']
  corridorMap.addLayer({
    id: 'corridors-casing',
    type: 'line',
    source: 'corridors',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': RING[t].normal,
      'line-width': [
        'interpolate',
        ['linear'],
        ['zoom'],
        12,
        ['+', ['*', 4, weight], ['case', focused, 4, 2]],
        16,
        ['+', ['*', 9, weight], ['case', focused, 6, 3]],
      ],
    },
  })
  corridorMap.addLayer({
    id: 'corridors',
    type: 'line',
    source: 'corridors',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': CORRIDOR_COLOR[t],
      'line-width': [
        'interpolate',
        ['linear'],
        ['zoom'],
        12,
        ['+', ['*', 4, weight], ['case', focused, 2, 0]],
        16,
        ['+', ['*', 9, weight], ['case', focused, 3, 0]],
      ],
    },
  })
  if (state.focused)
    corridorMap.setFeatureState({ source: 'corridors', id: state.focused }, { focused: true })
}

/** Resalta un corredor en el mapa y en la lista, y lo encuadra. */
function focusCorridor(rank: number) {
  if (corridorMap.getSource('corridors')) {
    if (state.focused)
      corridorMap.setFeatureState({ source: 'corridors', id: state.focused }, { focused: false })
    corridorMap.setFeatureState({ source: 'corridors', id: rank }, { focused: true })
  }
  state.focused = rank
  document.querySelectorAll<HTMLButtonElement>('button[data-corridor]').forEach((b) => {
    b.setAttribute('aria-pressed', String(Number(b.dataset.corridor) === rank))
  })
  const corridor = state.corridors?.corridors.find((c) => c.rank === rank)
  if (corridor) corridorMap.fitBounds(corridorBounds(corridor), { padding: 50, maxZoom: 15.5 })
}

corridorMap.on('click', 'corridors', (e) => {
  const rank = Number(e.features?.[0]?.id)
  if (rank) focusCorridor(rank)
})
corridorMap.on('mouseenter', 'corridors', () => (corridorMap.getCanvas().style.cursor = 'pointer'))
corridorMap.on('mouseleave', 'corridors', () => (corridorMap.getCanvas().style.cursor = ''))

function renderCorridors() {
  const data = state.corridors
  const box = $('#corridors')
  if (!data?.corridors.length) {
    box.innerHTML = '<p class="muted">Todavía no hay datos.</p>'
    return
  }
  const share = data.laneShare === null ? null : Math.round(data.laneShare * 100)
  $('#corridor-intro').innerHTML = `Calles sin ciclovía por donde pasarían más viajes, en violeta.${
    share === null ? '' : ` Hoy ~${share} % de los kilómetros ya podrían ir por ciclovía.`
  } Tocá una calle de la lista para verla en el mapa.`
  box.innerHTML = `${corridorList(data, SHOWN_CORRIDORS, state.focused)}
    <p class="note">Cómo se estima: no hay datos públicos de viajes, así que lo que presta cada estación se
      reparte entre las demás según cuánto reciben y cuán cerca están (un viaje típico de ~${formatKm(
        data.tripLengthMeters,
      )}), y cada viaje va por el camino más corto en bici por las calles de OpenStreetMap, prefiriendo
      ciclovías si el rodeo es chico. La barra es lo recorrido por día en ese tramo. Señala candidatas, no es
      un conteo; si OpenStreetMap no tiene cargada una ciclovía, acá aparece como faltante.</p>`
  box.querySelectorAll<HTMLButtonElement>('button[data-corridor]').forEach((b) => {
    b.onclick = () => focusCorridor(Number(b.dataset.corridor))
  })
}

// --- Texto ---

function renderStats() {
  const a = state.activity
  if (!a?.fleet) {
    $('#stats').innerHTML =
      `<p class="muted">${a ? 'Todavía no hay datos suficientes.' : 'Cargando datos…'}</p>`
    return
  }
  const out = state.live ? bikesOut(a.fleet, state.live.stations.values()) : null
  const usual = a.typical[state.today]?.inUse[bucketOf(now, a.bucketMinutes)] ?? null
  const tile = (value: string, label: string, sub = '') =>
    `<div class="stat"><strong>${value}</strong><span>${label}</span>${sub ? `<small>${sub}</small>` : ''}</div>`
  $('#stats').innerHTML = [
    tile(
      out === null ? '–' : `≈ ${formatInt(out)}`,
      'bicis en la calle ahora',
      usual === null ? '' : `un ${DAY_LABEL[state.today]} a esta hora, ~${formatInt(usual)}`,
    ),
    tile(`${formatInt(a.departuresPerDay)}`, 'préstamos por día', 'como mínimo'),
    tile(`~${formatInt(a.fleet)}`, 'bicis en la flota'),
  ].join('')
}

function renderDay() {
  const a = state.activity
  if (!a) return
  document.querySelectorAll<HTMLButtonElement>('[data-kind]').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.kind === state.kind))
  })
  $('#dia-title').textContent = `Un ${DAY_LABEL[state.kind]} típico`
  const typical = a.typical[state.kind]
  const chart = $('#activity-chart')
  if (!typical) {
    $('#peak').innerHTML = `<span class="muted">Todavía no hay datos de un ${DAY_LABEL[state.kind]}.</span>`
    chart.innerHTML = ''
  } else {
    $('#peak').innerHTML = peakText(a, state.kind)
    const today = state.kind === state.today
    renderActivityChart(chart, {
      inUse: typical.inUse,
      departures: typical.departures,
      bucketMinutes: a.bucketMinutes,
      nowBucket: today ? bucketOf(now, a.bucketMinutes) : null,
      nowValue: today && state.live ? bikesOut(a.fleet, state.live.stations.values()) : null,
    })
  }
  const days = a.days[state.kind] ?? 0
  $('#activity-note').innerHTML = `Basado en ${days} ${days === 1 ? 'día' : 'días'} de datos de este tipo.
    Cómo se calcula: comparamos cuántas bicis tiene cada estación entre una foto y la siguiente. Es un
    mínimo: si en esos 5 minutos alguien retira y otro devuelve en la misma estación, no se ve. Los cambios
    de 6 bicis o más son del camión y no cuentan. "En la calle" incluye las que están en el taller.`
}

function renderRanks() {
  const a = state.activity
  if (!a) return
  const lend = topStations(a, 'departures', SHOWN_RANKS)
  const take = topStations(a, 'arrivals', SHOWN_RANKS)
  const scale = Math.max(...lend.map((r) => r.perDay), ...take.map((r) => r.perDay), 1)
  $('#lend').innerHTML = rankList(lend, nameOf, scale)
  $('#take').innerHTML = rankList(take, nameOf, scale)
}

function renderHour() {
  $('#hour-label').textContent = hourLabel(state.hour)
  $<HTMLInputElement>('#hour').value = String(state.hour)
}

function setKind(kind: DayType) {
  state.kind = kind
  renderDay()
  updateFlowMap()
}

async function start() {
  renderThemeButton($('#theme'), currentTheme())
  $('#theme').onclick = theme.toggle
  renderHour()
  renderFlowLegend()
  $<HTMLInputElement>('#hour').oninput = (e) => {
    state.hour = Number((e.target as HTMLInputElement).value)
    renderHour()
    updateFlowMap()
  }
  document.querySelectorAll<HTMLButtonElement>('[data-kind]').forEach((b) => {
    b.onclick = () => setKind(b.dataset.kind as DayType)
  })

  const [stations, holidays, activity] = await Promise.all([
    loadStations(),
    loadHolidays().catch(() => new Map<string, string>()),
    loadActivity(),
  ])
  state.stations = stations
  state.activity = activity
  state.today = state.kind = dayTypeOf(now, holidays)
  renderStats()
  renderDay()
  renderRanks()
  updateFlowMap()

  // Lo demás llega aparte: cada sección se completa cuando llega lo suyo.
  void loadLive()
    .then((live) => {
      state.live = live
      renderStats()
      renderDay()
    })
    .catch(() => undefined)
  void loadTrucks().then((t) => {
    $('#truck').innerHTML = t?.visitsPerDay
      ? `<p>${truckSummary(t)}</p>
         <h3>Horarios que se repiten</h3>
         ${truckList(t, nameOf, SHOWN_TRUCKS)}
         <p class="note">Cómo se calcula: el feed no dice nada del camión, pero se nota cuando una estación gana
           o pierde 6 bicis o más en 5 minutos. Los saltos que se deshacen enseguida son errores del feed y no
           cuentan. "Fijo" es en la misma franja de hora y media en al menos 3 días y en la mayoría de los
           observados (${t.days.habil.length + t.days.finde.length} días hasta ahora). Es un mínimo: si deja
           menos de 6 bicis no se distingue de la gente.</p>`
      : '<p class="muted">Todavía no hay datos.</p>'
  })
  void loadCorridors().then((corridors) => {
    state.corridors = corridors
    ;(corridorMap.getSource('corridors') as GeoJSONSource | undefined)?.setData(corridorsGeoJSON(corridors))
    renderCorridors()
  })
  void loadBikeLanes().then((lanes) => {
    state.bikeLanes = lanes
    if (lanes) (corridorMap.getSource('bike-lanes') as GeoJSONSource | undefined)?.setData(lanes)
  })
  void loadRescue().then((report) => {
    $('#rescue-accuracy').textContent = rescueAccuracy(report)
  })
}

start().catch((err: Error) => {
  $('#stats').innerHTML = `<p class="error">No se pudieron cargar los datos (${escapeHtml(err.message)}).</p>`
})
