import { useState } from 'react'
import { api } from '../api.js'
import { X } from '../icons.jsx'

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

/** Create or edit a scheduled meeting. */
export function ScheduleModal({ day, room, onClose, onSaved }) {
  const init = room?.starts_at ? roomStart(room) : defaultStart(day)
  const [title, setTitle] = useState(room?.title || '')
  const [date, setDate] = useState(dateVal(init))
  const [time, setTime] = useState(timeVal(init))
  const [duration, setDuration] = useState(room?.duration || 30)
  const [notes, setNotes] = useState(room?.notes || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError('')
    const starts_at = new Date(`${date}T${time}`).getTime() / 1000
    const body = { title, starts_at, duration: Number(duration), notes }
    try {
      const r = room ? await api(`/rooms/${room.code}`, { method: 'PATCH', body }) : await api('/rooms', { method: 'POST', body })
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
          <label>Date<input type="date" required value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <label>Time<input type="time" required value={time} onChange={(e) => setTime(e.target.value)} /></label>
          <label>Duration
            <select value={duration} onChange={(e) => setDuration(e.target.value)}>
              {[15, 30, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} hr${m > 60 ? 's' : ''}`}</option>)}
            </select>
          </label>
        </div>
        <textarea placeholder="Notes or agenda (optional)" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        {error && <p className="error small">{error}</p>}
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : room ? 'Save' : 'Schedule'}</button>
        </div>
      </form>
    </div>
  )
}

/** Original line illustration for empty days. */
export function EmptyArt() {
  return (
    <svg className="empty-art" viewBox="0 0 260 150" fill="none" aria-hidden="true">
      <circle cx="210" cy="26" r="10" fill="#FFC21A" />
      <path d="M150 40c10-22 30-26 42-18" stroke="#FFA000" strokeWidth="2" strokeLinecap="round" />
      <path d="M78 70c-20-6-14-22 4-24s18-14 10-24" stroke="#cdbfa9" strokeWidth="2" strokeLinecap="round" />
      <circle cx="62" cy="118" r="30" fill="#FFD9B0" />
      <rect x="92" y="88" width="46" height="50" rx="14" fill="#FF8C00" opacity=".9" />
      <path d="M138 100h8a8 8 0 0 1 0 16h-8" stroke="#FF8C00" strokeWidth="4" />
      <rect x="160" y="62" width="78" height="76" rx="12" stroke="#e5781c" strokeWidth="2.5" fill="#fff7ec" />
      <path d="M160 82h78" stroke="#e5781c" strokeWidth="2.5" />
      <circle cx="182" cy="104" r="5" fill="#FFC21A" /><circle cx="199" cy="104" r="5" fill="#FF8C00" /><circle cx="216" cy="104" r="5" fill="#e5531c" opacity=".8" />
      <path d="M20 139h226" stroke="#d9cdbb" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}
