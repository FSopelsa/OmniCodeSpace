import { useRef, useState, type ReactNode } from 'react'
import type { TodoItem, TodoList, TodoView as List } from '../server/todo.ts'
import { commentTask, MAX_TEXT, taskText } from './project-tasks.ts'
import { STATIC, button, post, primary, useJson } from './ui.tsx'

// A newline cannot occur in a heading, even in a hand-edited list.
const NEW_SECTION = '\n'

export function TaskSection({ list, current }: { list: TodoList; current?: string }) {
  const [{ value, create }, setChoice] = useState({ value: current ?? '', create: false })
  const headings = list.sections.filter((s) => s.title)
  const targets = list.targets ?? []
  const missing = value && value !== NEW_SECTION && !headings.some((s) => s.title === value) && !targets.includes(value)
  return <>
    <select name={create ? 'newSection' : 'section'} value={value} onChange={(e) => setChoice({ value: e.target.value, create: targets.includes(e.target.value) })} aria-label={current === undefined ? 'Section' : 'Move to section'} className="workspace-input min-w-0 max-w-full">
      <option value="">General</option>
      {headings.map((s) => <option key={s.title} value={s.title}>{s.title}</option>)}
      {missing && <option value={value}>{value} (removed)</option>}
      <option value={NEW_SECTION}>New section…</option>
      {!!targets.length && <optgroup label="Worktrees">{targets.map((title) => <option key={title} value={title}>{title}</option>)}</optgroup>}
    </select>
    {value === NEW_SECTION && <input name="heading" required maxLength={MAX_TEXT} aria-label="Section name" placeholder="Feature or section name" className="workspace-input min-w-0" />}
  </>
}

export function taskSection(form: HTMLFormElement) {
  const data = new FormData(form)
  if (data.has('heading')) return { newSection: data.get('heading') }
  if (data.has('newSection')) return { newSection: data.get('newSection') }
  return { section: data.get('section') }
}

export function CollectTasks({ source, target, busy, onCollect }: { source: TodoList; target: TodoList; busy: boolean; onCollect: (body: object) => void }) {
  return <div className="mt-2 text-sm text-ink-2">
    <p>Changes from {source.label}. The original stays untouched.</p>
    <button className={button} disabled={busy || !target.writable} onClick={() => onCollect({ op: 'collect', source: source.ref, sourceRevision: source.revision })}>
      Add {source.items.length} {source.items.length === 1 ? 'task' : 'tasks'} to {target.label}
    </button>
  </div>
}

// Finished items wait at the bottom of a list, folded away until opened.
export const Done = ({ count, children }: { count: number; children: ReactNode }) => count ? (
  <details className="mt-2">
    <summary className="cursor-pointer px-2 py-1 text-sm text-ink-2">Done ({count})</summary>
    {children}
  </details>
) : null

