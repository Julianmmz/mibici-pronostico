import type { DayProfile } from './data'
import { formatBucket, type Mode } from './logic'

const SVG = 'http://www.w3.org/2000/svg'
const W = 340
const H = 150
const PAD = { left: 30, right: 10, top: 12, bottom: 22 }
const STRIP_H = 12

/** Límites superiores de cada paso de la rampa; los colores son --ramp-0…5 en style.css (claro y oscuro). */
const RAMP_STEPS = [0, 0.1, 0.25, 0.5, 0.75]

/** Paso de la rampa secuencial (0 = nunca … 5 = casi siempre), o null si no hay datos. */
export function rampStep(share: number | null): number | null {
  if (share === null) return null
  const i = RAMP_STEPS.findIndex((limit) => share <= limit)
  return i === -1 ? RAMP_STEPS.length : i
}

const rampFill = (step: number) => `fill: var(--ramp-${step})`

function el<K extends keyof SVGElementTagNameMap>(
  name: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG, name)
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
  return node
}

const pct = (share: number | null) =>
  share === null ? 'sin datos' : `${Math.round(share * 100)}% del tiempo`
const num = (n: number | null) => (n === null ? '—' : n.toLocaleString('es-AR', { maximumFractionDigits: 1 }))

export interface ChartOptions {
  profile: DayProfile
  mode: Mode
  capacity: number
  bucketMinutes: number
  nowBucket: number
  nowValue: number | null
}

