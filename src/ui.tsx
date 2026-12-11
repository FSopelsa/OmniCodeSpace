import { useEffect, useState } from 'react'
import type { Session } from '../server/sessions.ts'
import { isLive, sessionLamp } from './lamp.ts'

export { isLive, sessionLamp }

// The Pages build reads JSON files made by server/snapshot.ts instead of asking a server.
export const STATIC = Boolean(import.meta.env.VITE_STATIC)
const snapshot = (url: string) => `${import.meta.env.BASE_URL}snapshot/${new URL(url, 'http://x').pathname.replace('/api/', '').replaceAll('/', '-')}.json`

export function useJson<T>(url: string | null, every = 0) {
  const [state, setState] = useState<{ url?: string; data?: T; error?: string }>({})
  useEffect(() => {
    if (!url) return
    let alive = true
    const load = () =>
      fetch(STATIC ? snapshot(url) : url)
        .then(async (r) => {
          const body = await r.json()
          if (alive) setState(r.ok ? { url, data: body } : { url, error: body.error })
        })
        .catch(() => alive && setState({ url, error: STATIC ? 'Not part of this read-only copy.' : 'The local server is not responding. Start it with npm run dev.' }))
    load()
    const timer = every && !STATIC ? setInterval(load, every) : undefined
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [url, every])
  return state.url === url ? state : {}
}

const words = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
export function ago(date: string) {
  if (!date) return ''
  const minutes = Math.round((Date.parse(date) - Date.now()) / 60000)
  if (minutes > -60) return words.format(minutes, 'minute')
  if (minutes > -1440) return words.format(Math.round(minutes / 60), 'hour')
  return words.format(Math.round(minutes / 1440), 'day')
}
export const clock = (date: Date | string) => new Date(date).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
export const count = (n: number) => n.toLocaleString('en')
export const busiest = (sessions: Session[]) => (['run', 'wait'] as const).find((l) => sessions.some((s) => sessionLamp(s) === l)) ?? 'off'
export const LAMP_LABEL = { run: 'Working', wait: 'Waiting for you', off: undefined }
export const sessionName = (s: Session) => s.title || `Session ${s.id.slice(0, 8)}`
export const modelName = (s: Pick<Session, 'model' | 'effort'>) => (s.effort ? `${s.model}, ${s.effort}` : s.model)

const LAMPS = { run: 'bg-run', wait: 'bg-wait', off: 'bg-sheet' }
export function Lamp({ on, state = on ? 'run' : 'off', label }: { on?: boolean; state?: keyof typeof LAMPS; label?: string }) {
  return <i role={label ? 'img' : undefined} aria-label={label} className={`inline-block size-3 flex-none rounded-full border-2 border-ink ${LAMPS[state]}`} />
}

// Writes carry the token that the dev server put into the page, so other sites and processes can't start or approve anything.
const token = () => document.querySelector<HTMLMetaElement>('meta[name="omni-token"]')?.content ?? ''
export async function post<T = unknown>(url: string, body: unknown): Promise<T> {
  if (STATIC) throw new Error('This is a read-only copy. Run OmniCodeSpace on your PC to make changes.')
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-omni-token': token() }, body: JSON.stringify(body) })
  const json = await r.json()
  if (!r.ok) throw new Error(json.error)
  return json
}

export const THEMES = {
  day: 'Day',
  night: 'Night',
  blueprint: 'Blueprint',
  graphite: 'Graphite',
  'alien-blood': 'AlienBlood',
  'acid-moss': 'Acid Moss',
  viridian: 'Viridian',
  'deep-spore': 'Deep Spore',
} as const
export type Theme = keyof typeof THEMES
const THEME_KEY = 'omni-theme'

// Your last pick, else the system's light or dark setting. Storage can be blocked, and the page works without it.
export function savedTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY)
    if (saved && saved in THEMES) return saved as Theme
  } catch {}
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'day'
}

export function applyTheme(theme: Theme, save = false) {
  document.documentElement.dataset.theme = theme
  if (save) try { localStorage.setItem(THEME_KEY, theme) } catch {}
}

// The monospace font for code, hashes and the terminal. Each is bundled, so it looks the same on any PC.
export const FONTS = { overpass: 'Overpass Mono', cascadia: 'Cascadia Mono' } as const
export type Font = keyof typeof FONTS
const FONT_KEY = 'omni-font'

export function savedFont(): Font {
  try {
    const saved = localStorage.getItem(FONT_KEY)
    if (saved && Object.hasOwn(FONTS, saved)) return saved as Font
  } catch {}
  return 'overpass'
}

export function applyFont(font: Font, save = false) {
  document.documentElement.dataset.font = font
  if (save) try { localStorage.setItem(FONT_KEY, font) } catch {}
}

// An outline in the page colour, so a label stays readable where a line crosses it.
export const HALO = { stroke: 'var(--color-sheet)', strokeWidth: 4, paintOrder: 'stroke', strokeLinejoin: 'round' } as const

export const button = 'workspace-button'
export const primary = `${button} workspace-button-primary`