// The list lives in a file in git, so nobody else sees an edit until it's committed and pushed.
export function Reminder({ list, busy, onShare }: { list: Pick<List, 'file' | 'share'>; busy: boolean; onShare: () => void }) {
  if (!list.share) return null
  const { changed, unpushed, incoming, upstream, ahead, remote, branch } = list.share
  if (!changed && !unpushed && !incoming) return null
  const pushes = ahead + (changed ? 1 : 0)
  const where = upstream
    ? `Sharing pushes ${pushes === 1 ? '1 commit' : `${pushes} commits`} on ${branch} to ${upstream}.`
    : remote
      ? `${branch} isn't on a remote yet, so after the commit, push it once yourself.`
      : 'This repo has no remote, so the list stays on this PC. A commit still keeps its history.'
  return (
    <div role="status" className="mt-4 max-w-2xl border-2 border-wait p-3">
      {incoming && <p className="font-semibold [overflow-wrap:anywhere]">{list.file} changed on {upstream}. Review incoming changes before sharing.</p>}
      {(changed || unpushed) && <>
        <p className="font-semibold">{changed ? `Your edits to ${list.file} are only on this PC.` : `${list.file} is committed, but not on ${upstream} yet.`}</p>
        <p className="text-sm text-ink-2">{where}</p>
        <button onClick={onShare} disabled={busy} className={`${primary} mt-2`}>
          {changed ? (upstream ? 'Commit and push' : `Commit ${list.file}`) : 'Push'}
        </button>
      </>}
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
  const target = list.lists[0]
  const listed = new Set(target.items.map((item) => taskText(item.text)))
  const open = target.items.filter((i) => !i.done).length
  // The revision makes the server refuse an edit to a list that changed since it was shown.
  const change = (body: object) => act('/api/todo', { revision: target.revision, ...body })
  const row = (l: TodoList, n: number, item: TodoItem) => (
    <li key={`${item.line}:${item.text}`} className="flex items-baseline gap-2 border-t border-rule py-1.5">
      <input id={`todo-${n}-${item.line}`} type="checkbox" checked={item.done} disabled={busy || !l.writable} onChange={() => change({ op: 'toggle', line: item.line })} className="size-4 flex-none accent-ink" />
      <label htmlFor={`todo-${n}-${item.line}`} className={`min-w-0 flex-1 break-words ${item.done ? 'text-ink-2 line-through' : ''}`}>
        {item.position && <span className="mr-1 font-mono text-ink-2 tabular-nums">{item.position}.</span>}{item.text}
      </label>
      {l.writable && <button onClick={() => change({ op: 'remove', line: item.line })} disabled={busy} aria-label={`Remove ${item.text}`} className={button}>Remove</button>}
    </li>
  )

  return (
    <section className="min-w-0 p-5 lg:overflow-y-auto">
      <h1 className="text-xl font-semibold">To-do</h1>
      <p className="text-ink-2">
        {open} open and {target.items.length - open} done in {list.file}{!STATIC && ` on ${target.label}`}.
      </p>
      {!STATIC && <Reminder list={list} busy={busy} onShare={() => act('/api/todo/share', {})} />}
      {problem && <p role="alert" className="mt-3 max-w-2xl font-semibold text-stop">{problem}</p>}

      {!STATIC && target.writable && <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (await change({ op: 'add', text, ...taskSection(e.currentTarget) })) setText('')
        }}
        className="mt-4 flex max-w-2xl flex-wrap gap-2"
      >
        <label htmlFor="new-todo" className="sr-only">New to-do</label>
        <input id="new-todo" value={text} maxLength={MAX_TEXT} placeholder="What needs doing?" onChange={(e) => setText(e.target.value)} className="workspace-input min-w-0 flex-1" />
        <TaskSection list={target} />
        <button disabled={busy || !text.trim() || !target.writable} className={primary}>Add</button>
      </form>}
      {!STATIC && !target.writable && <p className="mt-2 max-w-2xl text-sm text-ink-2">Check out {target.label} to edit the shared list.</p>}

      {list.lists.map((l, n) => (
        <section key={l.ref} aria-label={l.ref ? `Changes on ${l.label}` : 'Shared to-do list'} className="mt-5 max-w-2xl">
          {list.lists.length > 1 && (
            <h2 className="font-semibold [overflow-wrap:anywhere]">
              {l.heading || 'Shared tasks'}
            </h2>
          )}
          {!STATIC && l.ref && <CollectTasks source={l} target={target} busy={busy} onCollect={(body) => void change(body)} />}
          {l.sections.map((s) => {
            const pending = l.items.filter((item) => item.section === s.title && !item.done)
            return pending.length > 0 && (
              <div key={s.title} className="mt-3">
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
        {list.code.map((c) => {
          const task = commentTask(c)
          const added = listed.has(task)
          return (
            <li key={`${c.file}:${c.line}`} className="flex flex-wrap items-center gap-2 border-t border-rule py-1.5">
              <div className="min-w-0 flex-auto basis-64">
                <span className="block font-mono text-code break-all text-ink-2">{c.file}:{c.line} {c.tag}</span>
                <span className="break-words">{c.text}</span>
              </div>
              {!STATIC && target.writable && <button className={button} title={task} disabled={busy || added}
                aria-label={`${added ? 'On list' : 'Add to list'} ${c.file}:${c.line}`}
                onClick={() => void change({ op: 'add', text: task })}>{added ? 'On list' : 'Add to list'}</button>}
            </li>
          )
        })}
      </ul>
      {list.code.length === 200 && <p className="mt-2 text-sm text-ink-2">Showing the first 200.</p>}
    </section>
  )
}
