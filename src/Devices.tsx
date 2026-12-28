import { useState } from 'react'
import type { Device, devices } from '../server/devices.ts'
import type { Commit } from '../server/git.ts'
import { deviceStanding, otherStanding } from './devices.ts'
import { HoverCard, useHover } from './parts.tsx'
import { Lamp, ago, button, post, useJson } from './ui.tsx'

const DID: Record<string, string> = { pull: 'pulled', merge: 'merged', commit: 'committed', rebase: 'rebased' }
const when = (date: string) => new Date(date).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function DeviceCard({ device: d }: { device: Device }) {
  const { report } = d
  return (
    <>
      <p className="text-base font-semibold">{d.name}{d.self && ', this device'}</p>
      <p className="text-ink-2">
        {report.branch ? `On ${report.branch}` : 'On no branch'} at <code className="font-mono font-semibold text-ink">{report.head.slice(0, 8)}</code>, {DID[report.event] ?? 'seen'} {when(report.at)}
      </p>
      <p><b>{deviceStanding(d)}</b>{d.target && <span className="text-ink-2">, compared with {d.target}</span>}</p>
      {d.others.map((o) => <p key={o.name}>{otherStanding(o)}</p>)}
      {d.missing.length > 0 && (
        <div className="border-t border-rule pt-2">
          <p className="text-ink-2">Missing{d.behind! > d.missing.length && `, the newest ${d.missing.length}`}</p>
          <ul>{d.missing.map((title, i) => <li key={i} className="truncate">{title}</li>)}</ul>
        </div>
      )}
      <p className="text-ink-2">Last reported {ago(report.at)}</p>
    </>
  )
}

// Which commits each device has, above the commit tracks.
export function Devices({ path, commits }: { path: string; commits: Commit[] }) {
  const [reads, setReads] = useState(0)
  const { data, error } = useJson<Awaited<ReturnType<typeof devices>>>(`/api/devices?path=${encodeURIComponent(path)}&read=${reads}`, 30_000)
  const { target, show, hide } = useHover()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const act = async (what: 'on' | 'off') => {
    setBusy(true)
    try {
      const { gone } = await post<{ gone?: boolean }>(`/api/devices/${what}`, { repo: path, name: name.trim() })
      setNote(gone === false ? "Turned off here. GitHub couldn't be reached, so this device's last report is still there." : '')
      setReads(reads + 1)
    } catch (e) {
      setNote((e as Error).message)
    }
    setBusy(false)
  }
  const github = data?.devices.find((d) => d.self)?.target
  const tip = github && commits.find((c) => c.refs.includes(github))
  const hovered = data?.devices.find((d) => `device:${d.name}` === target?.id)
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-rule px-4 py-2.5 text-sm">
      {!data && <p className="text-ink-2">{error ?? 'Checking your devices'}</p>}
      {data?.name && (
        <>
          {tip && <span className="text-ink-2">GitHub <b className="text-ink">{github.replace('origin/', '')}</b> <code className="font-mono">{tip.sha.slice(0, 7)}</code></span>}
          <ul className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {data.devices.map((d) => (
              <li key={d.name}>
                <button data-node={`device:${d.name}`} className="flex items-center gap-2 text-left hover:text-accent" onClick={(e) => show(e.currentTarget)} onFocus={(e) => show(e.currentTarget)} onBlur={hide}
                  onPointerEnter={(e) => { if (e.pointerType !== 'touch') show(e.currentTarget) }} onPointerLeave={hide}>
                  <Lamp on={d.self} label={d.self ? 'This device' : undefined} />
                  <b>{d.name}</b>
                  <span className="text-ink-2">{deviceStanding(d)}</span>
                </button>
              </li>
            ))}
          </ul>
          <button onClick={() => act('off')} disabled={busy} aria-label="Turn off this device" className={`${button} ml-auto`}>Turn off</button>
        </>
      )}
      {data && !data.name && (
        <form className="flex flex-wrap items-center gap-x-3 gap-y-2" onSubmit={(e) => { e.preventDefault(); act('on') }}>
          <label className="flex flex-wrap items-center gap-2 font-semibold">
            Name this device
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Desktop" maxLength={30} required className="workspace-input w-40 max-w-full text-sm font-normal" />
          </label>
          <button disabled={busy} className={button}>Turn on</button>
          <span className="text-ink-2">Shows which commits each of your devices has. In a public repo, this name and the name of the branch you're on become public.</span>
        </form>
      )}
      {(note || data?.error) && <p role="status" className="w-full text-ink-2 [overflow-wrap:anywhere]">{note || data?.error}</p>}
      {hovered && target && <HoverCard id="device-preview" node={target.node}><DeviceCard device={hovered} /></HoverCard>}
    </div>
  )
}
