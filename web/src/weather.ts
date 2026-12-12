import { argentinaTime } from './logic'

export interface WeatherHour {
  time: Date
  temperature: number | null
  precipitation: number | null
  code: number | null
}

/** Llovizna, lluvia, chaparrones y tormentas (códigos WMO que usa Open-Meteo). */
const RAIN_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99])
/** Desde cuántos milímetros en una hora lo contamos como lluvia (menos es apenas una gota). */
const RAIN_MM = 0.2

export function describeCode(code: number | null): { icon: string; label: string } {
  if (code === null) return { icon: '', label: '' }
  if (code === 0) return { icon: '☀️', label: 'despejado' }
  if (code <= 2) return { icon: '⛅', label: 'algo nublado' }
  if (code === 3) return { icon: '☁️', label: 'nublado' }
  if (code === 45 || code === 48) return { icon: '🌫️', label: 'niebla' }
  if (code >= 51 && code <= 57) return { icon: '🌦️', label: 'llovizna' }
  if (code >= 61 && code <= 67) return { icon: '🌧️', label: 'lluvia' }
  if (code >= 71 && code <= 77) return { icon: '❄️', label: 'nieve' }
  if (code >= 80 && code <= 82) return { icon: '🌦️', label: 'chaparrones' }
  if (code >= 95) return { icon: '⛈️', label: 'tormenta' }
  return { icon: '', label: '' }
}

export function isRainy(hour: WeatherHour): boolean {
  return (hour.precipitation ?? 0) >= RAIN_MM || (hour.code !== null && RAIN_CODES.has(hour.code))
}

/** La hora del pronóstico más cercana a `now`, si hay una a menos de 90 minutos. */
export function currentHour(hours: WeatherHour[], now: Date): WeatherHour | null {
  let best: WeatherHour | null = null
  for (const h of hours) {
    const gap = Math.abs(h.time.getTime() - now.getTime())
    if (gap <= 90 * 60_000 && (!best || gap < Math.abs(best.time.getTime() - now.getTime()))) best = h
  }
  return best
}

/** Primera hora con lluvia en las próximas `windowHours` (sin contar la actual), o null. */
export function rainAhead(hours: WeatherHour[], now: Date, windowHours = 6): WeatherHour | null {
  const until = now.getTime() + windowHours * 3_600_000
  return (
    hours.find((h) => h.time.getTime() > now.getTime() && h.time.getTime() <= until && isRainy(h)) ?? null
  )
}

/** "17 h", en hora argentina. */
export function formatHour(date: Date): string {
  return `${Math.floor(argentinaTime(date).minutes / 60)} h`
}
