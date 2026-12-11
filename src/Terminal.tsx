import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import type { Run } from '../server/runs.ts'
import { focusChord, keyQueue } from './run-actions.ts'
import { button, post } from './ui.tsx'

// Neutral on purpose: a 404 means a restart or a run that never started, and the page can't tell which.
const GONE = 'No terminal screen is kept for this run. The branch and folder are still there.'

export function RunTerminal({ run }: { run: Run }) {
  const box = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal>(undefined)
  const [gone, setGone] = useState(false)
  const [height, setHeight] = useState(448)
  const over = run.status !== 'running' && run.status !== 'waiting'
  // A ref, so the key and resize handlers set up once see the latest status.
  const live = useRef(!over)
  live.current = !over

  useEffect(() => {
    if (term.current) term.current.options.disableStdin = over
  }, [over])

  useEffect(() => {
    const style = getComputedStyle(document.documentElement)
    const color = (name: string) => style.getPropertyValue(`--color-${name}`).trim()
    const ink = color('ink')
    const mono = () => getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim()
    const t = new Terminal({
      fontFamily: mono(), fontSize: 13, cursorBlink: true, disableStdin: !live.current,
      scrollback: 2000,
      theme: {
        background: color('sheet'), foreground: ink, cursor: ink,
        selectionBackground: `color-mix(in srgb, ${ink} 30%, transparent)`,
        scrollbarSliderBackground: color('ink-2'), scrollbarSliderHoverBackground: ink,
      },
    })
    const fit = new FitAddon()
    t.loadAddon(fit)
    t.open(box.current!)
    term.current = t
    const id = encodeURIComponent(run.id)
    const send = keyQueue((data) => post('/api/runs/type', { id: run.id, data }))
    const chord = focusChord()
    t.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown' || chord(e.key, e.timeStamp) !== 'out') return true
      e.preventDefault()
      // The next control after the terminal, in page order.
      const box0 = box.current!
      const next = [...document.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, summary, [tabindex="0"]')].find((x) => !box0.contains(x) && !(x as HTMLButtonElement).disabled && box0.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING)
      const target = next ?? document.querySelector<HTMLElement>('[aria-label="Close the run"]')
      target?.focus()
      return false
    })
    t.onData((data) => live.current && send(data))
    let timer: ReturnType<typeof setTimeout>
    const resize = () => {
      fit.fit()
      if (live.current) post('/api/runs/resize', { id: run.id, cols: t.cols, rows: t.rows }).catch(() => {})
    }
    const observer = new ResizeObserver(() => (clearTimeout(timer), (timer = setTimeout(resize, 150))))
    observer.observe(box.current!)
    fit.fit()
    // The code font from the settings, set once it has loaded, so xterm measures its cells with it and not the fallback.
    let closed = false
    const setFont = () => document.fonts.load(`13px ${mono()}`).then(() => {
      if (closed) return
      t.options.fontFamily = mono()
      resize()
    }, () => {})
    setFont()
    const fontWatch = new MutationObserver(setFont)
    fontWatch.observe(document.documentElement, { attributeFilter: ['data-font'] })
    // shortcut: two open tabs both answer the agent's terminal queries (DA/CPR), so replies are typed twice, and each tab resizes the shared pty to its own size. Let one tab answer if that bites.
    const source = new EventSource(`/api/runs/terminal?id=${id}`)
    let got = false
    // After a reconnect the server sends the whole screen again.
    source.onmessage = (e) => {
      got = true
      const m = JSON.parse(e.data)
      if (m.screen !== undefined) (t.reset(), t.write(m.screen), resize())
      else if (m.out) t.write(m.out)
    }
    // EventSource can't read the status, so a stream that closes before any message means the 404.
    source.onerror = () => source.readyState === EventSource.CLOSED && !got && setGone(true)
    return () => {
      source.close()
      observer.disconnect()
      fontWatch.disconnect()
      closed = true
      clearTimeout(timer)
      t.dispose()
    }
  }, [run.id])

  return (
    <div className="mt-4">
      {gone && <p role="status" className="mb-2 text-sm text-ink-2">{GONE}</p>}
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-sm">
        <label className="flex items-center gap-2">
          Terminal height
          <input type="range" min={176} max={1200} step={16} value={height} onChange={(e) => setHeight(e.currentTarget.valueAsNumber)} className="w-24 accent-ink" />
        </label>
        <div className="flex gap-1">
          <button type="button" className={button} aria-label="Scroll terminal up one page" onClick={() => term.current?.scrollPages(-1)}>↑</button>
          <button type="button" className={button} aria-label="Scroll terminal down one page" onClick={() => term.current?.scrollPages(1)}>↓</button>
        </div>
      </div>
      <div ref={box} role="group" aria-label="Agent terminal" style={{ height }} className="min-w-0 overflow-hidden border border-rule bg-sheet p-1" />
      <p className="mt-1 text-xs text-ink-2">Shift + Page Up or Page Down scrolls output. Esc then Tab moves focus out of the terminal. Esc also interrupts the agent.</p>
    </div>
  )
}
