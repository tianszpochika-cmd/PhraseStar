import { V2_ICONS, type V2IconName } from './v2-icons'

/**
 * The drawings of the App: every feature is a small planet. The color names the feature, the same one as its tile, and
 * the mark on the planet is its icon. Only flat circles, rings and four-point stars, as on the official site.
 * One place decides which color and icon a feature has, so it looks the same on every page.
 */
type Tone = 'violet' | 'blue' | 'green' | 'orange' | 'pink' | 'gold' | 'gray'
type Surface = 'bands' | 'land' | 'craters' | 'plain'
interface Spot { tone: Tone; icon: V2IconName; surface: Surface; ring?: boolean }

export const SPOTS = {
  word: { tone: 'violet', icon: 'cards', surface: 'bands', ring: true },
  grammar: { tone: 'blue', icon: 'pen', surface: 'bands' },
  reading: { tone: 'green', icon: 'book', surface: 'land' },
  review: { tone: 'orange', icon: 'refresh', surface: 'craters', ring: true },
  mistakes: { tone: 'pink', icon: 'list', surface: 'craters' },
  report: { tone: 'gold', icon: 'chart', surface: 'plain', ring: true },
  course: { tone: 'violet', icon: 'learn', surface: 'land' },
  coach: { tone: 'blue', icon: 'bulb', surface: 'plain', ring: true },
  today: { tone: 'violet', icon: 'star', surface: 'craters', ring: true },
  done: { tone: 'gold', icon: 'check', surface: 'craters', ring: true },
  recall: { tone: 'violet', icon: 'eye', surface: 'plain' },
  day: { tone: 'gold', icon: 'calendar', surface: 'craters' },
  history: { tone: 'gray', icon: 'clock', surface: 'craters' },
  goal: { tone: 'orange', icon: 'flag', surface: 'bands' },
  assessment: { tone: 'gold', icon: 'target', surface: 'plain', ring: true },
  me: { tone: 'violet', icon: 'me', surface: 'bands', ring: true },
  support: { tone: 'blue', icon: 'chat', surface: 'plain', ring: true },
  empty: { tone: 'gray', icon: 'inbox', surface: 'craters', ring: true },
  alert: { tone: 'pink', icon: 'alert', surface: 'craters' },
  lock: { tone: 'gray', icon: 'lock', surface: 'craters', ring: true },
  benefits: { tone: 'gold', icon: 'spark', surface: 'bands' },
  avatar: { tone: 'pink', icon: 'users', surface: 'bands' },
  settings: { tone: 'gray', icon: 'gear', surface: 'craters' },
  // Not open yet: gray, whatever the feature.
  offline: { tone: 'gray', icon: 'save', surface: 'plain', ring: true },
  listening: { tone: 'gray', icon: 'headphone', surface: 'bands' },
  speaking: { tone: 'gray', icon: 'mic', surface: 'bands' },
  writing: { tone: 'gray', icon: 'type', surface: 'bands' },
  welcome: { tone: 'violet', icon: 'star', surface: 'land', ring: true },
} as const satisfies Record<string, Spot>
export type SpotName = keyof typeof SPOTS

const ink = (tone: Tone, stop: 'a' | 'b' | 'soft'): string => `var(--ios-${tone}-${stop})`
/** A four-point star, the shape in the brand mark. */
export function starPath(x: number, y: number, r: number): string {
  const s = +(r * .2).toFixed(2)
  const l = +(r - s).toFixed(2)
  return `M${x} ${y - r}q${s} ${l} ${r} ${r}q${-l} ${s} ${-r} ${r}q${-s} ${-l} ${-r} ${-r}q${l} ${-s} ${r} ${-r}z`
}
const SURFACES: Record<Surface, string> = {
  bands: '<g fill="#fff"><path d="M20 47c14 6 38-7 66 1v7c-22-7-50 6-66 0z" opacity=".2"/><path d="M20 66c18 6 40-5 66 1v9c-24-6-48 5-66 0z" opacity=".14"/></g>',
  land: '<g fill="#fff" opacity=".2"><path d="M22 46c8-10 20-11 24-6s-3 9-9 11-11 10-15 6z"/><path d="M62 76c6-8 17-7 22-2s-8 16-15 16-12-8-7-14z"/></g>',
  craters: '<g fill="#000" opacity=".1"><circle cx="36" cy="44" r="6"/><circle cx="68" cy="72" r="7.500"/><circle cx="39" cy="74" r="3.500"/><circle cx="67" cy="35" r="3"/></g>',
  plain: '',
}

