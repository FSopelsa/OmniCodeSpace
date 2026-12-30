import { useRef, useState } from 'react'
import type { Run } from '../server/runs.ts'
import type { Order } from '../server/orders.ts'
import type { Worktree } from '../server/git.ts'
import type { RosterSession } from './roster.ts'
import { ago, button, sessionLamp, useJson } from './ui.tsx'
import { orbit, project } from './orbits.ts'
import './solar.css'

type Planet = { path: string; name: string; branch: string; changed: number; last: string }
type Props = {
  repos: Planet[]; current: string; pick: (path: string) => void
  sessions?: RosterSession[]; runs?: Run[]; orders?: Order[]; error?: string
  classic: (tree?: string) => void; open: (run?: string, chat?: string) => void
}

const capacity = 30
const home = { yaw: 0, tilt: 0.72, zoom: 1 }
const colors = ['#76caff', '#f4a377', '#ac97fb', '#5dddba', '#e788ae', '#e5c573', '#74a5ff', '#92d679']
const light = { wait: '#ffcb64', run: '#64efab', failed: '#ff7878', off: '#92a4bc' }
const stars = Array.from({ length: 270 }, (_, i) =>
  <circle key={i} cx={(i * 593.41) % 960} cy={(i * i * 31.7) % 660} r={i % 9 ? 0.8 : 1.6} opacity={0.14 + i % 6 / 10} />)

function crew(path: string, sessions: RosterSession[], runs: Run[]) {
  const chats = sessions.filter(s => !s.headless && (s.repo ?? s.worktree?.repo ?? s.cwd) === path).map(s => ({
    key: s.log, chat: s.log, run: undefined, name: s.agent || s.tool, task: s.title, model: s.model,
    state: sessionLamp(s), tokens: s.tokens, time: s.last, ask: s.asking ? 'Permission requested' : '',
  }))
  const jobs = runs.filter(r => r.repo === path).map(r => ({
    key: r.id, chat: undefined, run: r.id, name: r.agent || r.tool, task: r.task, model: r.model,
    state: r.status === 'waiting' ? 'wait' : r.status === 'running' ? 'run' : r.status === 'failed' ? 'failed' : 'off',
    tokens: r.used?.tokens, time: r.ended || r.started, ask: r.ask,
  } as const))
  return [...chats, ...jobs].sort((a, b) => Number(a.state === 'off') - Number(b.state === 'off') || b.time.localeCompare(a.time))
}

