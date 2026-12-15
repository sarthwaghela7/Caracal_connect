import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, CalendarDots, CalendarPlus, Check, Copy, Keyboard, Lightning, Link2, Pencil, Video, X } from '../icons.jsx'
import { api } from '../api.js'
import { DoodleFree } from '../components/Doodles.jsx'
import { useAuth } from '../App.jsx'
import { addDays, fmtTime, linkFor, onDay, roomEnd, roomStart, sameDay, ScheduleModal, startOfDay } from '../meet/schedule.jsx'

const CODE = /[a-z]{3}-[a-z]{4}-[a-z]{3}/

export function useRooms() {
  const [rooms, setRooms] = useState([])
  const load = () => api('/rooms').then(setRooms).catch(() => {})
  useEffect(() => { load(); const t = setInterval(load, 8000); return () => clearInterval(t) }, [])
  return [rooms, setRooms, load]
}

/** One meeting in an agenda list. `compact` stacks the actions under the title (narrow side panels). */
export function MeetingRow({ m, onEdit, onRemove, compact }) {
  const nav = useNavigate()
  const [copied, setCopied] = useState(false)
  const now = new Date()
  const scheduled = !!m.starts_at
  const live = m.participants > 0
  const soon = scheduled && !live && roomStart(m) - now < 10 * 60000 && roomEnd(m) > now
  const past = scheduled && roomEnd(m) < now && !live
  const copy = async () => { await navigator.clipboard.writeText(linkFor(m.code)); setCopied(true); setTimeout(() => setCopied(false), 1500) }
  return (
    <div className={`mrow ${compact ? 'compact' : ''} ${past ? 'past' : ''} ${live ? 'live' : ''}`}>
      <span className="mrow-ico"><Video size={20} /></span>
      <div className="mrow-main">
        <div className="mrow-title">
          <b className="ellipsis">{m.title}</b>
          {live && <span className="status live">Live</span>}
          {soon && <span className="status soon">Starting soon</span>}
          {m.guest && <span className="status next">{live ? 'You left' : 'Attended'}</span>}
        </div>
        <div className="mrow-sub ellipsis">
          {scheduled ? `${fmtTime(roomStart(m))} – ${fmtTime(roomEnd(m))}` : m.created_at ? `Started ${fmtTime(roomStart(m))}` : 'Any time'}
          {live ? ` · ${m.participants} in call` : ''} · {m.code}
        </div>
      </div>
      <div className="mrow-actions">
        <button className="icon-btn" data-tip={copied ? 'Copied' : 'Copy link'} aria-label="Copy link" onClick={copy}>{copied ? <Check size={20} /> : <Copy size={20} />}</button>
        {onEdit && scheduled && !m.guest && <button className="icon-btn" data-tip="Edit" aria-label="Edit" onClick={() => onEdit(m)}><Pencil size={20} /></button>}
        {onRemove && !m.guest && <button className="icon-btn" data-tip="Remove" aria-label="Remove" onClick={() => onRemove(m.code)}><X size={20} /></button>}
        <button className={`btn small ${live || soon ? 'primary' : ''}`} onClick={() => nav(`/room/${m.code}`)}>{m.guest ? 'Join again' : 'Join'}</button>
      </div>
    </div>
  )
}