let drawn = 0
/** The gradient needs an id of its own: a browser keeps earlier pages in the same document. */
export function drawSpot(name: SpotName, bare = false): string {
  const { tone, icon, surface, ...rest }: Spot = SPOTS[name]
  const id = `spot-${++drawn}`
  const ring = (d: string): string => rest.ring ? `<path d="${d}" stroke="${ink(tone, 'a')}" stroke-width="4.500" stroke-linecap="round"/>` : ''
  return '<svg viewBox="0 0 112 104" fill="none">'
    + `<defs><linearGradient id="${id}" x1=".15" y1="0" x2=".85" y2="1"><stop offset="0" stop-color="${ink(tone, 'a')}"/><stop offset="1" stop-color="${ink(tone, 'b')}"/></linearGradient><clipPath id="${id}c"><circle cx="54" cy="54" r="31"/></clipPath></defs>`
    + (bare ? '' : `<circle class="spot-halo" cx="54" cy="54" r="45" fill="${ink(tone, 'soft')}"/>`)
    + ring('M12.500 63.500C8 56 27 41 53 34.500s47-6 49 1.500')
    + `<circle class="spot-body" cx="54" cy="54" r="31" fill="url(#${id})"/><g clip-path="url(#${id}c)">${SURFACES[surface]}<path d="M85 54a31 31 0 0 1-55 19.500A31 31 0 0 0 74 30a31 31 0 0 1 11 24z" fill="#000" opacity=".08"/></g>`
    + ring('M102 36c2.200 8-17 21-43.500 28s-43.500 7.500-46-.500')
    + `<path class="spot-star" d="${starPath(94, 21, 8)}" fill="${ink(tone === 'gold' ? 'violet' : 'gold', 'a')}"/><path class="spot-star spot-star--late" d="${starPath(16, 85, 4.5)}" fill="${ink(tone, 'a')}"/><circle cx="20" cy="26" r="2.600" fill="${ink(tone, 'a')}" opacity=".7"/>`
    + `<svg class="spot-mark" x="38" y="38" width="32" height="32" viewBox="0 0 24 24" color="#fff" stroke="#fff" stroke-width="1.750" stroke-linecap="round" stroke-linejoin="round">${V2_ICONS[icon]}</svg></svg>`
}

/** Orbits, stars and dots for the space around a drawing. */
export function drawSky(): string {
  const orbit = (r: number, width: number, opacity: number): string => `<circle cx="318" cy="54" r="${r}" stroke="var(--sky-a)" stroke-width="${width}" opacity="${opacity}"/>`
  const dot = (x: number, y: number, r: number, opacity: number): string => `<circle cx="${x}" cy="${y}" r="${r}" fill="var(--sky-a)" opacity="${opacity}"/>`
  return '<svg viewBox="0 0 400 240" fill="none" preserveAspectRatio="xMaxYMin slice">'
    + orbit(74, 1.25, .34) + orbit(128, 1.25, .26) + orbit(190, 1, .2) + orbit(262, 1, .13)
    + dot(247, 32, 4, .6) + dot(199, 104, 3, .5) + dot(366, 172, 3.5, .5) + dot(138, 30, 2, .4) + dot(64, 74, 2, .35) + dot(92, 176, 2.5, .3) + dot(382, 96, 2, .5)
    + `<path class="spot-star" d="${starPath(322, 68, 6)}" fill="var(--ios-gold-a)"/><path class="spot-star spot-star--late" d="${starPath(160, 84, 4)}" fill="var(--sky-a)" opacity=".8"/><path class="spot-star spot-star--late" d="${starPath(384, 134, 6)}" fill="var(--ios-gold-a)"/><path class="spot-star" d="${starPath(30, 34, 4)}" fill="var(--sky-a)" opacity=".7"/></svg>`
}
