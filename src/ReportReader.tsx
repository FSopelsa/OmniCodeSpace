import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react'
import type { RunReport } from '../server/runs.ts'
import type { ReportData } from './ReportDocument.tsx'
import { button, post, useJson } from './ui.tsx'

const ReportDocument = lazy(() => import('./ReportDocument.tsx'))
const loading = <p role="status" className="text-ink-2">Loading report…</p>

export function ReportReader({ title, project, branch, status, report, error, onClose, onOpenRun, metadata }: {
  title: string; project?: string; branch?: string; status?: string; report?: ReportData; error?: string
  onClose: () => void; onOpenRun?: () => void; metadata?: [string, string][]
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const [expanded, setExpanded] = useState(false)
  useEffect(() => { ref.current?.showModal() }, [])

  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby={heading} className={`report-reader ${expanded ? 'report-reader-expanded' : ''}`}>
      <div className="flex h-full min-h-0 flex-col">
        <header className="border-b border-rule bg-panel/25 px-5 py-4 sm:px-7">
          <div className="flex items-start gap-4">
            <h2 id={heading} className="line-clamp-2 min-w-0 flex-1 text-xl leading-tight font-extrabold break-words sm:text-2xl">{title}</h2>
            <button autoFocus className={button} onClick={() => ref.current?.close()}>Close</button>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 text-sm break-words text-ink-2">
              {[project, status].filter(Boolean).join(' · ')}{branch && <> · <code className="font-mono">{branch}</code></>}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {onOpenRun && <button className={button} onClick={() => { ref.current?.close(); onOpenRun() }}>Open run</button>}
              <div role="group" aria-label="Report size" className="flex gap-0.5 rounded-lg border border-rule bg-sheet p-0.5">
                {(['Reading', 'Expanded'] as const).map((label, index) => (
                  <button key={label} aria-pressed={expanded === Boolean(index)} className="rounded-md px-2.5 py-1 text-sm font-semibold hover:bg-panel aria-pressed:bg-ink aria-pressed:text-sheet" onClick={() => setExpanded(Boolean(index))}>{label}</button>
                ))}
              </div>
            </div>
          </div>
        </header>
        <article className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-7">
          <div className={`mx-auto ${expanded ? 'max-w-[100ch]' : 'max-w-[72ch]'}`}>
            {error && <p role="alert" className="text-stop">{error}</p>}
            {!report && !error && loading}
            {report && (
              <Suspense fallback={loading}><ReportDocument report={report} metadata={metadata} /></Suspense>
            )}
          </div>
        </article>
      </div>
    </dialog>
  )
}

export function RunReportReader({ id, title, onClose, onOpenRun }: { id: string; title: string; onClose: () => void; onOpenRun?: () => void }) {
  const { data: report, error } = useJson<RunReport>(`/api/runs/report?id=${encodeURIComponent(id)}`)
  useEffect(() => {
    if (report?.seen === '') post('/api/runs/seen', { id }).catch(() => {})
  }, [id, report?.seen])

  return <ReportReader title={title.trim().split(/\r?\n/, 1)[0] || 'Run report'} project={report?.project} branch={report?.branch}
    status={report?.status && report.status[0].toUpperCase() + report.status.slice(1)} report={report} error={error} onClose={onClose} onOpenRun={onOpenRun}
    metadata={report && [
      ['Run ID', id], ['Tool', report.tool], ['Agent', report.agent ?? ''], ['Model', report.model],
      ['Started', report.started && new Date(report.started).toLocaleString()], ['Ended', report.ended && new Date(report.ended).toLocaleString()],
      ['Worktree', report.worktree], ['Task', report.task],
    ]} />
}
