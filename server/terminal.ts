import { execFile } from 'node:child_process'
import { extname } from 'node:path'
import serialize from '@xterm/addon-serialize'
import headless from '@xterm/headless'

// Both xterm packages are CommonJS, so named imports fail under Node ESM.
const { SerializeAddon } = serialize
const { Terminal } = headless

export type Term = {
  pid: number
  write(data: string): void
  resize(cols: number, rows: number): void
  kill(): void
  snapshot(): Promise<string>
  // The screen plus every later chunk sent to fn: nothing lost, nothing twice.
  attach(fn: (chunk: string) => void): Promise<{ screen: string; off: () => void }>
  onData(fn: (chunk: string) => void): () => void
  onExit(fn: (code: number) => void): void
}

type Pty = typeof import('node-pty')
let loaded: Pty | undefined

// node-pty is a native module: load it on demand so a broken install only fails interactive runs.
export async function ptyReady(): Promise<void> {
  if (loaded) return
  try {
    const mod = await import('node-pty')
    loaded = (mod.default ?? mod) as Pty
  } catch (e) {
    throw new Error(`Interactive runs need node-pty, which didn't load: ${e instanceof Error ? e.message : String(e)}`)
  }
}

const okSize = (n: number, max: number) => Number.isInteger(n) && n >= 1 && n <= max

export async function openTerminal(bin: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv; cols?: number; rows?: number }): Promise<Term> {
  await ptyReady()
  const cols = opts.cols ?? 100
  const rows = opts.rows ?? 30
  const env = Object.fromEntries(Object.entries(opts.env).filter(([, v]) => v !== undefined)) as Record<string, string>
  // node-pty's Windows search ignores PATHEXT, so a bare name like `claude` isn't found but `claude.exe` is.
  if (process.platform === 'win32' && !extname(bin)) bin += '.exe'
  const pty = loaded!.spawn(bin, args, { name: 'xterm-256color', cols, rows, cwd: opts.cwd, env })
  if (process.platform === 'win32') {
    // node-pty holds a resize until the program first prints, which can come as it is torn down: the held resize then throws where nothing can catch it.
    // shortcut: wraps node-pty 1.1's private _agent.resize, recheck when upgrading node-pty.
    const agent = (pty as unknown as { _agent?: { resize?: (c: number, r: number) => void } })._agent
    const resize = agent?.resize?.bind(agent)
    if (agent && resize)
      agent.resize = (c, r) => {
        try {
          resize(c, r)
        } catch (e) {
          if (!/already exited/.test((e as Error).message)) throw e
        }
      }
  }
  const screen = new Terminal({ cols, rows, scrollback: 2000, allowProposedApi: true })
  const serializer = new SerializeAddon()
  screen.loadAddon(serializer)
  const listeners = new Set<(chunk: string) => void>()
  // Each write resolves when the screen has parsed it, so snapshot can wait for the last one.
  let applied: Promise<void> = Promise.resolve()
  // pending counts writes xterm has not parsed yet, so attach can wait for a whole screen.
  let pending = 0
  const idle: (() => void)[] = []
  // node-pty on Windows keeps the event loop alive until kill() releases its handles, even after exit.
  let exited = false
  let finalScreen = ''
  let exitDone: Promise<void> = Promise.resolve()
  pty.onExit(() => {
    exited = true
    if (process.platform === 'win32') {
      // node-pty queues kill() until the program first prints, so one that never printed would keep its worker and pipes forever.
      // After exit, kill()'s console list always fails, and node-pty then kills the program's old PID 5 s later, which Windows may have given to another process. So the list is skipped.
      // shortcut: sets node-pty 1.1's private _isReady and _agent._getConsoleProcessList, recheck both when upgrading node-pty.
      const inside = pty as unknown as { _isReady?: boolean; _agent?: { _getConsoleProcessList?: () => Promise<number[]> } }
      if ('_isReady' in inside) inside._isReady = true
      if (inside._agent?._getConsoleProcessList) inside._agent._getConsoleProcessList = async () => []
      pty.kill()
    }
    // Keep the last screen so a late attach still redraws a finished run.
    exitDone = applied.then(() => {
      finalScreen = serializer.serialize()
      screen.dispose()
    })
  })
  pty.onData(chunk => {
    pending++
    applied = new Promise(resolve => screen.write(chunk, () => {
      resolve()
      if (--pending === 0) idle.splice(0).forEach(wake => wake())
    }))
    for (const fn of listeners) {
      try {
        fn(chunk)
      } catch {} // one broken listener must not starve the rest
    }
  })

  async function snapshot() {
    await applied
    if (exited) {
      await exitDone
      return finalScreen
    }
    return serializer.serialize()
  }

  return {
    pid: pty.pid,
    write: data => pty.write(data),
    resize(c, r) {
      if (!okSize(c, 500) || !okSize(r, 200)) throw new Error('Bad size.')
      if (exited) return
      pty.resize(c, r)
      screen.resize(c, r)
    },
    kill() {
      if (exited) return // the pid may be recycled by now
      // The agent starts its own processes, so the whole tree goes.
      if (process.platform === 'win32') execFile('taskkill', ['/pid', String(pty.pid), '/T', '/F'], () => {})
      else
        try {
          process.kill(-pty.pid, 'SIGTERM')
        } catch {
          pty.kill()
        }
    },
    snapshot,
    async attach(fn) {
      if (exited) return { screen: await snapshot(), off: () => {} }
      let live = false
      // Chunks before live are already in the screen: the wait below ends only once every one is parsed.
      const listener = (chunk: string) => live && fn(chunk)
      listeners.add(listener)
      const off = () => void listeners.delete(listener)
      // shortcut: this waits forever if output never pauses long enough for xterm to catch up, add a timeout if a flooding agent shows up.
      while (pending > 0) await new Promise<void>(wake => idle.push(wake))
      if (exited) {
        off()
        return { screen: await snapshot(), off }
      }
      // Nothing is half-parsed here, so the screen holds every chunk so far.
      const screenNow = serializer.serialize()
      live = true
      return { screen: screenNow, off }
    },
    onData(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    onExit(fn) {
      pty.onExit(e => fn(e.exitCode))
    },
  }
}
