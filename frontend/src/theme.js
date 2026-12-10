import { useEffect, useState } from 'react'

export const THEMES = [
  { id: 'light', label: 'Light', icon: 'light_mode' },
  { id: 'dark', label: 'Dark', icon: 'dark_mode' },
  { id: 'black', label: 'Black & white', icon: 'contrast' },
  { id: 'system', label: 'System', icon: 'brightness_auto' },
]
const KEY = 'theme'
const BAR = { light: '#f7f3ec', dark: '#15130f', black: '#000000' }

export const getPref = () => {
  const v = localStorage.getItem(KEY)
  return THEMES.some((t) => t.id === v) ? v : 'system'
}
const resolve = (pref) => (pref === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : pref)

export function applyTheme(pref) {
  const t = resolve(pref)
  const el = document.documentElement
  el.dataset.theme = t
  el.style.colorScheme = t === 'light' ? 'light' : 'dark'
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR[t])
}

export function useTheme() {
  const [pref, setPref] = useState(getPref)
  useEffect(() => {
    localStorage.setItem(KEY, pref)
    applyTheme(pref)
    if (pref !== 'system') return
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const on = () => applyTheme('system')
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [pref])
  // keep several components (and tabs) in sync
  useEffect(() => {
    const on = (e) => e.key === KEY && setPref(getPref())
    addEventListener('storage', on)
    return () => removeEventListener('storage', on)
  }, [])
  return [pref, setPref]
}
