import type { CodeTodo, TodoItem, TodoList } from '../server/todo.ts'

export const MAX_TEXT = 300
export const taskText = (text: string) => text.replace(/\s+/g, ' ').trim()

export function commentTask(comment: CodeTodo) {
  const task = taskText(`${comment.file}:${comment.line} ${comment.tag} — ${comment.text}`)
  return task.length <= MAX_TEXT ? task : task.slice(0, MAX_TEXT - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + '…'
}

export const isSuggested = (title: string) => title.trim().toLowerCase() === 'suggested'

type List = Pick<TodoList, 'ref' | 'label' | 'revision' | 'items'>
export type Picked = { list: List; task: TodoItem }

export function pickedTask(list: List, { list: before, task }: Picked) {
  if (list.ref !== before.ref || list.label !== before.label) return
  const matches = (item: TodoItem) => item.section === task.section && item.text === task.text
  if (list.revision === before.revision) return list.items.find((item) => item.line === task.line && matches(item))
  // After a rewrite, identical tasks on either side cannot be distinguished safely.
  const current = list.items.filter(matches)
  if (current.length === 1 && before.items.filter(matches).length === 1) return current[0]
}
