import { randomUUID } from 'node:crypto'

export type ChatMessage = { role: 'user' | 'assistant'; content: string }
type Conversation = { history: ChatMessage[]; lastUsed: number; active: boolean }

const IDLE = 30 * 60_000
const MAX_CONVERSATIONS = 100
const MAX_ACTIVE = 4
const TURNS_PER_MINUTE = 30
const MAX_HISTORY = 10

export const newChats = () => ({ conversations: new Map<string, Conversation>(), turns: [] as number[] })

// Kept on globalThis because Vite reloads this module when a server file changes, and open chats would be lost.
const shared = ((globalThis as { omniChats?: ReturnType<typeof newChats> }).omniChats ??= newChats())

// An object, so a test can replace ask.
export const provider = {
  async ask(_history: ChatMessage[], _message: string): Promise<string> {
    throw fail(503, "Chat isn't connected to a model yet.")
  },
}

const fail = (status: number, message: string) => Object.assign(new Error(message), { status })

export async function chat(body: any, chats = shared) {
  const message = typeof body?.message === 'string' ? body.message.trim() : ''
  if (!message || message.length > 2_000) throw fail(400, 'Write a message of 1 to 2,000 characters.')

  // No await from here until the turn is reserved, so two sends can't both pass the checks.
  const { conversations, turns } = chats
  const now = Date.now()
  for (const [key, { active, lastUsed }] of conversations) if (!active && now - lastUsed >= IDLE) conversations.delete(key)
  const isNew = body.conversationId == null
  const found = conversations.get(body.conversationId)
  if (!isNew && !found) throw fail(404, 'This conversation has expired or does not exist. Start a new chat.')
  if (found?.active) throw fail(409, 'This chat is already waiting for a reply.')
  if (isNew && conversations.size >= MAX_CONVERSATIONS) throw fail(429, 'Too many open chats. Try again later.')
  while (turns.length && now - turns[0] >= 60_000) turns.shift()
  if (turns.length >= TURNS_PER_MINUTE || [...conversations.values()].filter((c) => c.active).length >= MAX_ACTIVE) {
    throw fail(429, 'Chat is busy. Try again shortly.')
  }

  turns.push(now)
  const conversationId: string = isNew ? randomUUID() : body.conversationId
  const conversation = found ?? { history: [], lastUsed: now, active: true }
  conversation.active = true
  conversations.set(conversationId, conversation)
  try {
    const reply = await provider.ask([...conversation.history], message)
    conversation.history = [...conversation.history, { role: 'user' as const, content: message }, { role: 'assistant' as const, content: reply }].slice(-MAX_HISTORY)
    return { conversationId, reply }
  } catch (e) {
    if (isNew) conversations.delete(conversationId)
    throw e
  } finally {
    conversation.active = false
    conversation.lastUsed = Date.now()
  }
}
