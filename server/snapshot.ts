// Writes the read-only views of this checkout as JSON files, for the Pages build. Run it from the repo's folder.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { project } from './project.ts'
import { codeTodos } from './todo.ts'

const repo = process.cwd()
// api.ts reads the roots when a route runs, and only finds repos inside them.
process.env.OMNI_ROOTS = dirname(repo)
const { route } = await import('./api.ts')

const out = join(repo, 'public', 'snapshot')
mkdirSync(out, { recursive: true })
const save = (name: string, body: unknown) => writeFileSync(join(out, `${name}.json`), JSON.stringify(body))
const read = (name: string) => route(new URL(`http://x/${name}?path=${encodeURIComponent(repo)}`))

// The roots and the other repos under them belong to the machine, not to this copy.
const list = (await route(new URL('http://x/repos'))) as { repos: { path: string }[] }
save('repos', { roots: [], repos: list.repos.filter((r) => r.path === repo) })
for (const name of ['repo', 'data', 'map']) save(name, await read(name))
const view = await project(repo, true)
save('project', view)
save('todo', { file: 'TODO.md', items: view.lists[0].items, lists: view.lists, code: await codeTodos(repo), share: null })
