import { useTheme, THEMES } from '../theme.js'

/** Four-way appearance picker: Light, Dark, Black & white, System. */
export default function ThemeSwitcher({ compact = false }) {
  const [pref, setPref] = useTheme()
  return (
    <div className={`theme-switch ${compact ? 'compact' : ''}`} role="radiogroup" aria-label="Appearance">
      {THEMES.map((t) => (
        <button key={t.id} type="button" role="radio" aria-checked={pref === t.id} className={pref === t.id ? 'on' : ''}
          onClick={() => setPref(t.id)} title={t.label}>
          <span className={`msym theme-ico th-${t.id}`} aria-hidden="true">{t.icon}</span>
          <span className="theme-label">{t.label}</span>
        </button>
      ))}
    </div>
  )
}
