/**
 * Textos de "Cómo se mueve Rosario" (la página de análisis): funciones puras que arman HTML a partir de
 * los datos derivados, así se pueden probar sin navegador.
 */
import { peakBucket, type Activity, type Ranked } from './activity'
import { betweenText, type Corridors } from './corridors'
import type { DayType } from './data'
import { formatBucket } from './logic'
import type { RescueReport } from './rescue'
import { busyHours, patternText, truckPatterns, type TruckReport } from './truck'
import { DAY_LABEL, escapeHtml, formatInt, formatKm, stationLink } from './ui'

export type NameOf = (id: number) => string

/** "7, 9 y 16" */
export function joinAnd(items: string[]): string {
  return items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} y ${items.at(-1)}`
}

/** Estaciones con barra fina proporcional; cada una lleva al mapa con la estación abierta. */
export function rankList(rows: Ranked[], name: NameOf, scale: number): string {
  return `<ol class="rank">${rows
    .map(
      (r) => `<li><a href="${stationLink(r.id)}">
        <span class="rank-name">${escapeHtml(name(r.id))}</span>
        <span class="rank-value">${formatInt(r.perDay)} por día</span>
        <i class="rank-bar" style="width:${((r.perDay / scale) * 100).toFixed(1)}%"></i>
      </a></li>`,
    )
    .join('')}</ol>`
}

/** El pico de bicis en la calle de un día típico, en una frase (vacío si no hay datos). */
export function peakText(activity: Activity, kind: DayType): string {
  const typical = activity.typical[kind]
  const peak = typical ? peakBucket(typical.inUse) : null
  if (!typical || peak === null) return ''
  const b = activity.bucketMinutes
  return `Un ${DAY_LABEL[kind]} el pico es entre las <strong>${formatBucket(peak, b)}</strong> y las
    <strong>${formatBucket(peak + 1, b)}</strong>, con ~${formatInt(typical.inUse[peak]!)} bicis en la calle.`
}

export function truckSummary(t: TruckReport): string {
  const hours = busyHours(t.byHour)
  return `Se ven ~${formatInt(t.visitsPerDay ?? 0)} reposiciones por día que mueven ~${formatInt(
    t.bikesPerDay ?? 0,
  )} bicis${hours.length ? `, sobre todo a las ${joinAnd(hours)} h` : ''}.`
}

/** Horarios que se repiten (fijos primero). */
export function truckList(t: TruckReport, name: NameOf, max: number): string {
  const items = truckPatterns(t).slice(0, max)
  if (!items.length) return '<p class="muted">Todavía no se ve ningún horario que se repita.</p>'
  return `<ol class="rank truck-list">${items
    .map(
      ({ id, pattern }) => `<li><a href="${stationLink(id)}">
        <span class="rank-name">${escapeHtml(name(id))}<small>${escapeHtml(patternText(pattern))}</small></span>
        <span class="rank-value">${pattern.level === 'regular' ? 'fijo' : 'a veces'}</span>
      </a></li>`,
    )
    .join('')}</ol>`
}

/** Corredores sin ciclovía; cada botón resalta el suyo en el mapa. */
export function corridorList(data: Corridors, max: number, focused: number | null): string {
  const list = data.corridors.slice(0, max)
  const scale = Math.max(...list.map((c) => c.kmPerDay), 1)
  return `<ol class="rank corridors">${list
    .map(
      (c) => `<li><button data-corridor="${c.rank}" aria-pressed="${c.rank === focused}">
        <span class="rank-name">${escapeHtml(c.name)}<small>${escapeHtml(betweenText(c.between))}</small></span>
        <span class="rank-value">~${formatInt(c.tripsPerDay)} viajes/día<small>${formatKm(c.meters)}</small></span>
        <i class="rank-bar corridor-bar" style="width:${((c.kmPerDay / scale) * 100).toFixed(1)}%"></i>
      </button></li>`,
    )
    .join('')}</ol>`
}

/** Qué tan seguido acierta "Bici al rescate", contra el azar (vacío si todavía no se evaluó). */
export function rescueAccuracy(report: RescueReport | null): string {
  const days = report?.testedDays.length ?? 0
  const parts = (
    [
      ['bikes', 'se vacía'],
      ['docks', 'se llena'],
    ] as const
  ).flatMap(([need, label]) => {
    const s = report?.[need]
    if (s?.precision == null || !s.baseRate) return []
    const chance = (s.baseRate * 10).toLocaleString('es-AR', { maximumFractionDigits: 1 })
    return [
      `cuando avisa que una estación ${label} acierta ${Math.round(s.precision * 10)} de cada 10 veces
      (al azar sería ${chance})`,
    ]
  })
  if (!days || !parts.length) return ''
  return `Con los datos de ${days} ${days === 1 ? 'día' : 'días'}, ${joinAnd(parts)}.`
}

/** "8 h" para el selector de hora. */
export const hourLabel = (hour: number) => `${hour} h`
