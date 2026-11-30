import type { Session } from '../server/sessions.ts'

// Plain TypeScript, apart from ui.tsx, so the lamp rule can be tested.
export const isLive = (s: Session) => Date.now() - Date.parse(s.last) < 10 * 60 * 1000
// Green while the agent has the turn, amber once it has handed it back. Both go dark after 10 quiet minutes, except a chat waiting on a prompt.
export const sessionLamp = (s: Session): 'run' | 'wait' | 'off' => (!isLive(s) && !s.asking ? 'off' : s.turnOver ? 'wait' : 'run')
