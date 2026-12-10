import { useState } from 'react'

export const PANEL_MIN = 360
export const PANEL_DEFAULT = 440
const KEY = 'omni.runPanelWidth'

// The list keeps at least 320px beside the panel.
export const panelMax = (viewport: number) => Math.max(viewport - 320, PANEL_MIN)

export function clampPanel(width: number, viewport: number): number {
  if (!Number.isFinite(width)) return PANEL_MIN
  return Math.min(Math.max(Math.round(width), PANEL_MIN), panelMax(viewport))
}

export function usePanelWidth(): [number, (w: number) => void] {
  const [width, set] = useState(() => {
    try {
      return Number(localStorage.getItem(KEY)) || PANEL_DEFAULT
    } catch {
      return PANEL_DEFAULT
    }
  })
  const setWidth = (w: number) => {
    const next = clampPanel(w, window.innerWidth)
    set(next)
    try { localStorage.setItem(KEY, String(next)) } catch {}
  }
  return [clampPanel(width, window.innerWidth), setWidth]
}