export function renderDayChart(container: HTMLElement, opts: ChartOptions): void {
  const { profile, mode, capacity, bucketMinutes, nowBucket, nowValue } = opts
  const values = mode === 'retirar' ? profile.bikes : profile.docks
  const shares = mode === 'retirar' ? profile.empty : profile.full
  const unit = mode === 'retirar' ? 'bicis' : 'lugares'
  const buckets = values.length
  const maxY = Math.max(capacity, ...values.map((v) => v ?? 0), nowValue ?? 0, 1)

  const plotW = W - PAD.left - PAD.right
  const plotH = H - PAD.top - PAD.bottom
  const x = (i: number) => PAD.left + ((i + 0.5) / buckets) * plotW
  const y = (v: number) => PAD.top + plotH - (v / maxY) * plotH

  container.replaceChildren()
  container.classList.add('chart')

  const svg = el('svg', {
    viewBox: `0 0 ${W} ${H + STRIP_H + 22}`,
    role: 'img',
    'aria-label': `Promedio de ${unit} disponibles a lo largo del día`,
  })

  // Grilla y eje Y: recesivos.
  for (const v of [0, Math.round(maxY / 2), maxY]) {
    svg.append(
      el('line', {
        x1: PAD.left,
        x2: W - PAD.right,
        y1: y(v),
        y2: y(v),
        class: v === 0 ? 'baseline' : 'grid',
        'stroke-width': 1,
      }),
    )
    const label = el('text', { x: PAD.left - 6, y: y(v) + 3.5, 'text-anchor': 'end', class: 'axis' })
    label.textContent = String(v)
    svg.append(label)
  }
  for (const h of [0, 6, 12, 18, 24]) {
    const tx = PAD.left + (h / 24) * plotW
    const label = el('text', { x: tx, y: H - 6, 'text-anchor': 'middle', class: 'axis' })
    label.textContent = `${h} h`
    svg.append(label)
  }

  // Línea del promedio, cortada donde no hay datos.
  const segments: string[] = []
  let current = ''
  values.forEach((v, i) => {
    if (v === null) {
      if (current) segments.push(current)
      current = ''
      return
    }
    current += `${current ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`
  })
  if (current) segments.push(current)
  for (const d of segments) {
    // Un tramo de un solo punto no se ve como línea: se dibuja como marca.
    if (!d.includes('L')) {
      const [cx, cy] = d.slice(1).split(',')
      svg.append(el('circle', { cx, cy, r: 2.5, class: 'series-dot' }))
    } else {
      svg.append(
        el('path', {
          d,
          class: 'series',
          'stroke-width': 2,
          'stroke-linejoin': 'round',
          'stroke-linecap': 'round',
        }),
      )
    }
  }

  // "Ahora": línea vertical y el valor real actual.
  svg.append(
    el('line', {
      x1: x(nowBucket),
      x2: x(nowBucket),
      y1: PAD.top,
      y2: PAD.top + plotH,
      class: 'now-line',
      'stroke-width': 1,
      'stroke-dasharray': '3 3',
    }),
  )
  if (nowValue !== null) {
    svg.append(
      el('circle', {
        cx: x(nowBucket),
        cy: y(nowValue),
        r: 4.5,
        class: 'now-dot',
        'stroke-width': 2,
      }),
    )
    const label = el('text', {
      x: x(nowBucket) + (nowBucket > buckets * 0.75 ? -8 : 8),
      y: Math.max(PAD.top + 8, y(nowValue) - 8),
      'text-anchor': nowBucket > buckets * 0.75 ? 'end' : 'start',
      class: 'now-label',
    })
    label.textContent = `ahora: ${nowValue}`
    svg.append(label)
  }

  // Franja: qué tan seguido se queda sin bicis (o sin lugar) en cada media hora.
  const stripY = H + 4
  const cellW = plotW / buckets
  shares.forEach((share, i) => {
    const step = rampStep(share)
    svg.append(
      el('rect', {
        x: PAD.left + i * cellW + 0.5,
        y: stripY,
        width: Math.max(cellW - 1, 1),
        height: STRIP_H,
        rx: 1.5,
        ...(step === null ? { class: 'no-data' } : { style: rampFill(step) }),
      }),
    )
  })
  const stripLabel = el('text', { x: PAD.left - 6, y: stripY + 9.5, 'text-anchor': 'end', class: 'axis' })
  stripLabel.textContent = mode === 'retirar' ? 'vacía' : 'llena'
  svg.append(stripLabel)

  // Capa de hover: cruz + tooltip por franja.
  const cross = el('line', {
    y1: PAD.top,
    y2: stripY + STRIP_H,
    class: 'cross',
    'stroke-width': 1,
    opacity: 0,
  })
  const hit = el('rect', {
    x: PAD.left,
    y: 0,
    width: plotW,
    height: stripY + STRIP_H + 4,
    fill: 'transparent',
  })
  svg.append(cross, hit)

  const tooltip = document.createElement('div')
  tooltip.className = 'tooltip'
  tooltip.hidden = true

  const show = (clientX: number) => {
    const box = svg.getBoundingClientRect()
    const sx = ((clientX - box.left) / box.width) * W
    const i = Math.min(buckets - 1, Math.max(0, Math.floor(((sx - PAD.left) / plotW) * buckets)))
    cross.setAttribute('x1', String(x(i)))
    cross.setAttribute('x2', String(x(i)))
    cross.setAttribute('opacity', '0.35')
    tooltip.innerHTML = `<strong>${formatBucket(i, bucketMinutes)}–${formatBucket(i + 1, bucketMinutes)}</strong><br>
      Promedio: ${num(values[i])} ${unit}<br>
      ${mode === 'retirar' ? 'Sin bicis' : 'Sin lugar'}: ${pct(shares[i])}`
    tooltip.hidden = false
    const px = (x(i) / W) * box.width
    tooltip.style.left = `${Math.min(Math.max(px, 70), box.width - 70)}px`
  }
  hit.addEventListener('pointermove', (e) => show(e.clientX))
  hit.addEventListener('pointerdown', (e) => show(e.clientX))
  hit.addEventListener('pointerleave', () => {
    cross.setAttribute('opacity', '0')
    tooltip.hidden = true
  })

  const legend = document.createElement('div')
  legend.className = 'ramp-legend'
  legend.innerHTML = `<span>${mode === 'retirar' ? 'Sin bicis' : 'Sin lugar'}:</span>
    ${[
      [0, 'nunca'],
      [0.2, 'a veces'],
      [0.6, 'seguido'],
      [0.9, 'casi siempre'],
    ]
      .map(([s, t]) => `<span><i style="background: var(--ramp-${rampStep(s as number)})"></i>${t}</span>`)
      .join('')}`

  container.append(svg, tooltip, legend, dataTable(opts, values, shares, unit))
}

