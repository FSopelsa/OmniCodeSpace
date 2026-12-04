import { useEffect, useRef, useState } from 'react'
import { fresh, type Alert } from './alerts.ts'

const KEY = 'omni-notify'
const canNotify = typeof Notification !== 'undefined'

// On when you turned it on in this browser and it still may notify. Storage can be blocked, and then it starts off.
function saved() {
  try {
    return canNotify && Notification.permission === 'granted' && localStorage.getItem(KEY) === 'on'
  } catch {
    return false
  }
}

export function useNotifySetting() {
  const [on, setOn] = useState(saved)
  const [why, setWhy] = useState('')
  // The browser only asks for permission from a click, so the switch asks, not page load.
  const turn = async (want: boolean) => {
    const allowed = want && (await Notification.requestPermission()) === 'granted'
    setOn(allowed)
    setWhy(!want || allowed ? '' : Notification.permission === 'denied' ? "Notifications are blocked for this site. Allow them in the browser's site settings, then turn this on again." : "Notifications weren't allowed, so this stays off.")
    try {
      localStorage.setItem(KEY, allowed ? 'on' : 'off')
    } catch {}
  }
  return { on, why, turn }
}

// One notification for each alert that wasn't in its list at the last poll. Turning notifications on starts every list over.
export function useNotify(on: boolean, lists: Record<string, Alert[] | undefined>, onOpen: (alert: Alert) => void) {
  const seen = useRef(new Map<string, Set<string>>())
  useEffect(() => {
    if (!on) return void seen.current.clear()
    for (const [name, list] of Object.entries(lists)) {
      if (!list) continue
      for (const alert of fresh(seen.current.get(name), list)) {
        // The tag lets a second Omni tab replace this notification instead of adding another.
        const n = new Notification(alert.title, { body: alert.body, tag: alert.key })
        n.onclick = () => {
          window.focus()
          onOpen(alert)
          n.close()
        }
      }
      seen.current.set(name, new Set(list.map((a) => a.key)))
    }
  })
}

export function NotifySwitch({ on, why, turn }: ReturnType<typeof useNotifySetting>) {
  if (!canNotify) return null
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <label className="flex items-center gap-2 font-semibold">
        <input type="checkbox" role="switch" checked={on} onChange={(e) => turn(e.target.checked)} />
        Notify me
      </label>
      <span role="status" className="text-stop">{why}</span>
    </div>
  )
}
