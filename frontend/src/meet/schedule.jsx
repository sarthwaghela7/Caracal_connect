import { useEffect, useRef, useState } from 'react'
import { api } from '../api.js'
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, Clock, UserPlus, X } from '../icons.jsx'

export const linkFor = (code) => `${location.origin}/room/${code}`
export const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
export const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
export const startOfWeek = (d) => addDays(startOfDay(d), -((d.getDay() + 6) % 7)) // Monday
export const fmtTime = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
export const roomStart = (r) => new Date((r.starts_at || r.created_at) * 1000)
export const roomEnd = (r) => new Date(roomStart(r).getTime() + (r.duration || 30) * 60000)
export const onDay = (rooms, day) => rooms.filter((r) => r.starts_at && sameDay(roomStart(r), day)).sort((a, b) => a.starts_at - b.starts_at)

const pad = (n) => String(n).padStart(2, '0')
const dateVal = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const timeVal = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`

function defaultStart(day) {
  const now = new Date()
  if (day && (day.getHours() || day.getMinutes())) return new Date(day)
  const d = day && !sameDay(day, now) ? new Date(day.getFullYear(), day.getMonth(), day.getDate(), 10, 0) : new Date(now)
  if (!day || sameDay(day, now)) { d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0) }
  return d
}

function useOutside(open, setOpen) {
  const ref = useRef()
  useEffect(() => {
    if (!open) return
    const h = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false)
    const k = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k)
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k) }
  }, [open])
  return ref
}

/** Styled dropdown that replaces native <select>. */
export function Pick({ icon: Icon, label, value, options, onChange, disabled, placeholder }) {
  const [open, setOpen] = useState(false)
  const ref = useOutside(open, setOpen)
  const list = useRef()
  useEffect(() => { if (open) list.current?.querySelector('.on')?.scrollIntoView({ block: 'center' }) }, [open])
  const cur = options.find((o) => o.value === value)
  return (
    <div className="pick" ref={ref}>
      {label && <span className="pick-label">{label}</span>}
      <button type="button" disabled={disabled} className={`pick-btn ${open ? 'open' : ''}`} onClick={() => setOpen(!open)}>
        {Icon && <Icon size={17} />}<span className="grow ellipsis">{cur ? cur.label : placeholder || value}</span><ChevronDown size={16} className="pick-caret" />
      </button>
      {open && (
        <div className="pick-pop" ref={list}>
          {options.map((o) => (
            <button type="button" key={o.value} className={o.value === value ? 'on' : ''} onClick={() => { onChange(o.value); setOpen(false) }}>{o.label}</button>
          ))}
        </div>
      )}
    </div>
  )
}

/** Styled date picker with a small month calendar. */
function DatePick({ value, onChange }) {
  const [open, setOpen] = useState(false)
  const ref = useOutside(open, setOpen)
  const sel = new Date(`${value}T00:00`)
  const [month, setMonth] = useState(new Date(sel.getFullYear(), sel.getMonth(), 1))
  const today = startOfDay(new Date())
  const cells = Array.from({ length: 42 }, (_, i) => addDays(startOfWeek(month), i))
  return (
    <div className="pick" ref={ref}>
      <span className="pick-label">Date</span>
      <button type="button" className={`pick-btn ${open ? 'open' : ''}`} onClick={() => { setMonth(new Date(sel.getFullYear(), sel.getMonth(), 1)); setOpen(!open) }}>
        <Calendar size={17} /><span className="grow ellipsis">{sameDay(sel, today) ? 'Today' : sel.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}</span><ChevronDown size={16} className="pick-caret" />
      </button>
      {open && (
        <div className="pick-pop cal-pop">
          <div className="row between cal-pop-head">
            <button type="button" className="icon-btn sm" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft size={15} /></button>
            <b>{month.toLocaleDateString([], { month: 'long', year: 'numeric' })}</b>
            <button type="button" className="icon-btn sm" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight size={15} /></button>
          </div>
          <div className="cal-pop-grid">
            {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <small key={i}>{d}</small>)}
            {cells.map((d) => (
              <button type="button" key={d} disabled={d < today}
                className={`${d.getMonth() !== month.getMonth() ? 'out' : ''} ${sameDay(d, sel) ? 'on' : ''} ${sameDay(d, today) ? 'today' : ''}`}
                onClick={() => { onChange(dateVal(d)); setOpen(false) }}>{d.getDate()}</button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

const TIMES = Array.from({ length: 96 }, (_, i) => {
  const d = new Date(2000, 0, 1, 0, i * 15)
  return { value: timeVal(d), label: fmtTime(d) }
})
const DURATIONS = [15, 30, 45, 60, 90, 120].map((m) => ({ value: m, label: m < 60 ? `${m} min` : `${m / 60} hr${m > 60 ? 's' : ''}` }))

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const STATUS_LABEL = { accepted: 'Accepted', declined: 'Declined', pending: 'Invited' }
export const tz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone } catch { return '' } }

/** Email chips: type any address (Enter, comma or space adds it) or pick a Connect user from suggestions. */
function Invitees({ value, onChange, statuses }) {
  const [q, setQ] = useState('')
  const [sugg, setSugg] = useState([])
  const [bad, setBad] = useState(false)
  useEffect(() => {
    const t = q.trim()
    if (t.length < 2) return setSugg([])
    const id = setTimeout(() => api(`/users/search?q=${encodeURIComponent(t)}`).then((r) => setSugg(r.slice(0, 5))).catch(() => {}), 200)
    return () => clearTimeout(id)
  }, [q])
  const add = (raw) => {
    const parts = raw.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean)
    if (!parts.length) return true
    if (parts.some((x) => !EMAIL.test(x))) { setBad(true); return false }
    onChange([...value, ...parts.filter((x) => !value.includes(x))]); setQ(''); setSugg([]); setBad(false)
    return true
  }
  const key = (e) => {
    if (['Enter', ',', ' ', 'Tab'].includes(e.key) && q.trim()) { if (e.key !== 'Tab' || EMAIL.test(q.trim())) { e.preventDefault(); add(q) } }
    else if (e.key === 'Backspace' && !q && value.length) onChange(value.slice(0, -1))
  }
  return (
    <div className="invitees">
      <span className="pick-label">Guests</span>
      <div className={`invite-box ${bad ? 'bad' : ''}`}>
        <UserPlus size={17} />
        {value.map((e) => (
          <span key={e} className={`invite-chip ${statuses[e] || ''}`} title={STATUS_LABEL[statuses[e]] || 'Will be invited'}>
            {e}{statuses[e] && <i>{STATUS_LABEL[statuses[e]]}</i>}
            <button type="button" aria-label={`Remove ${e}`} onClick={() => onChange(value.filter((x) => x !== e))}><X size={13} /></button>
          </span>
        ))}
        <input value={q} placeholder={value.length ? '' : 'Add guests by email'} onChange={(e) => { setQ(e.target.value); setBad(false) }}
          onKeyDown={key} onBlur={() => q.trim() && add(q)} onPaste={(e) => { const t = e.clipboardData.getData('text'); if (/[\s,;]/.test(t)) { e.preventDefault(); add(t) } }} />
        {sugg.length > 0 && (
          <div className="pick-pop invite-sugg">
            {sugg.filter((u) => !value.includes(u.email)).map((u) => (
              <button type="button" key={u.id} onMouseDown={(e) => { e.preventDefault(); add(u.email) }}><b>{u.name}</b><small>{u.email}</small></button>
            ))}
          </div>
        )}
      </div>
      {bad && <p className="error small">Enter a valid email address</p>}
    </div>
  )
}

/** Create or edit a scheduled meeting. */
/** Small confirmation banner that survives the modal closing. */
export function flashToast(text) {
  const el = document.createElement('div')
  el.className = 'app-toast'; el.textContent = text
  document.body.appendChild(el)
  setTimeout(() => el.classList.add('out'), 3200)
  setTimeout(() => el.remove(), 3600)
}

export function ScheduleModal({ day, room, onClose, onSaved }) {
  const init = room?.starts_at ? roomStart(room) : defaultStart(day)
  const [title, setTitle] = useState(room?.title || '')
  const [date, setDate] = useState(dateVal(init))
  const [time, setTime] = useState(() => { const d = new Date(init); d.setMinutes(Math.round(d.getMinutes() / 15) * 15, 0, 0); return timeVal(d) })
  const [duration, setDuration] = useState(room?.duration || 30)
  const [notes, setNotes] = useState(room?.notes || '')
  const [guests, setGuests] = useState(() => (room?.invitees || []).map((i) => i.email))
  const statuses = Object.fromEntries((room?.invitees || []).map((i) => [i.email, i.status]))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError('')
    const starts_at = new Date(`${date}T${time}`).getTime() / 1000
    const body = { title, starts_at, duration: Number(duration), notes, invitees: guests, tz: tz() }
    try {
      const r = room ? await api(`/rooms/${room.code}`, { method: 'PATCH', body }) : await api('/rooms', { method: 'POST', body })
      const n = r.invitees?.length || 0
      const sent = n ? (r.emailed ? ` · invites emailed to ${n}` : ' · email not set up, share the invite links') : ''
      flashToast((room ? `Meeting updated: ${r.title}` : `Meeting scheduled: ${r.title}`) + sent)
      onSaved(r)
    } catch (err) { setError(err.message); setBusy(false) }
  }

  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="card modal sched-modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="row between"><h3>{room ? 'Edit meeting' : 'Schedule a meeting'}</h3>
          <button type="button" className="icon-btn" onClick={onClose}><X size={18} /></button></div>
        <input autoFocus className="sched-title" placeholder="Add a title" value={title} onChange={(e) => setTitle(e.target.value)} />
        <div className="sched-grid">
          <DatePick value={date} onChange={setDate} />
          <Pick icon={Clock} label="Time" value={time} options={TIMES} onChange={setTime} />
          <Pick label="Duration" value={Number(duration)} options={DURATIONS} onChange={setDuration} />
        </div>
        <Invitees value={guests} onChange={setGuests} statuses={statuses} />
        <textarea placeholder="Notes or agenda (optional)" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        {error && <p className="error small">{error}</p>}
        <div className="row end sched-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : room ? 'Save' : 'Schedule'}</button>
        </div>
      </form>
    </div>
  )
}