/** Vista de tabla: los mismos datos, accesibles sin el gráfico. */
function dataTable(
  opts: ChartOptions,
  values: (number | null)[],
  shares: (number | null)[],
  unit: string,
): HTMLElement {
  const details = document.createElement('details')
  details.className = 'table-view'
  const rows = values
    .map((v, i) => ({ i, v, s: shares[i] }))
    .filter((r) => r.v !== null)
    .map(
      (r) =>
        `<tr><td>${formatBucket(r.i, opts.bucketMinutes)}</td><td>${num(r.v)}</td><td>${pct(r.s)}</td></tr>`,
    )
    .join('')
  details.innerHTML = `<summary>Ver datos en tabla</summary>
    <table><thead><tr><th>Desde</th><th>Promedio de ${unit}</th>
    <th>${opts.mode === 'retirar' ? 'Sin bicis' : 'Sin lugar'}</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="3">Sin datos todavía</td></tr>'}</tbody></table>`
  return details
}

export interface ActivityChartOptions {
  /** Bicis en la calle en promedio por franja. */
  inUse: (number | null)[]
  /** Préstamos por franja (para el tooltip y la tabla). */
  departures: (number | null)[]
  bucketMinutes: number
  /** Franja de ahora; null si el gráfico es de otro tipo de día (no se marca "ahora"). */
  nowBucket: number | null
  nowValue: number | null
}