export function SolarSystem({ repos, current, pick, sessions, runs, orders, error, classic, open }: Props) {
  const [focus, setFocus] = useState('')
  const [hover, preview] = useState('')
  const [agent, setAgent] = useState('')
  const [camera, move] = useState(home)
  const [paused, pause] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  const drag = useRef<{ x: number; y: number; start: typeof home } | null>(null)
  const sorted = [...repos].sort((a, b) => a.path.localeCompare(b.path))
  const index = Math.max(0, sorted.findIndex(r => r.path === current))
  const page = Math.floor(index / capacity)
  const planets = sorted.slice(page * capacity, (page + 1) * capacity).map((repo, i) => {
    const people = crew(repo.path, sessions ?? [], runs ?? [])
    const active = people.filter(p => p.state === 'run' || p.state === 'wait')
    const mail = orders?.filter(o => o.repo === repo.path) ?? []
    const failed = mail.some(o => o.state === 'blocked' || o.state === 'diverged')
      || runs?.some(r => r.repo === repo.path && r.status === 'failed' && !r.seen)
    const waiting = active.some(p => p.state === 'wait') || mail.some(o => o.state === 'open' || o.state === 'ready')
    const state: keyof typeof light = failed ? 'failed' : waiting ? 'wait' : active.length || mail.length ? 'run' : 'off'
    return { ...repo, people, active, mail, state, color: colors[i % colors.length] }
  })
  const selected = planets[index % capacity]
  const close = focus === selected.path
  const person = selected.people.find(p => p.key === agent)
  const q = encodeURIComponent(selected.path)
  const detail = useJson<{ worktrees: Worktree[] }>(close ? `/api/repo?path=${q}&map=1` : null, 15000)
  const remote = useJson<{ remotes: { name: string }[] }>(close ? `/api/map?path=${q}` : null, 30000)
  const conflicts = useJson<{ file: string }[]>(close ? `/api/overlaps?path=${q}` : null, 30000)
  const zoom = (step: number) => move(c => ({ ...c, zoom: Math.min(2, Math.max(0.6, c.zoom + step)) }))
  const point = (r: number, a: number) => project(r, a, camera.yaw, camera.tilt, camera.zoom)
  const bodies = close ? selected.people.slice(0, capacity) : planets
  const slots = bodies.map((_, i) => orbit(i, bodies.length))
  const positions = slots.map(({ radius, angle }) => point(radius, angle))
  const enter = (path: string, key = '') => { preview(''); pick(path); setFocus(path); setAgent(key); move(home) }
  const back = () => { setFocus(''); setAgent(''); move(home) }

  return <section className="solar grid min-h-0 min-w-0 gap-3 overflow-auto p-3 lg:p-4" aria-label="Solar System">
    <div className="sky" data-paused={paused}>
      <div className="sky-tools">
        <button onClick={back} disabled={!close}>{close ? '‹ Workspace' : `Workspace · ${repos.length}`}</button>
        <div className="flex flex-wrap gap-1">
          <button aria-label="Rotate left" onClick={() => move({ ...camera, yaw: camera.yaw - 0.3 })}>↶</button>
          <button aria-label="Rotate right" onClick={() => move({ ...camera, yaw: camera.yaw + 0.3 })}>↷</button>
          <button aria-label="Zoom out" onClick={() => zoom(-0.15)}>−</button>
          <button aria-label="Zoom in" onClick={() => zoom(0.15)}>+</button>
          <button onClick={() => move(home)}>Reset</button>
          <button onClick={() => pause(!paused)}>{paused ? 'Resume' : 'Pause'}</button>
        </div>
      </div>
      <svg key={close ? selected.path : 'workspace'} viewBox="0 0 960 660" aria-label={close ? selected.name + ' sessions' : 'Project orbits'}
        onPointerDown={e => {
          if ((e.target as Element).closest('[role=button]')) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX, y: e.clientY, start: camera }
        }}
        onPointerMove={e => {
          const d = drag.current
          if (d) move({ ...d.start, yaw: d.start.yaw + (e.clientX - d.x) / 140, tilt: Math.max(0.22, Math.min(1.55, d.start.tilt + (e.clientY - d.y) / 180)) })
        }}
        onLostPointerCapture={() => { drag.current = null }}>
        <defs>
          <radialGradient id="sun" fx=".32" fy=".28">
            <stop stopColor="#fffde1"/><stop offset=".58" stopColor="#ffdc82"/><stop offset="1" stopColor="#f27938"/>
          </radialGradient>
          <radialGradient id="shade" cx=".28" cy=".23" r=".8">
            <stop stopColor="white" stopOpacity=".72"/><stop offset=".38" stopColor="white" stopOpacity="0"/>
            <stop offset=".88" stopColor="#02091e" stopOpacity=".86"/><stop offset="1" stopColor="#041228" stopOpacity=".45"/>
          </radialGradient>
        </defs>
        <g fill="#c6defe">{stars}</g>
        {[...new Set(slots.map(s => s.radius))].map(r =>
          <polygon key={r} fill="none" stroke="#90b6de" strokeOpacity=".32" strokeWidth="1.25"
            points={Array.from({ length: 120 }, (_, i) => { const p = point(r, i * Math.PI / 60); return `${p.x},${p.y}` }).join(' ')} />)}
        {!close && planets.map((p, i) => p.mail.map(o => {
          const j = planets.findIndex(t => t.name === o.ask)
          if (o.ask && (j < 0 || planets.filter(t => t.name === o.ask).length !== 1)) return null
          const target = j >= 0 && j !== i ? positions[j] : { x: 480, y: 306 }
          return <line key={o.branch + p.path} className={o.state === 'running' ? 'signal' : 'pending'} x1={positions[i].x} y1={positions[i].y} x2={target.x} y2={target.y} stroke={light[p.state]} />
        }))}
        <g transform={`translate(480 306) scale(${camera.zoom})`}>
          <circle r="50" fill={close ? selected.color : 'url(#sun)'} style={{ filter: `drop-shadow(0 0 28px ${close ? selected.color : '#ff994c'})` }}/>
          {close && <circle r="50" fill="url(#shade)"/>}
          {close && detail.data?.worktrees.map((w, i) =>
            <ellipse key={w.path} rx={74 + i * 5} ry={13 + i * 2} transform="rotate(-18)" fill="none" stroke={conflicts.data?.length ? light.failed : selected.color}><title>{w.branch}</title></ellipse>)}
          {close && remote.data?.remotes.map((r, i) => <rect key={r.name} x={70 + i * 18} y="-46" width="12" height="12" fill="#ddd"><title>{r.name}</title></rect>)}
          <title>{close ? selected.name : 'OmniCodeSpace'}</title>
        </g>
        {bodies.map((b, i) => {
          const p = positions[i]
          const planet = 'path' in b
          const label = planet ? b.name : b.name + ' · ' + (i + 1)
          const color = planet ? b.color : selected.color
          const size = planet ? 18 + Math.min(9, b.active.length * 4 + Math.sqrt(b.changed)) : 17
          const action = () => planet ? enter(b.path) : setAgent(b.key)
          const chosen = planet ? current === b.path : agent === b.key
          return <g key={planet ? b.path : b.key} transform={`translate(${p.x} ${p.y}) scale(${p.scale})`}
            role="button" tabIndex={0} aria-label={label + ' · ' + b.state} aria-pressed={chosen}
            onMouseEnter={() => preview(label)} onMouseLeave={() => preview('')} onFocus={() => preview(label)} onBlur={() => preview('')}
            onClick={action} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); action() } }}>
            <title>{planet ? b.path : b.task}</title>
            <circle className="rim" r={size + 8} fill="transparent" stroke={chosen ? 'white' : light[b.state]} strokeOpacity={chosen ? 1 : 0.4}/>
            <circle r={size} fill={color} opacity={b.state === 'off' ? 0.72 : 1} style={{ filter: `drop-shadow(0 0 12px ${light[b.state]}90)` }}/>
            <circle r={size} fill="url(#shade)"/>
            {planet && b.changed > 0 && <ellipse rx={size * 1.48} ry={size * 0.26} transform="rotate(-27)" fill="none" stroke={color} strokeWidth="2" opacity=".8"><title>{b.changed} changed files</title></ellipse>}
            {planet && b.active.slice(0, 6).map((s, j, all) =>
              <g key={s.key} transform={`rotate(${j * 360 / all.length})`}><g className="moon"><circle cx={size + 13} r="6" fill={light[s.state]} onClick={e => { e.stopPropagation(); enter(b.path, s.key) }}><title>{s.name}</title></circle></g></g>)}
            {b.state !== 'off' && <circle className="pulse" r={size + 5} fill="none" stroke={light[b.state]} strokeWidth="3"/>}
            {(chosen || bodies.length <= 6 || b.state !== 'off') && <text y={size + 27}>{label.length > 15 ? label.slice(0, 14) + '…' : label}</text>}
          </g>
        })}
      </svg>
      <div className="sky-footer">
        <div className="flex gap-3"><span style={{ color: light.run }}>Working</span><span style={{ color: light.wait }}>Waiting</span><span style={{ color: light.failed }}>Issue</span></div>
        <span>{hover || <>Drag to rotate · Select {close ? 'a session' : 'a project'}</>}</span>
        {!close && repos.length > capacity && <div>
          <button disabled={!page} onClick={() => pick(sorted[(page - 1) * capacity].path)}>‹</button>
          {' '}Sector {page + 1} / {Math.ceil(repos.length / capacity)}{' '}
          <button disabled={(page + 1) * capacity >= repos.length} onClick={() => pick(sorted[(page + 1) * capacity].path)}>›</button>
        </div>}
      </div>
    </div>
    <aside className="overview-surface min-w-0 space-y-3 overflow-auto p-4 text-sm [overflow-wrap:anywhere]" aria-label="Orbit details">
      <h2 className="text-lg font-bold">{selected.name}</h2>
      <p>{selected.branch} · {selected.changed} changed · {ago(selected.last)}</p>
      <div className="flex flex-wrap gap-2">
        {!close && <button className={button} onClick={() => enter(selected.path)}>Explore project</button>}
        <button className={button} onClick={() => classic()}>Classic Map</button>
      </div>
      {(error || detail.error || remote.error || conflicts.error) && <p role="alert">{error || detail.error || remote.error || conflicts.error}</p>}
      {close && <div className="space-y-1">
        {!!conflicts.data?.length && <button className="block text-left underline" onClick={() => classic()}>Review {conflicts.data.length} overlapping files in Classic Map</button>}
        <h3 className="font-bold">Worktrees and remotes</h3>
        {detail.data?.worktrees.map(w => <button key={w.path} className="block text-left underline" title={w.path} onClick={() => classic(w.path)}>{w.branch || w.head || 'Detached'}</button>)}
        {remote.data?.remotes.map(r => <p key={r.name}>Remote · {r.name}</p>)}
      </div>}
      {selected.mail.map(o => <button key={o.branch} className="block text-left underline" onClick={() => open(o.run)}>{o.state} · {o.title}</button>)}
      {person && <div className="space-y-2 border-y border-rule py-3">
        <h3 className="font-bold">{person.name} · {person.model}</h3>
        <p className="max-h-40 overflow-auto whitespace-pre-wrap">{person.task}</p>
        {person.tokens && <p>{person.tokens.input.toLocaleString()} in · {person.tokens.output.toLocaleString()} out</p>}
        {person.ask && <p>{person.ask}</p>}
        <button className={button} onClick={() => open(person.run, person.chat)}>{person.run ? 'Open run in Roster' : 'Open chat in Roster'}</button>
      </div>}
      <h3 className="font-bold">Recent sessions · {selected.people.length}</h3>
      {close && selected.people.length > capacity && <p>Showing the first {capacity} sessions in orbit. All sessions are listed below.</p>}
      {(!sessions || !runs) && !error && <p>Reading activity…</p>}
      {sessions && runs && !selected.people.length && <p>No recorded sessions</p>}
      {selected.people.map((s, i) => <button key={s.key} onClick={() => enter(selected.path, s.key)}
        className="block w-full rounded-md p-2 text-left hover:bg-panel aria-pressed:bg-selected" aria-pressed={s.key === agent}>
        {i + 1}. {s.name} · {s.state === 'off' ? ago(s.time) : s.state === 'wait' ? 'Waiting for you' : s.state === 'run' ? 'Working' : 'Failed'}
        <span className="block truncate text-ink-2">{s.task}</span>
      </button>)}
    </aside>
  </section>
}
