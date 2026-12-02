import { Children, useMemo, type ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { RunReport } from '../server/runs.ts'
import { reportParts, splitIdentifiers } from './report.ts'

export type ReportData = Pick<RunReport, 'markdown'> & Partial<Pick<RunReport, 'errors' | 'errorCount' | 'truncated' | 'outcome'>> & { source: string }

function Identifiers({ children }: { children: ReactNode }) {
  return Children.map(children, (child) => typeof child === 'string'
    ? splitIdentifiers(child).map((part, i) => i % 2 ? <code key={i}>{part}</code> : part)
    : child)
}

const components: Components = {
  p: ({ children }) => <p><Identifiers>{children}</Identifiers></p>,
  li: ({ children }) => <li><Identifiers>{children}</Identifiers></li>,
  strong: ({ children }) => <strong><Identifiers>{children}</Identifiers></strong>,
  td: ({ children }) => <td><Identifiers>{children}</Identifiers></td>,
  a: ({ children, href }) => href && /^https?:\/\//i.test(href)
    ? <a href={href} target="_blank" rel="noreferrer">{children}</a>
    : <>{children}</>,
  img: ({ alt }) => alt ? <span>{alt}</span> : null,
  table: ({ children }) => <div className="overflow-x-auto"><table>{children}</table></div>,
}

function Prose({ markdown, definitions }: { markdown: string; definitions: string }) {
  return (
    <div className="report-prose">
      <Markdown skipHtml components={components} remarkPlugins={[remarkGfm]}>{definitions ? `${markdown}\n\n${definitions}` : markdown}</Markdown>
    </div>
  )
}

function Disclosure({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="border-t border-rule">
      <summary className="cursor-pointer rounded-sm py-3 font-semibold [overflow-wrap:anywhere]"><Identifiers>{title}</Identifiers></summary>
      <div className="pb-4">{children}</div>
    </details>
  )
}

export default function ReportDocument({ report, metadata }: { report: ReportData; metadata?: [string, string][] }) {
  const { summary, next, details, definitions } = useMemo(() => reportParts(report.markdown), [report.markdown])
  const recentError = report.errors?.at(-1)
  return (
    <>
      {summary && <section><h3 className="report-heading">Summary</h3><Prose markdown={summary} definitions={definitions} /></section>}
      {next && <section className="overview-surface mt-4 px-4 py-3"><h3 className="report-heading">Next steps</h3><Prose markdown={next} definitions={definitions} /></section>}
      {recentError && (
        <section className="mt-4 rounded-xl border border-stop/40 px-4 py-3">
          <h3 className="report-heading">Run diagnostics</h3>
          <p className="report-prose line-clamp-2"><Identifiers>{recentError}</Identifiers></p>
          <Disclosure title={`Error details (${report.errorCount ?? report.errors?.length})`}>
            <ul className="report-prose space-y-2">{report.errors?.map((message) => <li key={message}><Identifiers>{message}</Identifiers></li>)}</ul>
            {(report.errorCount ?? 0) > (report.errors?.length ?? 0) && <p className="mt-2 text-sm text-ink-2">Showing the last 30 distinct diagnostics. See the run log for the rest.</p>}
          </Disclosure>
        </section>
      )}
      {!report.markdown && <p className="mb-4 text-ink-2">This run has no written report.</p>}
      {report.truncated && <p className="mt-3 text-sm text-ink-2">This preview shows the first 60,000 characters. Open {report.source === 'review.md' ? 'review.md in the worktree' : 'the run log'} for the rest.</p>}
      <div className="mt-5">
        {details.map((part, i) => part.markdown
          ? <Disclosure key={i} title={part.title}><Prose markdown={part.markdown} definitions={definitions} /></Disclosure>
          : <p key={i} className="border-t border-rule py-3 font-semibold [overflow-wrap:anywhere]"><Identifiers>{part.title}</Identifiers></p>)}
        {report.outcome && report.outcome.length > 0 && <Disclosure title={`Finding outcomes (${report.outcome.length})`}>
          <ul className="report-prose space-y-1">
            {report.outcome.map((item) => <li key={item.n}><code>#{item.n}</code> {item.state}{item.sha && <> in <code>{item.sha}</code></>}{item.why && <> · <Identifiers>{item.why}</Identifiers></>}</li>)}
          </ul>
        </Disclosure>}
        {metadata && <Disclosure title="Run details">
          <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
            {metadata.filter(([, value]) => value).map(([label, value]) => (
              <div key={label} className="contents"><dt className="font-semibold">{label}</dt><dd className="text-ink-2 [overflow-wrap:anywhere]">{value}</dd></div>
            ))}
          </dl>
        </Disclosure>}
        {report.markdown && <Disclosure title={`Source Markdown · ${report.source}`}>
          <pre className="report-source">{report.markdown}</pre>
        </Disclosure>}
      </div>
    </>
  )
}