/** Gráfico del día típico de bicis en la calle: una sola serie, con "ahora" marcado. */
export function renderActivityChart(container: HTMLElement, opts: ActivityChartOptions): void {
  const { inUse, departures, bucketMinutes, nowBucket, nowValue } = opts
  const buckets = inUse.length
  const top = Math.max(...inUse.map((v) => v ?? 0), nowValue ?? 0, 1)
  // Eje con números redondos: tope en múltiplo de 50.
  const maxY = Math.ceil(top / 50) * 50
  const plotW = W - PAD.left - PAD.right
  const plotH = H - PAD.top - PAD.bottom
  const x = (i: number) => PAD.left + ((i + 0.5) / buckets) * plotW
  const y = (v: number) => PAD.top + plotH - (v / maxY) * plotH

  container.replaceChildren()
  container.classList.add('chart')
  const svg = el('svg', {
    viewBox: `0 0 ${W} ${H}`,
    role: 'img',
    'aria-label': 'Bicis en la calle a lo largo de un día típico',
  })

  for (const v of [0, maxY / 2, maxY]) {
    svg.append(
      el('line', {
        x1: PAD.left,
        x2: W - PAD.right,
        y1: y(v),
        y2: y(v),
        class: v === 0 ? 'baseline' : 'grid',
        'stroke-width': 1,
      }),
    )
    const label = el('text', { x: PAD.left - 6, y: y(v) + 3.5, 'text-anchor': 'end', class: 'axis' })
    label.textContent = String(v)
    svg.append(label)
  }
  for (const h of [0, 6, 12, 18, 24]) {
    const label = el('text', {
      x: PAD.left + (h / 24) * plotW,
      y: H - 6,
      'text-anchor': 'middle',
      class: 'axis',
    })
    label.textContent = `${h} h`
    svg.append(label)
  }

  // Área suave bajo la línea y la línea, cortadas donde no hay datos.
  let run: [number, number][] = []
  const flush = () => {
    if (run.length > 1) {
      const line = run.map(([i, v], k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')
      const area = `${line}L${x(run[run.length - 1][0]).toFixed(1)},${y(0)}L${x(run[0][0]).toFixed(1)},${y(0)}Z`
      svg.append(el('path', { d: area, class: 'series-area' }))
      svg.append(
        el('path', {
          d: line,
          class: 'series',
          'stroke-width': 2,
          'stroke-linejoin': 'round',
          'stroke-linecap': 'round',
        }),
      )
    } else if (run.length === 1) {
      svg.append(el('circle', { cx: x(run[0][0]), cy: y(run[0][1]), r: 2.5, class: 'series-dot' }))
    }
    run = []
  }
  inUse.forEach((v, i) => (v === null ? flush() : run.push([i, v])))
  flush()

  if (nowBucket !== null)
    svg.append(
      el('line', {
        x1: x(nowBucket),
        x2: x(nowBucket),
        y1: PAD.top,
        y2: PAD.top + plotH,
        class: 'now-line',
        'stroke-width': 1,
        'stroke-dasharray': '3 3',
      }),
    )
  if (nowBucket !== null && nowValue !== null) {
    svg.append(
      el('circle', { cx: x(nowBucket), cy: y(nowValue), r: 4.5, class: 'now-dot', 'stroke-width': 2 }),
    )
    const right = nowBucket > buckets * 0.75
    const label = el('text', {
      x: x(nowBucket) + (right ? -8 : 8),
      y: Math.max(PAD.top + 8, y(nowValue) - 8),
      'text-anchor': right ? 'end' : 'start',
      class: 'now-label',
    })
    label.textContent = `ahora: ${nowValue}`
    svg.append(label)
  }

  const cross = el('line', {
    y1: PAD.top,
    y2: PAD.top + plotH,
    class: 'cross',
    'stroke-width': 1,
    opacity: 0,
  })
  const hit = el('rect', { x: PAD.left, y: 0, width: plotW, height: H, fill: 'transparent' })
  svg.append(cross, hit)

  const tooltip = document.createElement('div')
  tooltip.className = 'tooltip'
  tooltip.hidden = true
  const show = (clientX: number) => {
    const box = svg.getBoundingClientRect()
    const sx = ((clientX - box.left) / box.width) * W
    const i = Math.min(buckets - 1, Math.max(0, Math.floor(((sx - PAD.left) / plotW) * buckets)))
    cross.setAttribute('x1', String(x(i)))
    cross.setAttribute('x2', String(x(i)))
    cross.setAttribute('opacity', '0.35')
    tooltip.innerHTML = `<strong>${formatBucket(i, bucketMinutes)}–${formatBucket(i + 1, bucketMinutes)}</strong><br>
      En la calle: ${num(inUse[i])} bicis<br>
      Préstamos: ${num(departures[i])}`
    tooltip.hidden = false
    const px = (x(i) / W) * box.width
    tooltip.style.left = `${Math.min(Math.max(px, 70), box.width - 70)}px`
  }
  hit.addEventListener('pointermove', (e) => show(e.clientX))
  hit.addEventListener('pointerdown', (e) => show(e.clientX))
  hit.addEventListener('pointerleave', () => {
    cross.setAttribute('opacity', '0')
    tooltip.hidden = true
  })

  const details = document.createElement('details')
  details.className = 'table-view'
  const rows = inUse
    .map((v, i) => ({ i, v, d: departures[i] }))
    .filter((r) => r.v !== null)
    .map(
      (r) => `<tr><td>${formatBucket(r.i, bucketMinutes)}</td><td>${num(r.v)}</td><td>${num(r.d)}</td></tr>`,
    )
    .join('')
  details.innerHTML = `<summary>Ver datos en tabla</summary>
    <table><thead><tr><th>Desde</th><th>Bicis en la calle</th><th>Préstamos</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="3">Sin datos todavía</td></tr>'}</tbody></table>`

  container.append(svg, tooltip, details)
}
