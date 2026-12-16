import { useTheme } from '../theme.js'

const THEMES = [
  { id: 'light', label: 'Light', icon: 'light_mode' },
  { id: 'dark', label: 'Dark', icon: 'dark_mode' },
  { id: 'system', label: 'System', icon: 'brightness_auto' },
]

/** Light / Dark / System, as a segmented control. */
export function ThemePicker() {
  const [pref, , setPref] = useTheme()
  return (
    <div className="seg" role="radiogroup" aria-label="Appearance">
      {THEMES.map((t) => (
        <button key={t.id} role="radio" aria-checked={pref === t.id} className={pref === t.id ? 'sel' : ''} onClick={() => setPref(t.id)}>
          <span className="msym" style={{ fontSize: 18 }}>{t.icon}</span>{t.label}
        </button>
      ))}
    </div>
  )
}

/** One-tap switch between light and dark (keeps whichever is showing now as the starting point). */
export function ThemeToggle() {
  const [, theme, setPref] = useTheme()
  const next = theme === 'dark' ? 'light' : 'dark'
  return (
    <button className="icon-btn" onClick={() => setPref(next)} aria-label={`Switch to ${next} theme`} data-tip={`${next === 'dark' ? 'Dark' : 'Light'} theme`}>
      <span className="msym" style={{ fontSize: 22 }}>{theme === 'dark' ? 'light_mode' : 'dark_mode'}</span>
    </button>
  )
}
