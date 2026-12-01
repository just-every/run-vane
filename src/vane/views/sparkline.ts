import { escape } from './html'

export function sparkline(values: number[], marks: number[] = []): string {
  const max = Math.max(1, ...values), x = (i: number) => values.length < 2 ? 50 : (i * 100) / (values.length - 1), y = (v: number) => 22 - (v / max) * 20
  // DASH-009: a short tick marks each bucket with an annotation.
  return `<svg class="vane-sparkline" viewBox="0 0 100 24" role="img" aria-label="Visitors trend: ${escape(values.join(', '))}${marks.length ? `; ${marks.length} annotated ${marks.length === 1 ? 'bucket' : 'buckets'}` : ''}">${marks.map(i => `<line class="vane-chart-annotation" x1="${x(i).toFixed(1)}" y1="0" x2="${x(i).toFixed(1)}" y2="24" data-annotation-bucket="${i}"/>`).join('')}<polyline points="${values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"/></svg>`
}
export function sparklineTable(values: number[], labels: string[] = [], name = ''): string {
  return `<table data-sparkline-table><caption>Visitors trend${name ? ` for ${escape(name)}` : ''}</caption><thead><tr><th scope="col">Period</th><th scope="col">Visitors</th></tr></thead><tbody>${values.map((v, i) => `<tr><th scope="row">${escape(labels[i] ?? '')}</th><td>${v}</td></tr>`).join('')}</tbody></table>`
}
