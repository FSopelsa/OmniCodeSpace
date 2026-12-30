import { parseArgs } from 'node:util'
import { report, turnOnDevice } from './devices.ts'
import { disable, enable } from './enable.ts'
import { check, install, skip } from './everywhere.ts'
import { arrive, catchup, markSeen } from './git.ts'

const USAGE = `Usage, from inside any git repo:
  omni enable                   Catch up Claude Code and Codex automatically in this repo
  omni enable --orders          Also take orders from agents elsewhere (see README)
  omni disable                  Undo enable: the hook, the notes, the git config, the device and refs/omni
  omni device <name>            Show where this device stands in Tracks, and name it in its commits.
                                In a public repo, this name and your branch's name become public.
                                --replace takes over a name another device uses
  omni report --event <event>   Report where this device stands (for git hooks): pull, merge, commit or rebase
  omni catchup --agent <name>   Print what changed since this agent last looked
  omni seen --agent <name>      Record that this agent is now up to date
  omni arrive --agent <name>    Print any news, then record the agent as up to date
  omni hook --agent <name>      The same, for a session-start hook that passes JSON on stdin
  omni auto --agent <name> --owner <login>   Turn this repo on if it's yours and off (for session-start hooks)
  omni setup --owner <login>        Turn your repos on by default when a session opens (once per PC)

Add --repo <path> to point at another repo.`

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { agent: { type: 'string' }, repo: { type: 'string' }, orders: { type: 'boolean' }, owner: { type: 'string' }, event: { type: 'string' }, replace: { type: 'boolean' } },
})
const [command, name] = positionals
const repo = values.repo ?? process.cwd()

if (command === 'setup' ? !values.owner : command === 'device' ? !name : command === 'report' ? !['pull', 'merge', 'commit', 'rebase'].includes(values.event ?? '') : command !== 'enable' && command !== 'disable' && (!values.agent || !['catchup', 'seen', 'arrive', 'hook', 'auto'].includes(command))) {
  console.error(USAGE)
  process.exit(2)
}
const agent = values.agent ?? ''

async function hookInput() {
  let input = ''
  if (!process.stdin.isTTY) for await (const chunk of process.stdin) input += chunk
  // Windows PowerShell puts a byte-order mark on what it pipes.
  return JSON.parse(input.replace(/^﻿/, '') || '{}')
}

try {
  if (command === 'enable') {
    const { repo: root, changed } = await enable(repo, { orders: values.orders })
    console.log(changed.length ? `Turned on catch-up in ${root}, changing: ${changed.join(', ')}` : `Catch-up was already on in ${root}.`)
    console.log('New sessions there catch up from now on. Review AGENTS.md and commit it if you want to keep the note.')
  } else if (command === 'disable') {
    const { repo: root, changed, kept } = await disable(repo)
    // Without this, the next session start would turn the repo straight back on.
    await skip(root)
    console.log(changed.length ? `Turned off catch-up in ${root}, changing: ${changed.join(', ')}` : `Catch-up was already off in ${root}.`)
    if (kept.length) console.log(`Left alone because you edited them: ${kept.join(', ')}`)
    console.log("New sessions won't turn it back on. omni enable, or Turn on with orders in the app, turns it on again.")
  } else if (command === 'device') {
    await turnOnDevice(repo, name, values.replace)
    console.log(`This device is now ${name} here. Tracks shows where it stands, and new commits end with "Device: ${name}".`)
  } else if (command === 'report') {
    await report(repo, values.event!)
  } else if (command === 'hook') {
    const { session_id, cwd, source, prompt_cache_likely_expired, estimated_cache_write_usd } = await hookInput()
    const brief = await arrive(cwd ?? repo, agent, { id: session_id, source })
    // A resumed chat whose cache ran out pays to cache its whole history again, while a new chat only needs the brief.
    if (prompt_cache_likely_expired === true) {
      const cost = typeof estimated_cache_write_usd === 'number' ? ` (about $${estimated_cache_write_usd.toFixed(2)} at API prices)` : ''
      const systemMessage = `This chat's prompt cache has likely expired, so your next message pays to cache its whole history again${cost}. A new chat is usually cheaper, and it gets a short brief of what changed.`
      process.stdout.write(JSON.stringify({ systemMessage, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: brief } }))
    } else process.stdout.write(brief)
  } else if (command === 'auto') {
    const line = await check(agent === 'claude-code' ? ((await hookInput()).cwd ?? repo) : repo, agent, values.owner ?? '')
    if (agent !== 'claude-code') process.stdout.write(line)
    else if (line) process.stdout.write(JSON.stringify({ systemMessage: line, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: line } }))
  } else if (command === 'setup') {
    const { changed } = await install(values.owner!)
    console.log(changed.length ? `Set up for ${values.owner}, changing: ${changed.join(', ')}` : `Already set up for ${values.owner}.`)
  } else if (command === 'arrive') {
    process.stdout.write(await arrive(repo, agent))
  } else if (command === 'catchup') {
    const brief = await catchup(repo, agent)
    process.stdout.write(brief.text)
    console.error(`\nAbout ${brief.briefTokens} tokens here, against about ${brief.projectTokens} to read every tracked text file.`)
  } else {
    console.log(`${agent} is up to date at ${(await markSeen(repo, agent)).slice(0, 7)}.`)
  }
} catch (e) {
  console.error((e as Error).message)
  // A session must still start if its hook fails, for example outside a git repo.
  process.exit(command === 'hook' || command === 'auto' ? 0 : 1)
}
