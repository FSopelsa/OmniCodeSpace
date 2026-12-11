import { useRef, useState, type ReactNode } from 'react'
import type { ProjectItem, ProjectList } from '../server/project.ts'
import type { todo } from '../server/todo.ts'
import { button, post, primary, useJson } from './ui.tsx'

// todo() and, from the route, every to-do list in the project: this checkout's TODO.md first, then other branches'.
type List = Awaited<ReturnType<typeof todo>> & { lists: ProjectList[] }

// Finished items wait at the bottom of a list, folded away until opened.
export const Done = ({ count, children }: { count: number; children: ReactNode }) => count ? (
  <details className="mt-2">
    <summary className="cursor-pointer px-2 py-1 text-sm text-ink-2">Done ({count})</summary>
    {children}
  </details>
) : null

// The list lives in a file in git, so nobody else sees an edit until it's committed and pushed.
export function Reminder({ list, busy, onShare }: { list: Pick<List, 'file' | 'share'>; busy: boolean; onShare: () => void }) {
  const { changed, unpushed, upstream, ahead, remote, branch } = list.share
  if (!changed && !unpushed) return null
  const pushes = ahead + (changed ? 1 : 0)
  const where = upstream
    ? `Sharing pushes ${pushes === 1 ? '1 commit' : `${pushes} commits`} on ${branch} to ${upstream}.`
    : remote
      ? `${branch} isn't on a remote yet, so after the commit, push it once yourself.`
      : 'This repo has no remote, so the list stays on this PC. A commit still keeps its history.'
  return (
    <div role="status" className="mt-4 max-w-2xl border-2 border-wait p-3">
      <p className="font-semibold">{changed ? `Your edits to ${list.file} are only on this PC.` : `${list.file} is committed, but not on ${upstream} yet.`}</p>
      <p className="text-sm text-ink-2">{where}</p>
      <button onClick={onShare} disabled={busy} className={`${primary} mt-2`}>
        {changed ? (upstream ? 'Commit and push' : `Commit ${list.file}`) : 'Push'}
      </button>
    </div>
  )
}