function greeting(d) {
  const h = d.getHours()
  return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

/** "in 2 h 5 min" / "in 12 min" / "now" until a start time. */
function until(t, now) {
  const m = Math.round((t - now) / 60000)
  if (m <= 0) return 'now'
  if (m < 60) return `in ${m} min`
  const h = Math.floor(m / 60)
  if (h < 24) return `in ${h} h${m % 60 ? ` ${m % 60} min` : ''}`
  const d = Math.round(h / 24)
  return `in ${d} day${d > 1 ? 's' : ''}`
}

function Tile({ icon: Icon, title, text, onClick, tone }) {
  return (
    <button className={`mh-tile ${tone || ''}`} onClick={onClick}>
      <span className="mh-tile-ico"><Icon size={22} /></span>
      <b>{title}</b>
      <span className="mh-tile-text">{text}</span>
    </button>
  )
}

export default function Meet() {
  const nav = useNavigate()
  const { user } = useAuth()
  const [now, setNow] = useState(new Date())
  const today = startOfDay(now)
  const [day, setDay] = useState(today)
  const [rooms, setRooms, load] = useRooms()
  const [code, setCode] = useState('')
  const [sched, setSched] = useState(null)
  const [created, setCreated] = useState(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(t) }, [])

  const startNow = async () => {
    setError('')
    try { nav(`/room/${(await api('/rooms', { method: 'POST', body: {} })).code}`) } catch (e) { setError(e.message) }
  }
  const linkLater = async () => {
    setError('')
    try { const r = await api('/rooms', { method: 'POST', body: {} }); setRooms((rs) => [r, ...rs]); setCreated(r) } catch (e) { setError(e.message) }
  }
  const parsed = code.trim().toLowerCase().match(CODE)?.[0]
  const join = async (e) => {
    e.preventDefault(); setError('')
    if (!parsed) return setError('That doesn’t look like a meeting code (abc-defg-hij).')
    try { await api(`/rooms/${parsed}`); nav(`/room/${parsed}`) } catch (err) { setError(err.message) }
  }
  const remove = async (c) => {
    if (!confirm('Remove this meeting? Its link will stop working.')) return
    try { await api(`/rooms/${c}`, { method: 'DELETE' }); setRooms((rs) => rs.filter((r) => r.code !== c)) } catch (e) { setError(e.message) }
  }
  const copy = async (c) => { await navigator.clipboard.writeText(linkFor(c)); setCopied(c); setTimeout(() => setCopied(false), 1500) }

  // today also lists instant rooms started today and meetings attended as a guest
  const forDay = (d) => sameDay(d, today) ? rooms.filter((r) => sameDay(roomStart(r), d)).sort((a, b) => roomStart(a) - roomStart(b)) : onDay(rooms, d)
  const events = forDay(day)
  const isToday = sameDay(day, today)
  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i))
  const live = rooms.find((r) => r.participants > 0)
  const next = rooms.filter((r) => r.starts_at && roomEnd(r) > now && !(r.participants > 0)).sort((a, b) => a.starts_at - b.starts_at)[0]
  const focus = live || next

  const first = (user?.name || '').split(' ')[0]

  return (
    <div className="mh">
      <header className="mh-greet">
        <div>
          <h1>{greeting(now)}{first ? `, ${first}` : ''}</h1>
          <p className="mh-lead">{now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })} · {now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</p>
        </div>
      </header>

      <section className="mh-tiles" aria-label="Start or join">
        <Tile icon={Lightning} tone="hot" title="Start now" text="Open a room and invite people as you go" onClick={startNow} />
        <Tile icon={CalendarPlus} title="Schedule" text="Pick a time and share the invite" onClick={() => setSched({})} />
        <Tile icon={Link2} title="Get a link" text="Create a room to use later" onClick={linkLater} />
        <form className="mh-tile mh-join" onSubmit={join}>
          <span className="mh-tile-ico"><Keyboard size={22} /></span>
          <b>Join with a code</b>
          <div className="mh-join-row">
            <input placeholder="abc-defg-hij" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Meeting code or link" />
            <button className="icon-btn" aria-label="Join" disabled={!parsed}><ArrowRight size={20} /></button>
          </div>
        </form>
      </section>
      {error && <div className="dash-error">{error}<button className="icon-btn sm" onClick={() => setError('')}><X size={16} /></button></div>}

      {focus && (
        <section className={`mh-spot ${live ? 'is-live' : ''}`}>
          <div className="mh-spot-when">
            <span className={`status ${live ? 'live' : 'next'}`}>{live ? 'Happening now' : 'Up next'}</span>
            <strong>{live ? `${live.participants} in call` : until(roomStart(focus), now)}</strong>
          </div>
          <div className="mh-spot-main">
            <b className="ellipsis">{focus.title}</b>
            <span className="muted small">{sameDay(roomStart(focus), today) ? 'Today' : roomStart(focus).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}, {fmtTime(roomStart(focus))} · {focus.code}</span>
          </div>
          <button className="icon-btn" aria-label="Copy link" data-tip={copied === focus.code ? 'Copied' : 'Copy link'} onClick={() => copy(focus.code)}>{copied === focus.code ? <Check size={20} /> : <Copy size={20} />}</button>
          <button className="btn primary" onClick={() => nav(`/room/${focus.code}`)}><Video size={18} /> {focus.guest ? 'Join again' : 'Join'}</button>
        </section>
      )}

      <section className="mh-agenda">
        <header className="mh-agenda-head">
          <h2>Your week</h2>
          <button className="btn ghost small" onClick={() => nav('/calendar')}><CalendarDots size={18} /> Open calendar</button>
        </header>
        <div className="mh-week">
          <div className="mh-days" role="tablist" aria-label="Pick a day">
            {week.map((d) => {
              const n = forDay(d).length
              return (
                <button key={d} role="tab" aria-selected={sameDay(d, day)} className={`mh-day ${sameDay(d, day) ? 'on' : ''}`} onClick={() => setDay(d)}>
                  <span className="mh-day-name">{sameDay(d, today) ? 'Today' : d.toLocaleDateString([], { weekday: 'short' })}</span>
                  <span className="mh-day-num">{d.getDate()}</span>
                  {n > 0 && <i>{n}</i>}
                </button>
              )
            })}
          </div>
          <div className="mh-daylist">
            <h3>{isToday ? 'Today' : day.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
            {events.length ? (
              <div className="mh-list">{events.map((m) => <MeetingRow key={m.code} m={m} onEdit={(r) => setSched({ room: r })} onRemove={remove} />)}</div>
            ) : (
              <div className="mh-empty">
                <DoodleFree />
                <div>
                  <b>{isToday ? 'Nothing else today' : 'Nothing scheduled'}</b>
                  <p className="muted">A free slot. Keep it, or plan something with your team.</p>
                  <button className="btn small" onClick={() => setSched({ day })}><CalendarPlus size={18} /> Schedule a meeting</button>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {sched && <ScheduleModal day={sched.day || day} room={sched.room} onClose={() => setSched(null)}
        onSaved={(r) => { setSched(null); load(); setDay(startOfDay(roomStart(r))) }} />}

      {created && (
        <div className="modal-bg" onClick={() => setCreated(null)}>
          <div className="card modal mh-created" onClick={(e) => e.stopPropagation()}>
            <div className="row between"><h3>Your room is ready</h3><button className="icon-btn" aria-label="Close" onClick={() => setCreated(null)}><X size={22} /></button></div>
            <p className="muted">Send this link to the people you want in the room. It keeps working, so you can use it again later.</p>
            <div className="linkbox">
              <span className="ellipsis">{linkFor(created.code)}</span>
              <button className="icon-btn" aria-label="Copy link" onClick={() => copy(created.code)}>{copied === created.code ? <Check size={20} /> : <Copy size={20} />}</button>
            </div>
            <div className="row end"><button className="btn ghost" onClick={() => nav(`/room/${created.code}`)}>Join now</button></div>
          </div>
        </div>
      )}
    </div>
  )
}
