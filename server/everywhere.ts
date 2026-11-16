import { git } from './git.ts'

export type State = 'on' | 'off' | 'skipped'

export const ownerOf = (url: string) => /github\.com[:/]([^/]+)\//i.exec(url)?.[1] ?? ''

// One config read answers both questions, which matters because this runs at every session start.
export async function readState(repo: string, owner = ''): Promise<{ state: State; own: boolean }> {
  // Exit code 1 is git saying nothing matched, so the repo is off and has no remotes. Anything else is a real failure.
  const out = await git(repo, 'config', '--local', '--get-regexp', '^(alias\\.omni|omni\\.skip|remote\\..*\\.url)$').catch((e) => {
    if (e.code === 1) return ''
    throw e
  })
  const config = new Map(out.split('\n').filter(Boolean).map((line) => { const [key, ...value] = line.split(' '); return [key, value.join(' ')] }))
  const remotes = [...config.keys()].filter((key) => key.startsWith('remote.'))
  const origin = ownerOf(config.get('remote.origin.url') ?? '')
  return {
    state: config.has('alias.omni') ? 'on' : config.get('omni.skip') === 'true' ? 'skipped' : 'off',
    // A repo with remotes but none called origin is someone else's until proven otherwise.
    own: remotes.length === 0 || (!!owner && origin.toLowerCase() === owner.toLowerCase()),
  }
}
