import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import type { Run } from '../server/runs.ts'
import { focusChord, keyQueue } from './run-actions.ts'
import { post } from './ui.tsx'

// Neutral on purpose: a 404 means a restart or a run that never started, and the page can't tell which.
const GONE = 'No terminal screen is kept for this run. The branch and folder are still there.'

export function RunTerminal({ run }: { run: Run }) {
  const box = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal>(undefined)
  const [gone, setGone] = useState(false)
  const over = run.status !== 'running' && run.status !== 'waiting'
  // A ref, so the key and resize handlers set up once see the latest status.
  const live = useRef(!over)
  live.current = !over

  useEffect(() => {
    if (term.current) term.current.options.disableStdin = over
  }, [over])

  useEffect(() => {
    const style = getComputedStyle(document.documentElement)
    const t = new Terminal({ fontFamily: '"Overpass Mono", monospace', fontSize: 13, cursorBlink: true, disableStdin: !live.current, theme: { background: style.getPropertyValue('--color-sheet').trim(), foreground: style.getPropertyValue('--color-ink').trim(), cursor: style.getPropertyValue('--color-ink').trim(), selectionBackground: 'color-mix(in srgb, ' + style.getPropertyValue('--color-ink').trim() + ' 30%, transparent)' } })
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
      // A running run has no control below the terminal, so Close is the fallback.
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
      clearTimeout(timer)
      t.dispose()
    }
  }, [run.id])

  return (
    <div className="mt-4">
      {gone && <p role="status" className="mb-2 text-sm text-ink-2">{GONE}</p>}
      <div ref={box} role="group" aria-label="Agent terminal" className="h-[28rem] min-w-0 overflow-hidden border border-rule bg-sheet p-1" />
      <p className="mt-1 text-xs text-ink-2">Esc, then Tab, moves focus out of the terminal. Esc also interrupts the agent.</p>
    </div>
  )
}
