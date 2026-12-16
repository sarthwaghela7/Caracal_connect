import { useEffect, useState } from 'react'

/**
 * Appearance: 'light', 'dark' or 'system' (follow the device).
 * index.html applies the saved choice before the first paint; this module keeps it in sync afterwards.
 */
const KEY = 'theme'
const META = { light: '#f8fafd', dark: '#131314' }
const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null
const listeners = new Set()

export const getPref = () => {
  try { const v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'system' } catch { return 'system' }
}
export const resolve = (pref = getPref()) => (pref === 'system' ? (media?.matches ? 'dark' : 'light') : pref)

function apply() {
  const theme = resolve()
  const root = document.documentElement
  root.dataset.theme = theme
  root.style.colorScheme = theme
  root.style.background = '' // the pre-paint colour from index.html; tokens.css takes over
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', META[theme])
  listeners.forEach((f) => f())
}

export function setPref(pref) {
  try { pref === 'system' ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, pref) } catch {}
  apply()
}

media?.addEventListener?.('change', () => getPref() === 'system' && apply())
// another tab changed it
addEventListener('storage', (e) => e.key === KEY && apply())
apply()

/** [preference, resolved theme ('light' | 'dark'), setPreference] */
export function useTheme() {
  const [, tick] = useState(0)
  useEffect(() => { const f = () => tick((n) => n + 1); listeners.add(f); return () => listeners.delete(f) }, [])
  return [getPref(), resolve(), setPref]
}
