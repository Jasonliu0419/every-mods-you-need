import type { CardNow } from '../types'

/** Animated SVG pieces of the activity card, drawn in the desktop app's sandboxed frame (SMIL runs there). */

export type CardTone = { solid: string; soft: string; edge: string }

export const CARD_TONES: Record<'read' | 'edit' | 'run' | 'think' | 'done' | 'wait' | 'fail', CardTone> = {
  read: { solid: '#a78bfa', soft: '#a78bfa26', edge: '#a78bfa8c' },
  edit: { solid: '#f59e42', soft: '#f59e4226', edge: '#f59e428c' },
  run: { solid: '#60a5fa', soft: '#60a5fa26', edge: '#60a5fa8c' },
  think: { solid: '#d4d4d8', soft: '#d4d4d81f', edge: '#d4d4d866' },
  done: { solid: '#34d399', soft: '#34d39926', edge: '#34d3998c' },
  wait: { solid: '#85858c', soft: '#85858c1f', edge: '#85858c4d' },
  fail: { solid: '#f87171', soft: '#f8717126', edge: '#f871718c' },
}

export const TAG_TONES: Record<string, CardTone> = {
  Reading: CARD_TONES.read,
  Opened: CARD_TONES.read,
  Editing: CARD_TONES.edit,
  Edited: CARD_TONES.edit,
  Committed: CARD_TONES.done,
}

export function toneOf(now: CardNow): CardTone {
  if (now.kind === 'fail') return CARD_TONES.fail
  if (now.phase === 'waiting') return CARD_TONES.wait
  if (now.phase === 'done') return CARD_TONES.done
  if (now.kind === 'read') return CARD_TONES.read
  if (now.kind === 'edit') return CARD_TONES.edit
  if (now.kind === 'search' || now.kind === 'run' || now.kind === 'tool') return CARD_TONES.run
  return CARD_TONES.think
}

export const ICON_PX = 44

const FONT = "-apple-system, BlinkMacSystemFont, 'SF Pro Text', system-ui, sans-serif"

function glyph(now: CardNow, c: string): string {
  const stroke = `fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"`
  const live = now.phase === 'active'
  switch (now.kind === 'fail' ? 'fail' : now.phase === 'done' ? 'done' : now.phase === 'waiting' ? 'wait' : now.kind) {
    case 'read':
      // An eye whose pupil looks left and right while Claude reads.
      return `<g ${stroke}><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/></g>` +
        `<circle cx="12" cy="12" r="3" fill="${c}">${live ? '<animate attributeName="cx" values="12;14.5;12;9.5;12" dur="2.4s" repeatCount="indefinite"/>' : ''}</circle>`
    case 'edit':
      // A pencil that writes: a small wiggle plus a line drawn under it.
      return `<g ${stroke}>${live ? '<animateTransform attributeName="transform" type="rotate" values="-7 12 12;7 12 12;-7 12 12" dur="0.9s" repeatCount="indefinite"/>' : ''}` +
        `<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></g>`
    case 'search':
      return `<g ${stroke}>${live ? '<animateTransform attributeName="transform" type="translate" values="0 0;2 -1;0 0;-2 1;0 0" dur="1.6s" repeatCount="indefinite"/>' : ''}` +
        `<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></g>`
    case 'run':
      return `<g ${stroke}><path d="m4 17 6-6-6-6"/><path d="M12 19h8">${live ? '<animate attributeName="opacity" values="1;0;1" dur="1s" repeatCount="indefinite"/>' : ''}</path></g>`
    case 'tool':
      return `<g ${stroke}><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></g>`
    case 'done':
      // A check that draws itself once.
      return `<path d="M20 6 9 17l-5-5" ${stroke} stroke-width="2.4" stroke-dasharray="24" stroke-dashoffset="24">` +
        '<animate attributeName="stroke-dashoffset" from="24" to="0" dur="0.5s" fill="freeze"/></path>'
    case 'fail':
      return `<g ${stroke}><path d="M18 6 6 18"/><path d="m6 6 12 12"/></g>`
    case 'wait':
      return `<g ${stroke}><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></g>`
    default:
      // Thinking: three dots that rise in turn.
      return [6, 12, 18].map((x, i) =>
        `<circle cx="${x}" cy="12" r="2.2" fill="${c}"><animate attributeName="cy" values="12;8;12;12" keyTimes="0;0.25;0.5;1" dur="1.2s" begin="${i * 0.18}s" repeatCount="indefinite"/>` +
        `<animate attributeName="opacity" values="0.45;1;0.45;0.45" keyTimes="0;0.25;0.5;1" dur="1.2s" begin="${i * 0.18}s" repeatCount="indefinite"/></circle>`).join('')
  }
}

/** The round icon on the card's left: a tinted disc, a halo that breathes while Claude works, and the glyph. */
export function cardIconSvg(now: CardNow, tone: CardTone): string {
  const working = now.phase === 'active' || now.phase === 'thinking'
  const halo = working
    ? `<circle cx="22" cy="22" r="17" fill="none" stroke="${tone.solid}" stroke-width="2" opacity="0">` +
      '<animate attributeName="r" values="17;21.5" dur="1.6s" repeatCount="indefinite"/>' +
      '<animate attributeName="opacity" values="0.55;0" dur="1.6s" repeatCount="indefinite"/></circle>'
    : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${ICON_PX}" height="${ICON_PX}" viewBox="0 0 44 44">` +
    `${halo}<circle cx="22" cy="22" r="17" fill="${tone.soft}"/>` +
    `<g transform="translate(12.4 12.4) scale(0.8)">${glyph(now, tone.solid)}</g></svg>`
}

/** A small round dot for the legend and the uncommitted mark. */
export function dotSvg(color: string, px = 8): string {
  const r = px / 2
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${px} ${px}"><circle cx="${r}" cy="${r}" r="${r}" fill="${color}"/></svg>`
}

export const PILL_H = 20

export function pillWidth(label: string): number {
  return Math.round(label.length * 6.6 + 18)
}

/** A rounded tag; a live one has a light sweeping across it, like the tree's shimmer. */
export function pillSvg(label: string, tone: CardTone, live: boolean): string {
  const w = pillWidth(label)
  const id = `g${label.replace(/[^A-Za-z]/g, '')}`
  const sweep = live
    ? `<defs><linearGradient id="${id}" x1="0" x2="1" y1="0" y2="0" gradientUnits="objectBoundingBox">` +
      `<stop offset="0" stop-color="#ffffff" stop-opacity="0"/><stop offset="0.5" stop-color="#ffffff" stop-opacity="0.38"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/>` +
      '</linearGradient></defs>' +
      `<rect y="0" width="${Math.round(w * 0.55)}" height="${PILL_H}" fill="url(#${id})">` +
      `<animate attributeName="x" values="${-w * 0.6};${w}" dur="1.4s" repeatCount="indefinite"/></rect>`
    : ''
  const clip = `c${id}`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${PILL_H}" viewBox="0 0 ${w} ${PILL_H}">` +
    `<clipPath id="${clip}"><rect width="${w}" height="${PILL_H}" rx="${PILL_H / 2}"/></clipPath>` +
    `<g clip-path="url(#${clip})"><rect width="${w}" height="${PILL_H}" fill="${tone.soft}"/>${sweep}</g>` +
    `<text x="${w / 2}" y="14" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="600" fill="${tone.solid}">${label}</text></svg>`
}