export function TodoView({ path }: { path: string }) {
  const [version, setVersion] = useState(0)
  const { data, error } = useJson<List>(`/api/todo?path=${encodeURIComponent(path)}&v=${version}`, 5000)
  // Keeps the old list on screen while the one after an edit loads.
  const last = useRef<List | undefined>(undefined)
  if (data) last.current = data
  const list = data ?? last.current
  const [text, setText] = useState('')
  const [listRef, setListRef] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')

  const act = async (url: string, body: object) => {
    setBusy(true)
    setProblem('')
    try {
      await post(url, { repo: path, ...body })
      return true
    } catch (e: any) {
      setProblem(e.message)
      return false
    } finally {
      setBusy(false)
      setVersion((v) => v + 1)
    }
  }

  if (!list) return <p className="p-5 text-ink-2">{error ?? `Reading ${path}`}</p>
  const open = list.items.filter((i) => !i.done).length
  const target = list.lists.find((l) => l.ref === listRef) ?? list.lists[0]
  const headed = target.sections.filter((s) => s.line >= 0)
  // The revision makes the server refuse an edit to a list that changed since it was shown.
  const change = (l: ProjectList, body: object) => act('/api/todo', { branch: l.ref || undefined, revision: l.revision, ...body })
  const row = (l: ProjectList, n: number, item: ProjectItem) => (
    <li key={`${item.line}:${item.text}`} className="flex items-baseline gap-2 border-t border-rule py-1.5">
      <input id={`todo-${n}-${item.line}`} type="checkbox" checked={item.done} disabled={busy || !l.writable} onChange={() => change(l, { op: 'toggle', line: item.line, expect: item.text })} className="size-4 flex-none accent-ink" />
      <label htmlFor={`todo-${n}-${item.line}`} className={`min-w-0 flex-1 break-words ${item.done ? 'text-ink-2 line-through' : ''}`}>
        {item.position && <span className="mr-1 font-mono text-ink-2 tabular-nums">{item.position}.</span>}{item.text}
      </label>
      {l.writable && <button onClick={() => change(l, { op: 'remove', line: item.line, expect: item.text })} disabled={busy} aria-label={`Remove ${item.text}`} className={button}>Remove</button>}
    </li>
  )

  return (
    <section className="min-w-0 p-5 lg:overflow-y-auto">
      <h1 className="text-xl font-semibold">To-do</h1>
      <p className="text-ink-2">
        {list.exists ? `${open} open and ${list.items.length - open} done, in ${list.file}. Agents read and update the same file.` : `Nothing yet. The first to-do creates ${list.file} in this project.`}
      </p>
      <Reminder list={list} busy={busy} onShare={() => act('/api/todo/share', {})} />
      {problem && <p role="alert" className="mt-3 max-w-2xl font-semibold text-stop">{problem}</p>}

      <form
        onSubmit={async (e) => {
          e.preventDefault()
          const section = Number(new FormData(e.currentTarget).get('section') ?? -1)
          if (await change(target, { op: 'add', text, section })) setText('')
        }}
        className="mt-4 flex max-w-2xl flex-wrap gap-2"
      >
        <label htmlFor="new-todo" className="sr-only">New to-do</label>
        <input id="new-todo" value={text} maxLength={300} placeholder="What needs doing?" onChange={(e) => setText(e.target.value)} className="workspace-input min-w-0 flex-1" />
        {list.lists.length > 1 && (
          <select value={target.ref} onChange={(e) => setListRef(e.target.value)} aria-label="List" className="workspace-input min-w-0">
            {list.lists.map((l) => <option key={l.ref} value={l.ref}>{l.ref ? l.label : 'This checkout'}</option>)}
          </select>
        )}
        {headed.length > 0 && (
          <select key={`${target.ref}:${target.revision}`} name="section" defaultValue={-1} aria-label="Section" className="workspace-input min-w-0">
            <option value={-1}>Top of the list</option>
            {headed.map((s) => <option key={s.line} value={s.line}>{s.title}</option>)}
          </select>
        )}
        <button disabled={busy || !text.trim() || !target.writable} className={primary}>Add</button>
      </form>
      {!target.writable && <p className="mt-2 max-w-2xl text-sm text-ink-2">{target.label} has no worktree on this PC, so its list is read-only.</p>}

      {list.lists.map((l, n) => (
        <section key={l.ref} aria-label={l.ref ? `To-do list on ${l.label}` : 'To-do list in this checkout'} className="mt-5 max-w-2xl">
          {list.lists.length > 1 && (
            <h2 className="font-semibold [overflow-wrap:anywhere]">
              {l.ref ? l.label : 'This checkout'}
              {l.ref && <span className="ml-2 text-sm font-normal text-ink-2">{l.writable ? 'in its worktree' : 'read-only, no worktree here'}</span>}
            </h2>
          )}
          {l.sections.map((s) => {
            const pending = l.items.filter((item) => item.section === s.line && !item.done)
            return pending.length > 0 && (
              <div key={s.line} className="mt-3">
                {s.title && <h3 className="text-sm font-semibold text-ink-2">{s.title}</h3>}
                <ul>{pending.map((item) => row(l, n, item))}</ul>
              </div>
            )
          })}
          {!l.items.some((item) => !item.done) && <p className="mt-2 text-sm text-ink-2">{l.items.length ? 'Everything here is done.' : 'No tasks.'}</p>}
          <Done count={l.items.filter((item) => item.done).length}>
            <ul>{l.items.filter((item) => item.done).map((item) => row(l, n, item))}</ul>
          </Done>
        </section>
      ))}

      <h2 className="mt-8 font-semibold">From comments in the code</h2>
      <p className="max-w-2xl text-sm text-ink-2">TODO and FIXME comments in tracked files, read live from git. To change one, edit its comment.</p>
      {list.code.length === 0 && <p className="mt-2 text-ink-2">None found.</p>}
      <ul className="mt-2 max-w-3xl">
        {list.code.map((c) => (
          <li key={`${c.file}:${c.line}`} className="border-t border-rule py-1.5">
            <span className="block font-mono text-code break-all text-ink-2">{c.file}:{c.line} {c.tag}</span>
            <span className="break-words">{c.text}</span>
          </li>
        ))}
      </ul>
      {list.code.length === 200 && <p className="mt-2 text-sm text-ink-2">Showing the first 200.</p>}
    </section>
  )
}
