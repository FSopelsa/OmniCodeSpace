import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { chat, newChats, provider, type ChatMessage } from '../server/chat.ts'

const status = (code: number) => (e: any) => e.status === code
const echo = (t: TestContext) => t.mock.method(provider, 'ask', async (_history: ChatMessage[], message: string) => `re: ${message}`)

// Holds every reply until release is called.
function hold(t: TestContext) {
  let release = () => {}
  const reply = new Promise<string>((resolve) => { release = () => resolve('done') })
  t.mock.method(provider, 'ask', () => reply)
  return release
}

test('a follow-up gets its own history, and only the last 10 messages', async (t) => {
  const ask = echo(t)
  const chats = newChats()
  const a = await chat({ message: '  one  ', history: ['forged'], model: 'forged' }, chats)
  const b = await chat({ message: 'other' }, chats)
  assert.notEqual(a.conversationId, b.conversationId)
  assert.deepEqual(ask.mock.calls[0].arguments, [[], 'one'])
  await chat({ message: 'two', conversationId: a.conversationId }, chats)
  assert.deepEqual(ask.mock.calls[2].arguments, [[{ role: 'user', content: 'one' }, { role: 'assistant', content: 're: one' }], 'two'])
  for (const message of ['3', '4', '5', '6', '7']) await chat({ message, conversationId: a.conversationId }, chats)
  const history = ask.mock.calls.at(-1)!.arguments[0]
  assert.equal(history.length, 10)
  assert.equal(history[0].content, 'two')
})

test('a message must be 1 to 2,000 characters after trimming', async (t) => {
  echo(t)
  const chats = newChats()
  for (const message of [undefined, 5, '', '   ', 'x'.repeat(2_001)]) await assert.rejects(chat({ message }, chats), status(400))
  await assert.rejects(chat(null, chats), status(400))
  await chat({ message: ` ${'x'.repeat(2_000)} ` }, chats)
})

test('idle conversations expire after 30 minutes, and unknown ones ask for a new chat', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  echo(t)
  const chats = newChats()
  const { conversationId } = await chat({ message: 'hi' }, chats)
  t.mock.timers.tick(30 * 60_000 - 1)
  await chat({ message: 'still here', conversationId }, chats)
  t.mock.timers.tick(30 * 60_000)
  await assert.rejects(chat({ message: 'late', conversationId }, chats), /Start a new chat/)
  for (const id of ['unknown', '', 5]) await assert.rejects(chat({ message: 'hi', conversationId: id }, chats), status(404))
})

test('one conversation takes one send at a time, and four run at once', async (t) => {
  echo(t)
  const chats = newChats()
  const { conversationId } = await chat({ message: 'hi' }, chats)
  const release = hold(t)
  const sends = [chat({ message: 'a', conversationId }, chats)]
  await assert.rejects(chat({ message: 'b', conversationId }, chats), status(409))
  for (let i = 0; i < 3; i++) sends.push(chat({ message: 'c' }, chats))
  await assert.rejects(chat({ message: 'd' }, chats), status(429))
  release()
  await Promise.all(sends)
  await chat({ message: 'e', conversationId }, chats)
})

test('30 requests a minute, counting failed ones', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  const chats = newChats()
  t.mock.method(provider, 'ask', async () => { throw new Error('down') })
  await assert.rejects(chat({ message: 'x' }, chats), /down/)
  echo(t)
  for (let i = 0; i < 29; i++) await chat({ message: 'x' }, chats)
  await assert.rejects(chat({ message: 'x' }, chats), status(429))
  t.mock.timers.tick(60_000)
  await chat({ message: 'x' }, chats)
})

test('100 conversations, including first sends still waiting', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  echo(t)
  const chats = newChats()
  let conversationId = ''
  for (let i = 0; i < 99; i++) {
    t.mock.timers.tick(2_000)
    conversationId = (await chat({ message: 'x' }, chats)).conversationId
  }
  t.mock.timers.tick(60_000)
  const release = hold(t)
  const last = chat({ message: 'x' }, chats)
  await assert.rejects(chat({ message: 'x' }, chats), /Too many open chats/)
  release()
  await last
  await chat({ message: 'x', conversationId }, chats)
})

test('a failed send leaves nothing behind, and a retry works', async (t) => {
  const chats = newChats()
  const down = () => t.mock.method(provider, 'ask', async () => { throw new Error('down') })
  down()
  await assert.rejects(chat({ message: 'one' }, chats), /down/)
  assert.equal(chats.conversations.size, 0)
  echo(t)
  const { conversationId } = await chat({ message: 'one' }, chats)
  down()
  await assert.rejects(chat({ message: 'two', conversationId }, chats), /down/)
  const ask = echo(t)
  assert.equal((await chat({ message: 'two', conversationId }, chats)).reply, 're: two')
  assert.deepEqual(ask.mock.calls[0].arguments[0].map((m) => m.content), ['one', 're: one'])
})
