import { useState } from 'react'
import type { draftSuggestions, project, Tree } from '../server/project.ts'
import type { TodoItem as Item, TodoList as List, TodoView } from '../server/todo.ts'
import type { Run } from '../server/runs.ts'
import type { StartRequest } from './Runs.tsx'
import { isSuggested, MAX_TEXT, pickedTask, type Picked } from './project-tasks.ts'
import { CollectTasks, Done, Reminder, TaskSection, taskSection } from './Todo.tsx'
import { STATIC, button, post, primary, useJson } from './ui.tsx'

type Project = Awaited<ReturnType<typeof project>>
type Context = 'vars' | 'params' | 'env'

const contextText: Record<Context, string> = {
  vars: 'Read the variables in the files this task names.',
  params: 'Read the parameters in the files this task names.',
  env: 'Read only the environment variable names in .env.example. Do not copy secret values.',
}

// Omni copies the drafted profile into the checkout when the run ends, so the agent must keep this exact shape.
const PROFILE_TASK = `Review the project first. Then write .omni/project.md in exactly this shape:

---
title: "Project name"
subtitle: "Optional one-line subtitle"
status: "Idea, Early, Active or Mature"
---

## Summary
A short paragraph on what the project is and who it is for.

## USP
What makes it different.

## More information
- [README](README.md): what the reader finds there, in a few words

## Key files
- \`path/to/file\`: why a newcomer should read it first

List the docs that explain the project in more depth under More information, and up to ten files that matter most under Key files, each with one line on why. Link only files that exist. If there is no code yet, use the documents, including PDFs. Write only what the files support, and leave a section empty otherwise. If the file already has a title, keep it. Don't use ## headings inside these sections. Write no other file and don't commit: Omni copies this file into the project when the run finishes. Use the Read, Glob, Grep and Write tools, and run each shell command on its own, without cd, heredocs or loops.`

// Overrides the planner's own instructions, which also ask for a written plan.
const SUGGEST_TASK = `Suggest the next tasks for this project. Read its docs, plans, TODO.md and code first, and work out what matters most now.

Add three to eight tasks as "- [ ] task" lines under ## Suggested in TODO.md, most important first. Create the file or the heading if it is missing. Make each task one concrete line that someone can start on. Skip anything already listed, done or built. Leave the rest of the file as it is.

Change only TODO.md. Don't write a plan file, and don't commit: the owner picks which suggestions to keep. Run each shell command on its own, without cd, heredocs or loops.`

