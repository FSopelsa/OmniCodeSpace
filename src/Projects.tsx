import { useState } from 'react'
import type { project, ProjectItem as Item, ProjectList as List, ProjectSection as Section, Tree } from '../server/project.ts'
import type { StartRequest } from './Runs.tsx'
import { Reminder } from './Todo.tsx'
import { STATIC, button, post, primary, useJson } from './ui.tsx'

type Project = Awaited<ReturnType<typeof project>>
type Picked = { ref: string; line: number; text: string; revision: string }
type Context = 'vars' | 'params' | 'env'

const contextText: Record<Context, string> = {
  vars: 'Read the variables in the files this task names.',
  params: 'Read the parameters in the files this task names.',
  env: 'Read only the environment variable names in .env.example. Do not copy secret values.',
}

function FileTree({ nodes }: { nodes: Tree[] }) {
  return <ul className="pl-3">{nodes.map((node) => <li key={node.name} className="py-0.5 font-mono text-xs">{
    node.children ? <details><summary className="cursor-pointer rounded-sm">{node.name} <span className="text-ink-2">{node.count}</span></summary><FileTree nodes={node.children} /></details> : <span>{node.name}</span>
  }</li>)}</ul>
}

export function ProjectsView({ path, onStart }: { path: string; onStart: (request: StartRequest) => void }) {
  const [version, refresh] = useState(0)
  const { data, error } = useJson<Project>(`/api/project?path=${encodeURIComponent(path)}&v=${version}`, STATIC ? 0 : 5000)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const [profileRevision, setProfileRevision] = useState('')
  const [profile, setProfile] = useState({ title: '', subtitle: '', status: '', summary: '', usp: '' })
  const [listRef, setListRef] = useState('')
  const [section, setSection] = useState(-1)
  const [newTask, setNewTask] = useState('')
  const [ordered, setOrdered] = useState(false)
  const [picked, setPicked] = useState<Picked>()
  const [taskText, setTaskText] = useState('')
  const [context, setContext] = useState<Context[]>([])

  const act = async (url: string, body: object) => {
    setBusy(true)
    setProblem('')
    try {
      await post(url, { repo: path, ...body })
      refresh((n) => n + 1)
      return true
    } catch (e) {
      setProblem((e as Error).message)
      refresh((n) => n + 1)
      return false
    } finally { setBusy(false) }
  }

  if (!data) return <p className="p-5 text-ink-2">{error ?? 'Reading project…'}</p>
  const lists = data.lists ?? []
  const target = lists.find((list) => list.ref === listRef) ?? lists[0]
  const selection = picked && lists.find((list) => list.ref === picked.ref)
  const item = selection && picked && selection.revision === picked.revision
    ? selection.items.find((entry) => entry.line === picked.line && entry.text === picked.text)
    : undefined
  const sectionItems = (item && selection?.items.filter((entry) => entry.section === item.section)) || []
  const eligible = item && (!item.ordered || sectionItems.find((entry) => !entry.done)?.line === item.line)
  const profileFields = ['title', 'subtitle', 'status', 'summary', 'usp'] as const
  const selectTask = (list: List, task: Item) => {
    setPicked({ ref: list.ref, line: task.line, text: task.text, revision: list.revision })
    setTaskText(task.text)
    setContext([])
  }
  const changeTask = async (list: List, body: object) => {
    if (await act('/api/todo', { branch: list.ref || undefined, revision: list.revision, ...body })) setPicked(undefined)
  }
  const taskButton = (list: List, task: Item) => <button
    key={task.line}
    className={`block w-full border-b border-rule py-2 text-left text-sm ${picked?.ref === list.ref && picked.line === task.line ? 'bg-panel font-semibold' : ''}`}
    onClick={() => selectTask(list, task)}
  >
    <span aria-hidden="true">{task.done ? '☑ ' : '☐ '}</span>
    {task.position && <span className="mr-1 font-mono">{task.position}.</span>}
    <span className={task.done ? 'line-through' : ''}>{task.text}</span>
  </button>

  return <main className="min-w-0 overflow-y-auto p-4 lg:p-5">
    <header className="flex flex-wrap items-baseline gap-3">
      <h1 className="text-2xl font-extrabold">{data.title || path.split(/[\\/]/).at(-1)}</h1>
      {data.subtitle && <h2 className="text-lg font-semibold">{data.subtitle}</h2>}
      {data.status && <span className="rounded-full border border-ink px-2 text-xs font-semibold">{data.status}</span>}
    </header>
    {problem && <p role="alert" className="mt-3 text-stop">{problem}</p>}
    <div className="mt-4 grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(240px,320px)]">
      <div className="min-w-0 space-y-4">
        <section className="border border-rule bg-panel p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-extrabold">Idea</h3>
          {!STATIC && <div className="flex flex-wrap gap-2">
          <button className={button} onClick={() => { setProfile(Object.fromEntries(profileFields.map((key) => [key, data[key]])) as typeof profile); setProfileRevision(data.revision); setEditing(true) }}>Edit</button>
          <button className={primary} onClick={() => onStart({ repo: path, task: 'Draft .omni/project.md with a project title, optional subtitle, status, Summary and USP. Add suggested tasks under ## Suggested in TODO.md. Review the existing project first.' })}>Draft with an agent</button>
          </div>}
          </div>
          {editing ? <form onSubmit={async (event) => { event.preventDefault(); if (await act('/api/project', { ...profile, revision: profileRevision })) setEditing(false) }} className="mt-3 grid gap-2">
          {profileFields.map((key) => <label key={key} className="grid gap-1 text-sm font-semibold">
          {key === 'usp' ? 'USP' : key[0].toUpperCase() + key.slice(1)}{key === 'summary' || key === 'usp' ? <textarea value={profile[key]} onChange={(e) => setProfile({ ...profile, [key]: e.target.value })} rows={3} className="border border-ink-2 bg-sheet p-2 font-normal" /> : <input value={profile[key]} onChange={(e) => setProfile({ ...profile, [key]: e.target.value })} className="border border-ink-2 bg-sheet p-2 font-normal" />}
          </label>)}
          <div className="flex gap-2">
          <button disabled={busy} className={primary}>Save</button>
          <button type="button" className={button} onClick={() => setEditing(false)}>Cancel</button>
          </div>
          </form> : <dl className="mt-3 grid gap-3 sm:grid-cols-3">
          <div>
          <dt className="font-semibold">Summary</dt>
          <dd className="whitespace-pre-wrap text-sm">
          {data.summary || '—'}
          </dd>
          </div>
          <div>
          <dt className="font-semibold">USP</dt>
          <dd className="whitespace-pre-wrap text-sm">
          {data.usp || '—'}
          </dd>
          </div>
          <div>
          <dt className="font-semibold">Status</dt>
          <dd className="text-sm">
          {data.status || '—'}
          </dd>
          </div>
          </dl>}
          {!STATIC && data.share && <Reminder list={{ file: '.omni/project.md', share: data.share }} busy={busy} onShare={() => void act('/api/project/share', {})} />}
        </section>
        <div className="grid gap-4 lg:grid-cols-[minmax(180px,1fr)_minmax(0,2fr)]">
          <section className="min-w-0 border border-rule p-3"><h3 className="font-extrabold">Structure</h3><FileTree nodes={data.tree} /></section>
          <div className="min-w-0 space-y-4">
            {!STATIC && <form className="border border-rule p-3" onSubmit={async (event) => { event.preventDefault(); if (!target) return; if (await act('/api/todo', { branch: target.ref || undefined, revision: target.revision, section, op: 'add', text: newTask, ordered })) setNewTask('') }}>
          <h3 className="font-extrabold">Create a task</h3>
          <label className="sr-only" htmlFor="project-new-task">Task text</label>
          <input id="project-new-task" value={newTask} maxLength={300} onChange={(e) => setNewTask(e.target.value)} className="mt-2 w-full border border-ink-2 bg-sheet p-2" placeholder="What needs doing?" />
          <div className="mt-2 flex flex-wrap items-center gap-2">
          <label>Save to <select value={target?.ref ?? ''} onChange={(e) => { setListRef(e.target.value); setSection(-1) }} className="border border-ink-2 bg-sheet p-1">
          {lists.map((list) => <option key={list.ref} value={list.ref}>
          {list.label}
          </option>)}
          </select>
          </label>
          <label>Section <select value={section} onChange={(e) => setSection(Number(e.target.value))} className="border border-ink-2 bg-sheet p-1">
          <option value={-1}>General</option>
          {target?.sections.filter((entry) => entry.line !== -1).map((entry) => <option key={entry.line} value={entry.line}>
          {entry.title}
          </option>)}
          </select>
          </label>
          <label className="flex items-center gap-1">
          <input type="checkbox" checked={ordered} onChange={(e) => setOrdered(e.target.checked)} /> Ordered</label>
          <button disabled={busy || !newTask.trim() || !target?.writable} className={primary}>Add</button>
          </div>
          {target && !target.writable && <p className="text-sm text-ink-2">This branch has no linked worktree. Its list is read-only.</p>}
          </form>}
            <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
              {lists.flatMap((list) => list.ref ? [{ list, sections: list.sections, label: list.label, unheaded: true }] : [{ list, sections: list.sections.filter((entry) => entry.title.toLowerCase() !== 'suggested'), label: list.label, unheaded: true }, ...list.sections.filter((entry) => entry.title.toLowerCase() === 'suggested').map((entry) => ({ list, sections: [entry], label: 'Suggested', unheaded: false }))]).map(({ list, sections, label, unheaded }, laneIndex) => <section key={`${list.ref}:${laneIndex}`} className="min-w-0 border-t-4 border-ink p-2">
                <h3 className="break-all font-extrabold">{label}</h3>
                {sections.map((entry) => <div key={entry.line} className="mt-3">
                  <div className="flex flex-wrap items-center gap-2 border-b border-rule text-xs font-bold uppercase">
          <h4>
          {entry.title}
          </h4>
          {!STATIC && list.writable && <button className="underline" onClick={() => void changeTask(list, { section: entry.line, op: 'order', ordered: !entry.ordered })}>
          {entry.ordered ? 'Unorder' : 'Order'}
          </button>}
          </div>
                  {list.items.filter((task) => task.section === entry.line).map((task) => taskButton(list, task))}</div>)}
                {unheaded && !sections.some((entry) => entry.line === -1) && list.items.filter((task) => task.section === -1).map((task) => taskButton(list, task))}
                {list.items.length === 0 && <p className="mt-2 text-sm text-ink-2">No tasks.</p>}</section>)}
            </div>
          </div>
        </div>
      </div>
      <aside className="min-w-0 border-l border-rule pl-4" aria-label="Task details">
        {picked && !item ? <p role="alert" className="text-stop">This task changed. Select it again to continue.</p> : item && selection ? <>
          <p className="text-xs text-ink-2">
          {selection.label} · TODO.md line {item.line + 1}
          </p>
          <h3 className="mt-1 font-extrabold">Task</h3>
          <label className="mt-3 grid gap-1 text-sm font-semibold">Task description<textarea value={taskText} onChange={(e) => setTaskText(e.target.value)} rows={5} readOnly={STATIC || !selection.writable} className="border border-ink-2 bg-sheet p-2 font-normal" />
          </label>
          {!STATIC && selection.writable && <div className="mt-2 flex flex-wrap gap-2">
          <button disabled={busy || !taskText.trim()} className={button} onClick={async () => { await changeTask(selection, { op: 'edit', line: item.line, expect: picked!.text, text: taskText }) }}>Save task</button>
          <button disabled={busy} className={button} onClick={() => void changeTask(selection, { op: 'toggle', line: item.line, expect: picked!.text })}>
          {item.done ? 'Reopen' : 'Complete'}
          </button>
          {item.ordered && <>
          <button disabled={busy || sectionItems[0]?.line === item.line} className={button} onClick={() => void changeTask(selection, { op: 'move', line: item.line, expect: picked!.text, to: sectionItems[sectionItems.findIndex((entry) => entry.line === item.line) - 1]?.line })}>Up</button>
          <button disabled={busy || sectionItems.at(-1)?.line === item.line} className={button} onClick={() => void changeTask(selection, { op: 'move', line: item.line, expect: picked!.text, to: sectionItems[sectionItems.findIndex((entry) => entry.line === item.line) + 1]?.line })}>Down</button>
          </>}
          </div>}{!STATIC && <>
          <fieldset className="mt-4">
          <legend className="font-semibold">Give the agent</legend>
          <div className="flex flex-wrap gap-3">
          {(Object.keys(contextText) as Context[]).map((key) => <label key={key} className="flex items-center gap-1">
          <input type="checkbox" checked={context.includes(key)} onChange={(e) => setContext(e.target.checked ? [...context, key] : context.filter((value) => value !== key))} /> {key}
          </label>)}
          </div>
          </fieldset>
          <button disabled={!eligible || busy || !taskText.trim()} className={`${primary} mt-4`} onClick={() => onStart({ repo: path, task: [taskText.trim(), ...context.map((key) => contextText[key])].join('\n\n'), ...(selection.ref ? { baseRef: selection.ref } : {}) })}>Go</button>
          {!eligible && item.ordered && <p className="mt-2 text-sm text-ink-2">Complete earlier tasks first.</p>}
          </>}
          </> : <p className="text-sm text-ink-2">Select a task to view it here.</p>}
      </aside>
    </div>
  </main>
}
