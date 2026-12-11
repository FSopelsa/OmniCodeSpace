import { relative } from 'node:path'
import { compareBranches, git, worktrees, type Worktree } from './git.ts'
import { editedFiles, worktreeFor, type Session } from './sessions.ts'

// chats are the ids of recent chats whose logs show them editing the file in that worktree.
export type Place = { path: string; branch: string; chats: string[] }
export type Overlap = { file: string; places: Place[] }

const names = async (dir: string, ...args: string[]) => (await git(dir, ...args).catch(() => '')).split('\0').filter(Boolean)

// What a worktree changes: its uncommitted files, and what its commits change since its branch left base.
async function changedIn(tree: Worktree, base: string) {
  const files = new Set<string>()
  const status = await names(tree.path, 'status', '--porcelain', '-z', '--untracked-files=all')
  for (let i = 0; i < status.length; i++) {
    files.add(status[i].slice(3))
    // A rename or copy is followed by its old name.
    if (/[RC]/.test(status[i].slice(0, 2))) i++
  }
  if (base && tree.branch !== base) for (const file of await names(tree.path, 'diff', '--name-only', '-z', `${base}...HEAD`)) files.add(file)
  return files
}

// Files changed in two places at once, or by two chats in one place since its last commit, which can conflict when the work meets.
// A place is a worktree, or base itself: what base committed since a branch left it meets that branch at the merge.
// Git says what is changed. The chats' logs only say who touched it, since an edit made through a shell command isn't in them.
export async function overlaps(repo: string, sessions: Session[]): Promise<Overlap[]> {
  const trees = await worktrees(repo)
  const { base } = await compareBranches(repo)
  const mine = await Promise.all(trees.map((tree) => changedIn(tree, base)))
  const theirs = await Promise.all(trees.map((tree) => (base && tree.branch !== base ? names(tree.path, 'diff', '--name-only', '-z', `HEAD...${base}`) : [])))
  // -1 stands for base when no worktree has it checked out.
  const baseAt = trees.findIndex((tree) => tree.branch === base)
  const at = new Map<string, Set<number>>()
  const add = (file: string, i: number) => (at.get(file) ?? at.set(file, new Set()).get(file)!).add(i)
  mine.forEach((files, i) => files.forEach((file) => add(file, i)))
  theirs.forEach((files, i) => files.forEach((file) => mine[i].has(file) && add(file, baseAt)))

  // Only edits since a worktree's last commit can still be mixed in with another chat's, uncommitted.
  const committed = await Promise.all(trees.map(async (tree) => Date.parse(await git(tree.path, 'log', '-1', '--format=%cI').catch(() => '')) || 0))
  const since = Date.now() - 2 * 86_400_000
  const byId = new Map(sessions.map((s) => [s.id, s]))
  const who = trees.map(() => new Map<string, Map<string, number>>())
  for (const s of sessions) {
    if (Date.parse(s.last) < since) continue
    // A subagent's edits count for the chat that started it.
    const chat = (s.parent && byId.get(s.parent)) || s
    for (const [file, time] of editedFiles(s)) {
      const tree = worktreeFor(file, trees)
      if (!tree) continue
      const path = relative(tree.path, file).replaceAll('\\', '/')
      const chats = who[trees.indexOf(tree)]
      const edited = chats.get(path) ?? chats.set(path, new Map()).get(path)!
      edited.set(chat.id, Math.max(edited.get(chat.id) ?? 0, Date.parse(time) || 0))
    }
  }
  return [...at.keys()].sort().flatMap((file) => {
    const where = [...at.get(file)!].sort((a, b) => a - b)
    const mixed = where.some((i) => i >= 0 && [...(who[i].get(file)?.values() ?? [])].filter((time) => time > committed[i]).length > 1)
    if (where.length < 2 && !mixed) return []
    return [{ file, places: where.map((i) => (i < 0 ? { path: '', branch: base, chats: [] } : { path: trees[i].path, branch: trees[i].branch, chats: [...(who[i].get(file)?.keys() ?? [])].sort() })) }]
  })
}