export function DraftTasks({ repo, runId, onAdded }: { repo: string; runId?: string; onAdded?: (message: string) => void }) {
  const [version, refresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [notice, setNotice] = useState('')
  const { data, error } = useJson<Awaited<ReturnType<typeof draftSuggestions>>>(`/api/project/drafts?path=${encodeURIComponent(repo)}&v=${version}`, 5000)
  return <>
    {(problem || error) && <p role="alert" className="mt-2 text-sm text-stop">{problem || error}</p>}
    {notice && <p role="status" className="mt-2 text-sm">{notice}</p>}
    {data?.filter((draft) => !runId || draft.id === runId).map(({ id, branch, revision, mainRevision, home, items }) =>
      <form key={`${id}:${revision}:${mainRevision}`} className="mt-3 rounded-xl border border-rule p-4 text-sm [overflow-wrap:anywhere]" onSubmit={async (event) => {
        event.preventDefault()
        const lines = new FormData(event.currentTarget).getAll('line').map(Number)
        setNotice('')
        if (!lines.length) return setProblem('Select at least one suggestion.')
        setBusy(true)
        setProblem('')
        try {
          const { added } = await post<{ added: number }>('/api/project/drafts', { repo, id, revision, mainRevision, lines })
          const message = `Added ${added} ${added === 1 ? 'task' : 'tasks'} to TODO.md on ${home}. Changes are local and uncommitted.`
          if (onAdded) onAdded(message)
          else setNotice(message)
        } catch (e) {
          setProblem((e as Error).message)
        } finally {
          setBusy(false)
          refresh((v) => v + 1)
        }
      }}>
        <fieldset disabled={busy || !mainRevision}>
          <legend className="font-semibold">Suggested tasks</legend>
          <p className="mb-2 text-xs text-ink-2">{branch}</p>
          {items.map(({ line, text }) => <label key={line} className="flex items-start gap-2 py-1">
            <input type="checkbox" className="mt-1" name="line" value={line} /> {text}
          </label>)}
          <p className="my-2 text-xs text-ink-2">{mainRevision ? 'Selected tasks go under Suggested in TODO.md. The draft stays intact for review.' : `Check out ${home} in this project or a linked worktree to add suggestions.`}</p>
          <button className={primary}>Add selected to {home}</button>
        </fieldset>
      </form>)}
  </>
}

function FileTree({ nodes }: { nodes: Tree[] }) {
  return <ul className="pl-3">{nodes.map((node) => <li key={node.name} className="py-0.5 font-mono text-xs">{
    node.children ? <details><summary className="cursor-pointer rounded-sm">{node.name} <span className="text-ink-2">{node.count}</span></summary><FileTree nodes={node.children} /></details> : <span>{node.name}</span>
  }</li>)}</ul>
}

export function ProjectsView({ path, onStart, onOpenRun }: { path: string; onStart: (request: StartRequest) => void; onOpenRun: (id: string) => void }) {
  const [version, refresh] = useState(0)
  const [notice, setNotice] = useState('')
  const { data, error } = useJson<Project>(`/api/project?path=${encodeURIComponent(path)}&v=${version}`, STATIC ? 0 : 5000)
  const { data: todo, error: todoError } = useJson<TodoView>(`/api/todo?path=${encodeURIComponent(path)}&v=${version}`, STATIC ? 0 : 5000)
  const { data: runs } = useJson<Run[]>(STATIC ? null : `/api/runs?v=${version}`, 5000)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const [profileRevision, setProfileRevision] = useState('')
  const [profile, setProfile] = useState({ title: '', subtitle: '', status: '', summary: '', usp: '', more: '', files: '' })
  const [newTask, setNewTask] = useState('')
  const [ordered, setOrdered] = useState(false)
  const [picked, setPicked] = useState<Picked>()
  const [taskText, setTaskText] = useState('')
  const [context, setContext] = useState<Context[]>([])

  const act = async (url: string, body: object) => {
    setBusy(true)
    setNotice('')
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

  if (!data || !todo) return <p className="p-5 text-ink-2">{error ?? todoError ?? 'Reading project…'}</p>
  const { lists } = todo
  const target = lists[0]
  const selection = picked && lists.find((list) => list.ref === picked.list.ref)
  const item = selection && picked && pickedTask(selection, picked)
  const sectionItems = (item && selection?.items.filter((entry) => entry.section === item.section)) || []
  const baseRef = selection?.ref || selection?.sections.find((s) => s.title === item?.section)?.ref
  const eligible = item && (!item.ordered || sectionItems.find((entry) => !entry.done)?.line === item.line)
  const profileFields = ['title', 'subtitle', 'status', 'summary', 'usp', 'more', 'files'] as const
  const LABEL: Record<string, string> = { usp: 'USP', more: 'More information', files: 'Key files' }
  const draft = runs?.filter((run) => run.repo === path && run.draftProfile).sort((a, b) => b.started.localeCompare(a.started))[0]
  const drafting = draft?.status === 'running' || draft?.status === 'waiting'
  // A run can finish while its result couldn't be used, which only its last error line says.
  const draftProblem = draft?.status === 'failed' ? 'The agent run failed.' : draft?.status === 'finished' ? draft.lines.findLast((line) => line.kind === 'error' && line.text.startsWith('After the run: '))?.text.slice('After the run: '.length) : undefined
  const draftStatus = draft && (drafting || draftProblem) && <p role={drafting ? 'status' : 'alert'} className={`mt-2 text-sm ${drafting ? 'text-ink-2' : 'text-stop'}`}>
    {drafting ? `An agent is ${draft.agent ? 'looking for tasks to suggest' : 'filling in the profile'}. The result shows up here.` : draftProblem} <button className="underline" onClick={() => onOpenRun(draft.id)}>Open the run</button>
  </p>
  const fillProfile = () => {
    if (profileFields.some((key) => key !== 'title' && data[key]) && !window.confirm('Replace the current project profile with a new one from the agent?')) return
    void act('/api/runs', { tool: 'Claude Code', model: 'haiku', task: PROFILE_TASK, draftProfile: true })
  }
  const suggestTasks = () => void act('/api/runs', { tool: 'Claude Code', model: 'opus', agent: { scope: 'built-in', name: 'planner' }, task: SUGGEST_TASK, draftTasks: true })
  const selectTask = (list: List, task: Item) => {
    setPicked({ list, task })
    setTaskText(task.text)
    setContext([])
  }
  const changeTask = async (body: object) => {
    if (await act('/api/todo', { revision: target.revision, ...body }) && 'line' in body) setPicked(undefined)
  }
  const taskButton = (list: List, task: Item) => <button
    key={task.line}
    aria-current={task === item}
    className={`flex w-full gap-2 border-b border-rule px-2 py-2 text-left text-sm ${task === item ? 'bg-panel shadow-[inset_3px_0_0_var(--color-ink)]' : ''}`}
    onClick={() => selectTask(list, task)}
  >
    {/* 5px centres the 10px box on the first 20px line. */}
    <span aria-hidden="true" className={`mt-[5px] size-2.5 flex-none rounded-[2px] border-[1.5px] border-ink-2 ${task.done ? 'bg-ink-2' : ''}`} />
    {task.position && <span className="font-mono text-ink-2 tabular-nums">{task.position}.</span>}
    <span className={`min-w-0 ${task.done ? 'text-ink-2 line-through' : ''}`}>{task.done && <span className="sr-only">Done: </span>}{task.text}</span>
  </button>

  return <div className="min-w-0 p-4 sm:px-6 lg:overflow-y-auto lg:py-6">
    <header className="[overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-3xl leading-tight font-bold tracking-tight">{data.title || path.split(/[\\/]/).at(-1)}</h1>
        {data.status && <span className="rounded-md bg-panel px-2 py-0.5 text-xs font-medium text-ink-2">{data.status}</span>}
      </div>
      {data.subtitle && <p className="mt-1 text-ink-2">{data.subtitle}</p>}
    </header>
    {problem && <p role="alert" className="mt-3 text-stop">{problem}</p>}
    <div className="mt-4 grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(240px,320px)]">
      <div className="min-w-0 space-y-4">
        <section className="overview-surface p-4 sm:p-5 [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Project profile</h2>
          {!STATIC && <div className="flex flex-wrap gap-2">
          <button className={button} onClick={() => { setProfile(Object.fromEntries(profileFields.map((key) => [key, data[key]])) as typeof profile); setProfileRevision(data.revision); setEditing(true) }}>Edit</button>
          <button className={primary} disabled={busy || drafting} onClick={fillProfile}>Fill in with an agent</button>
          </div>}
          </div>
          {!draft?.agent && draftStatus}
          {editing ? <form onSubmit={async (event) => { event.preventDefault(); if (await act('/api/project', { ...profile, revision: profileRevision })) setEditing(false) }} className="mt-3 grid gap-2">
          {profileFields.map((key) => <label key={key} className="grid gap-1 text-sm font-medium">
          {LABEL[key] ?? key[0].toUpperCase() + key.slice(1)}{['summary', 'usp', 'more', 'files'].includes(key) ? <textarea value={profile[key]} onChange={(e) => setProfile({ ...profile, [key]: e.target.value })} rows={3} className="workspace-input font-normal" /> : <input value={profile[key]} onChange={(e) => setProfile({ ...profile, [key]: e.target.value })} className="workspace-input font-normal" />}
          </label>)}
          <div className="flex gap-2">
          <button disabled={busy} className={primary}>Save</button>
          <button type="button" className={button} onClick={() => setEditing(false)}>Cancel</button>
          </div>
          </form> : <dl className="mt-4 grid gap-4 leading-relaxed md:grid-cols-2 md:gap-x-6">
          <div>
          <dt className="font-medium">Summary</dt>
          <dd className="max-w-[72ch] whitespace-pre-wrap text-sm text-ink-2">
          {data.summary || '—'}
          </dd>
          </div>
          <div>
          <dt className="font-medium">USP</dt>
          <dd className="max-w-[72ch] whitespace-pre-wrap text-sm text-ink-2">
          {data.usp || '—'}
          </dd>
          </div>
          {data.more && <div className="md:col-span-2">
          <dt className="font-medium">More information</dt>
          <dd className="whitespace-pre-wrap text-sm">{data.more}</dd>
          </div>}
          {data.files && <div className="md:col-span-2">
          <dt className="font-medium">Key files</dt>
          <dd className="whitespace-pre-wrap font-mono text-xs">{data.files}</dd>
          </div>}
          </dl>}
          {!STATIC && data.share && <Reminder list={{ file: '.omni/project.md', share: data.share }} busy={busy} onShare={() => void act('/api/project/share', {})} />}
        </section>
        <div className="grid gap-4 lg:grid-cols-[minmax(180px,1fr)_minmax(0,2fr)]">
          <section className="min-w-0 rounded-xl border border-rule p-4 [overflow-wrap:anywhere]"><h3 className="font-semibold">Structure</h3><FileTree nodes={data.tree} /></section>
          <div className="min-w-0 space-y-4">
            {!STATIC && target.writable && <form className="rounded-xl border border-rule p-4" onSubmit={async (event) => { event.preventDefault(); if (await act('/api/todo', { revision: target.revision, ...taskSection(event.currentTarget), op: 'add', text: newTask, ordered })) setNewTask('') }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Create a task in TODO.md on {target.label}</h3>
          <button type="button" className={button} disabled={busy || drafting} onClick={suggestTasks}>Suggest tasks</button>
          </div>
          <label className="sr-only" htmlFor="project-new-task">Task text</label>
          <input id="project-new-task" value={newTask} maxLength={MAX_TEXT} onChange={(e) => setNewTask(e.target.value)} className="workspace-input mt-2 w-full text-sm" placeholder="What needs doing?" />
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <TaskSection list={target} />
          <label className="flex items-center gap-2">
          <input type="checkbox" checked={ordered} onChange={(e) => setOrdered(e.target.checked)} /> Ordered</label>
          <button disabled={busy || !newTask.trim() || !target?.writable} className={primary}>Add</button>
          </div>
          </form>}
            {!STATIC && !target.writable && <p className="text-sm text-ink-2">Check out {target.label} to edit the shared list.</p>}
            {draft?.agent && draftStatus}
            {notice && <p role="status" className="text-sm">{notice}</p>}
            {!STATIC && target.writable && <Reminder list={todo} busy={busy} onShare={() => void act('/api/todo/share', {})} />}
            {!STATIC && <DraftTasks repo={path} onAdded={(message) => { setNotice(message); refresh((n) => n + 1) }} />}
            <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
              {lists.flatMap((list) => list.ref ? [{ list, sections: list.sections, label: list.label }] : [
                { list, sections: list.sections.filter((entry) => !isSuggested(entry.title)), label: list.label },
                ...list.sections.filter((entry) => isSuggested(entry.title)).map((entry) => ({ list, sections: [entry], label: 'Suggested' })),
              ]).map(({ list, sections, label }, laneIndex) => <section key={`${list.ref}:${laneIndex}`} className="min-w-0 border-t border-rule pt-2">
                <h3 className="px-2 font-semibold [overflow-wrap:anywhere]">{label}</h3>
                {!STATIC && list.ref && <CollectTasks source={list} target={target} busy={busy} onCollect={(body) => void changeTask(body)} />}
                {sections.map((entry) => <div key={entry.title} className="mt-3">
                  <div className="flex flex-wrap items-center gap-2 border-b border-rule px-2 pb-1 text-xs font-medium text-ink-2">
          {entry.title && <h4>
          {entry.title}
          </h4>}
          {!STATIC && list.writable && <button className="underline" onClick={() => void changeTask({ section: entry.title, op: 'order', ordered: !entry.ordered })}>
          {entry.ordered ? 'Unorder' : 'Order'}
          </button>}
          </div>
                  {list.items.filter((task) => task.section === entry.title && !task.done).map((task) => taskButton(list, task))}</div>)}
                {list.items.length === 0 && <p className="mt-2 px-2 text-sm text-ink-2">No tasks.</p>}
                {/* Finished tasks of this lane's sections, folded at its bottom. */}
                {(() => {
                  const done = list.items.filter((task) => task.done && sections.some((entry) => entry.title === task.section))
                  return <Done count={done.length}>{done.map((task) => taskButton(list, task))}</Done>
                })()}</section>)}
            </div>
          </div>
        </div>
      </div>
      <aside className="min-w-0 border-l border-rule pl-4" aria-label="Task details">
        {picked && !item ? <p role="alert" className="text-stop">This task changed. Select it again to continue.</p> : item && selection ? <>
          <p className="text-xs text-ink-2">
          {selection.label} · TODO.md line {item.line + 1}
          </p>
          <h3 className="mt-1 font-semibold">Task</h3>
          <label className="mt-3 grid gap-1 text-sm font-medium">Task description<textarea value={taskText} onChange={(e) => setTaskText(e.target.value)} rows={5} readOnly={STATIC || !selection.writable} className="workspace-input font-normal" />
          </label>
          {!STATIC && selection.writable && <div className="mt-2 flex flex-wrap gap-2">
          <button disabled={busy || !taskText.trim()} className={button} onClick={async () => { await changeTask({ op: 'edit', line: item.line, text: taskText }) }}>Save task</button>
          <button disabled={busy} className={button} onClick={() => void changeTask({ op: 'toggle', line: item.line })}>
          {item.done ? 'Reopen' : 'Complete'}
          </button>
          {item.ordered && <>
          <button disabled={busy || sectionItems[0]?.line === item.line} className={button} onClick={() => void changeTask({ op: 'move', line: item.line, to: sectionItems[sectionItems.findIndex((entry) => entry.line === item.line) - 1]?.line })}>Up</button>
          <button disabled={busy || sectionItems.at(-1)?.line === item.line} className={button} onClick={() => void changeTask({ op: 'move', line: item.line, to: sectionItems[sectionItems.findIndex((entry) => entry.line === item.line) + 1]?.line })}>Down</button>
          </>}
          </div>}
          {!STATIC && selection.writable && <form className="mt-3 flex flex-wrap gap-2 text-sm" onSubmit={(event) => {
            event.preventDefault()
            void changeTask({ op: 'relocate', line: item.line, ...taskSection(event.currentTarget) })
          }}>
            <TaskSection key={picked.task.line} list={selection} current={item.section} />
            <button disabled={busy || taskText !== item.text} className={button}>Move to section</button>
          </form>}
          {!STATIC && <>
          <fieldset className="mt-4">
          <legend className="font-medium">Give the agent</legend>
          <div className="flex flex-wrap gap-3">
          {(Object.keys(contextText) as Context[]).map((key) => <label key={key} className="flex items-center gap-1">
          <input type="checkbox" checked={context.includes(key)} onChange={(e) => setContext(e.target.checked ? [...context, key] : context.filter((value) => value !== key))} /> {key}
          </label>)}
          </div>
          </fieldset>
          {baseRef && <p className="mt-2 text-sm text-ink-2">Start from {baseRef.replace(/^refs\/(heads|remotes)\//, '')}</p>}
          <button disabled={!eligible || busy || !taskText.trim()} className={`${primary} mt-4`} onClick={() => onStart({ repo: path, task: [taskText.trim(), ...context.map((key) => contextText[key])].join('\n\n'), baseRef })}>Go</button>
          {!eligible && item.ordered && <p className="mt-2 text-sm text-ink-2">Complete earlier tasks first.</p>}
          </>}
          </> : <p className="text-sm text-ink-2">Select a task to edit it, complete it or give it to an agent.</p>}
      </aside>
    </div>
  </div>
}
