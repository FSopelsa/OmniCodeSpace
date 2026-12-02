import { fromMarkdown } from 'mdast-util-from-markdown'

type Block = ReturnType<typeof fromMarkdown>['children'][number]
type Inline = Extract<Block, { type: 'heading' }>['children'][number]
type Section = { title: string; markdown: string }

const SUMMARY = /^(summary|overview|executive summary|done|outcome|results?|what changed|what i did|implemented|completed|answer|cause|fix)\b/i
const NEXT = /^(next( steps?| actions?)?|recommendations?|follow[- ]ups?|verdict)\b/i
const FIELD = /^(checked|checks|verification|proof|tests?|risk|limits?|not done|not checked|details|evidence|errors?)\b/i

function plain(node: Inline): string {
  if ('children' in node) return node.children.map(plain).join('')
  if ('value' in node) return node.value
  if ('alt' in node) return node.alt ?? ''
  return ' '
}

function strongLead(block: Block | undefined) {
  const label = block?.type === 'paragraph' && block.children[0]
  return label && label.type === 'strong' ? label.children.map(plain).join('') : ''
}

function field(block: Block | undefined) {
  if (block?.type !== 'paragraph') return ''
  const text = strongLead(block)
  const suffix = block.children[1]
  if (!text.endsWith(':') && !(suffix?.type === 'text' && suffix.value.startsWith(':'))) return ''
  const title = text.replace(/:$/, '').trim()
  return SUMMARY.test(title) || NEXT.test(title) || FIELD.test(title) ? title : ''
}

export function reportParts(markdown: string) {
  const sections: Section[] = []
  const definitions: string[] = []
  const source = (node: Pick<Block, 'position'>) => markdown.slice(node.position?.start.offset, node.position?.end.offset).trim()
  let title = ''
  let blocks: string[] = []
  const flush = () => {
    if (blocks.length || (title && !SUMMARY.test(title) && !NEXT.test(title))) sections.push({ title, markdown: blocks.join('\n\n') })
    blocks = []
  }
  for (const [i, node] of fromMarkdown(markdown).children.entries()) {
    if (node.type === 'definition') {
      definitions.push(source(node))
    } else if (node.type === 'heading') {
      flush()
      const label = node.children.map(plain).join('')
      const documentTitle = i === 0 && node.depth === 1 && !/^\d+[.)]\s/.test(label) && !NEXT.test(label)
      title = documentTitle ? '' : label
    } else if (node.type === 'list' && !node.ordered && node.children.every((item) => field(item.children[0]))) {
      if (blocks.length) flush()
      for (const item of node.children) sections.push({ title: field(item.children[0]), markdown: source(item) })
      title = ''
    } else if (node.type === 'list' && node.ordered && node.children.every((item) => strongLead(item.children[0]))) {
      if (blocks.length) flush()
      for (const item of node.children) {
        const markdown = source(item)
        const number = /^\d+[.)]/.exec(markdown)?.[0]
        sections.push({ title: `${number ?? ''} ${strongLead(item.children[0])}`.trim(), markdown })
      }
      title = ''
    } else {
      const label = field(node)
      if (label) {
        flush()
        sections.push({ title: label, markdown: source(node) })
      } else {
        blocks.push(source(node))
      }
    }
  }
  flush()

  const overview = sections.find((part) => SUMMARY.test(part.title)) ?? sections.find((part) => !part.title)
  const action = sections.find((part) => NEXT.test(part.title))
  const details = sections.filter((part) => part !== overview && part !== action)
    .map((part) => ({ ...part, title: part.title || 'Report context' }))
  const preview = (part: Section | undefined, fullTitle: string) => {
    if (!part || part.markdown.length <= 700) return part?.markdown ?? ''
    details.unshift({ title: fullTitle, markdown: part.markdown })
    return `${part.markdown.slice(0, 700).replace(/\s+\S*$/, '').trimEnd()}…`
  }
  const next = preview(action, 'Full next steps')
  const summary = preview(overview, 'Full summary')
  return { summary, next, details, definitions: definitions.join('\n') }
}

export const splitIdentifiers = (text: string) =>
  text.split(/\b((?:HTTP|[Ee]xit(?: code)?)\s+\d+|E(?:NOENT|ACCES|PERM|EXIST|CONNRESET|CONNREFUSED|TIMEDOUT|PIPE|INVAL|ISDIR|NOTDIR|BUSY|ADDRINUSE)|ERR_[A-Z0-9_]+|CVE-\d{4}-\d+|CWE-\d+|GHSA-[a-z0-9-]+|(?:TS|CS)\d{4,5}|P[0-3]|(?:[A-Za-z]:[\\/])?[\w./\\-]+\.\w+:\d+(?::\d+|-\d+)?|[a-f0-9]{7,40})\b/g)
