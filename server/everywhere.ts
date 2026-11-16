import { git } from './git.ts'

export type State = 'on' | 'off' | 'skipped'

// github.com must be the host: after scheme and user@ (https, ssh://, with an optional port), or after user@ in the scp style git@github.com:Owner/x.
export const ownerOf = (url: string) => /^(?:[a-z][a-z0-9+.-]*:\/\/(?:[^/@]*@)?|(?:[^/@:]*@)?)github\.com(?::\d+)?[:/]([^/]+)\//i.exec(url)?.[1] ?? ''

// One config read answers both questions, which matters because this runs at every session start.
export async function readState(repo: string, owner = ''): Promise<{ state: State; own: boolean }> {
  // Exit code 1 is git saying nothing matched, so the repo is off and has no remotes. Anything else is a real failure.
  const out = await git(repo, 'config', '--local', '--get-regexp', '^(alias\\.omni|omni\\.skip|remote\\..*\\.url)$').catch((e) => {
    if (e.code === 1) return ''
    throw e
  })
  const config = new Map(out.split('\n').filter(Boolean).map((line) => { const [key, ...value] = line.split(' '); return [key, value.join(' ')] }))
  const remotes = [...config.keys()].filter((key) => key.startsWith('remote.'))
  // The origin decides, or the first remote in config order when there is no origin.
  const remoteOwner = ownerOf(config.get('remote.origin.url') ?? config.get(remotes[0]) ?? '')
  return {
    state: config.has('alias.omni') ? 'on' : config.get('omni.skip') === 'true' ? 'skipped' : 'off',
    own: remotes.length === 0 || (!!owner && remoteOwner.toLowerCase() === owner.toLowerCase()),
  }
}
