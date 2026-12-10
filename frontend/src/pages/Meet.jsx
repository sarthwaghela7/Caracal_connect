import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Calendar, CalendarPlus, Check, ChevronLeft, ChevronRight, Clock, Copy, Keyboard, Link2, Lightning, Pencil, Plus, Video, X } from '../icons.jsx'
import { api } from '../api.js'
import { useAuth } from '../App.jsx'
import { addDays, fmtTime, linkFor, onDay, roomEnd, roomStart, sameDay, ScheduleModal, startOfDay } from '../meet/schedule.jsx'

const CODE = /[a-z]{3}-[a-z]{4}-[a-z]{3}/

export function NewMenu({ onStart, onSchedule, onLink, big }) {
  const [open, setOpen] = useState(false)
  const ref = useRef()
  useEffect(() => {
    const h = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false)
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h)
  }, [])
  const act = (f) => () => { setOpen(false); f() }
  return (
    <div className="new-menu" ref={ref}>
      <button className={`btn primary new-btn ${big ? 'big' : ''}`} onClick={() => setOpen(!open)}><Plus size={16} /> New</button>
      {open && (
        <div className="menu-pop">
          <button onClick={act(onStart)}><Lightning size={17} /><span><b>Start an instant meeting</b><small>Open a room right now</small></span></button>
          <button onClick={act(onSchedule)}><CalendarPlus size={17} /><span><b>Schedule a meeting</b><small>Pick a date and time</small></span></button>
          <button onClick={act(onLink)}><Link2 size={17} /><span><b>Create a link for later</b><small>Share it, join any time</small></span></button>
        </div>
      )}
    </div>
  )
}

export function useRooms() {
  const [rooms, setRooms] = useState([])
  const load = () => api('/rooms').then(setRooms).catch(() => {})
  useEffect(() => { load(); const t = setInterval(load, 8000); return () => clearInterval(t) }, [])
  return [rooms, setRooms, load]
}

export function MeetingRow({ m, onEdit, onRemove }) {
  const nav = useNavigate()
  const [copied, setCopied] = useState(false)
  const now = new Date()
  const scheduled = !!m.starts_at
  const soon = scheduled && roomStart(m) - now < 10 * 60000 && roomEnd(m) > now
  const past = scheduled && roomEnd(m) < now && !m.participants
  const copy = async () => { await navigator.clipboard.writeText(linkFor(m.code)); setCopied(true); setTimeout(() => setCopied(false), 1500) }
  return (
    <div className={`agenda-row ${past ? 'past' : ''}`}>
      <div className="agenda-time">
        {scheduled ? <><b>{fmtTime(roomStart(m))}</b><span>{fmtTime(roomEnd(m))}</span></> : <span className="muted small">Any time</span>}
      </div>
      <i className={`agenda-bar ${m.participants ? 'live' : ''}`} />
      <div className="grow ellipsis">
        <b className="ellipsis">{m.title}</b>
        <div className="muted small ellipsis">
          {m.participants ? <span className="in-call">{m.participants} in call · </span> : null}{m.code}{m.notes ? ` · ${m.notes}` : ''}
        </div>
      </div>
      <button className="icon-btn" title="Copy link" onClick={copy}>{copied ? <Check size={17} /> : <Copy size={17} />}</button>
      {onEdit && scheduled && <button className="icon-btn" title="Edit" onClick={() => onEdit(m)}><Pencil size={17} /></button>}
      {onRemove && <button className="icon-btn" title="Remove meeting" onClick={() => onRemove(m.code)}><X size={17} /></button>}
      <button className={`btn small ${m.participants || soon ? 'primary' : ''}`} onClick={() => nav(`/room/${m.code}`)}>{m.participants ? 'Join now' : 'Join'}</button>
    </div>
  )
}

function greeting(h) { return h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening' }
function until(ms) {
  const m = Math.round(ms / 60000)
  if (m <= 0) return 'now'
  if (m < 60) return `in ${m} min`
  const h = Math.floor(m / 60), r = m % 60
  return h < 24 ? `in ${h}h${r ? ` ${r}m` : ''}` : `in ${Math.round(h / 24)} day${h >= 36 ? 's' : ''}`
}
const ROW = 56 // px per hour row; 5 rows are visible

function HourWheel({ day, events, now, isToday, onJoin, onEdit, onRemove, onAdd }) {
  const ref = useRef()
  const [center, setCenter] = useState(0)
  const byHour = (h) => events.filter((m) => roomStart(m).getHours() === h)
  useEffect(() => {
    const first = events.length ? roomStart(events[0]).getHours() : isToday ? now.getHours() : 9
    setCenter(first)
    const id = requestAnimationFrame(() => { if (ref.current) ref.current.scrollTop = first * ROW })
    return () => cancelAnimationFrame(id)
  }, [day.getTime()])
  const onScroll = () => setCenter(Math.max(0, Math.min(23, Math.round(ref.current.scrollTop / ROW))))
  const go = (h) => ref.current?.scrollTo({ top: h * ROW, behavior: 'smooth' })
  const evs = byHour(center)
  return (
    <div className="wheel-wrap">
      <div className="wheel" ref={ref} onScroll={onScroll}>
        <div style={{ height: ROW * 2 }} />
        {Array.from({ length: 24 }, (_, h) => {
          const d = Math.abs(h - center)
          const n = byHour(h).length
          const nowHour = isToday && now.getHours() === h
          return (
            <button key={h} className={`wrow d${Math.min(d, 3)} ${nowHour ? 'now' : ''}`} style={{ height: ROW }} onClick={() => (d ? go(h) : onAdd(h))}>
              <span className="wtime">{fmtTime(new Date(2000, 0, 1, h))}</span>
              {n > 0 && <i className="wdots">{Array.from({ length: Math.min(n, 3) }, (_, k) => <b key={k} />)}</i>}
            </button>
          )
        })}
        <div style={{ height: ROW * 2 }} />
      </div>
      <div className="wheel-marks" aria-hidden="true"><i /><i /></div>
      <div className="wheel-detail" key={`${day.getTime()}-${center}`}>
        {evs.length ? evs.map((m) => (
          <div key={m.code} className={`wd-ev ${m.participants ? 'live' : ''}`}>
            <div className="grow ellipsis"><b className="ellipsis">{m.title}</b>
              <span>{fmtTime(roomStart(m))} – {fmtTime(roomEnd(m))}{m.participants ? ` · ${m.participants} in call` : ''}</span></div>
            <button className="icon-btn sm" title="Edit" onClick={() => onEdit(m)}><Pencil size={15} /></button>
            <button className="icon-btn sm" title="Remove" onClick={() => onRemove(m.code)}><X size={15} /></button>
            <button className="btn small primary" onClick={() => onJoin(m)}>Join</button>
          </div>
        )) : (
          <button className="wd-free" onClick={() => onAdd(center)}><Plus size={15} /> Free at {fmtTime(new Date(2000, 0, 1, center))}. Schedule something</button>
        )}
      </div>
    </div>
  )
}

export default function Meet() {
  const nav = useNavigate()
  const { user } = useAuth()
  const today = startOfDay(new Date())
  const [now, setNow] = useState(new Date())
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

  const events = onDay(rooms, day)
  const isToday = sameDay(day, today)
  const links = rooms.filter((r) => !r.starts_at).sort((a, b) => b.participants - a.participants || b.created_at - a.created_at).slice(0, 4)
  const live = rooms.find((r) => r.participants > 0)
  const next = rooms.filter((r) => r.starts_at && roomEnd(r) > now).sort((a, b) => a.starts_at - b.starts_at)[0]
  const todayCount = onDay(rooms, today).filter((r) => roomEnd(r) > now).length

  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i))
  const focus = live || next

  return (
    <div className="meet-page cx">
      <section className="cx-left">
        <p className="cx-date">{now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        <h1 className="cx-hello">{greeting(now.getHours())},<br /><span className="accent">{user.name.split(' ')[0]}</span></h1>
        <p className="muted cx-sub">
          {todayCount ? `${todayCount} meeting${todayCount > 1 ? 's' : ''} still ahead today.` : 'Nothing else on the books today.'}
        </p>

        <div className={`up-card ${live ? 'is-live' : ''}`}>
          {focus ? <>
            <div className="up-top">
              <span className="up-tag">{live ? <><i className="pulse" /> Live now</> : 'Up next'}</span>
              <span className="up-when">{live ? `${live.participants} in call` : until(roomStart(next) - now)}</span>
            </div>
            <b className="up-title ellipsis">{focus.title}</b>
            <span className="muted small">{focus.starts_at ? `${roomStart(focus).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} · ${fmtTime(roomStart(focus))} – ${fmtTime(roomEnd(focus))}` : focus.code}</span>
            <div className="up-actions">
              <button className="btn primary small" onClick={() => nav(`/room/${focus.code}`)}><Video size={16} /> Join</button>
              <button className="btn small" onClick={() => copy(focus.code)}>{copied === focus.code ? <Check size={16} /> : <Copy size={16} />} Copy link</button>
            </div>
          </> : <>
            <div className="up-top"><span className="up-tag">Up next</span></div>
            <b className="up-title">Your calendar is clear</b>
            <span className="muted small">Plan something with your team, or take the quiet time.</span>
          </>}
        </div>

        <div className="cx-actions">
          <button className="cx-act main" onClick={startNow}><Lightning size={20} /><b>Start now</b><small>Instant room</small></button>
          <button className="cx-act" onClick={() => setSched({})}><CalendarPlus size={20} /><b>Schedule</b><small>Pick a time</small></button>
          <button className="cx-act" onClick={linkLater}><Link2 size={20} /><b>Get a link</b><small>Use it later</small></button>
        </div>

        <form className="cx-join" onSubmit={join}>
          <Keyboard size={18} />
          <input placeholder="Have a code? abc-defg-hij" value={code} onChange={(e) => setCode(e.target.value)} />
          <button className="icon-btn go" disabled={!parsed} title="Join"><ArrowRight size={18} /></button>
        </form>
        {error && <div className="dash-error">{error}<button className="icon-btn sm" onClick={() => setError('')}><X size={14} /></button></div>}
      </section>

      <section className="cx-day">
        <header className="cx-day-head">
          <div>
            <h3>{isToday ? 'Today' : day.toLocaleDateString([], { weekday: 'long' })}</h3>
            <span className="muted small">{events.length ? `${events.length} scheduled` : 'Free all day'}</span>
          </div>
          <button className="icon-btn" title="Open calendar" onClick={() => nav('/calendar')}><Calendar size={18} /></button>
        </header>
        <div className="day-pills">
          {week.map((d) => {
            const n = onDay(rooms, d).length
            return (
              <button key={d} className={`dpill ${sameDay(d, day) ? 'on' : ''}`} onClick={() => setDay(d)}>
                {sameDay(d, today) ? 'Today' : d.toLocaleDateString([], { weekday: 'short', day: 'numeric' })}
                {n > 0 && <i>{n}</i>}
              </button>
            )
          })}
        </div>
        <HourWheel day={day} events={events} now={now} isToday={isToday}
          onJoin={(m) => nav(`/room/${m.code}`)} onEdit={(m) => setSched({ room: m })} onRemove={remove}
          onAdd={(h) => setSched({ day: new Date(day.getFullYear(), day.getMonth(), day.getDate(), h) })} />
        {links.length > 0 && (
          <div className="cx-links">
            <h4 className="gm-h"><Link2 size={15} /> Saved links</h4>
            {links.map((m) => <MeetingRow key={m.code} m={m} onRemove={remove} />)}
          </div>
        )}
      </section>

      {sched && <ScheduleModal day={sched.day || day} room={sched.room} onClose={() => setSched(null)}
        onSaved={(r) => { setSched(null); load(); setDay(startOfDay(roomStart(r))) }} />}

      {created && (
        <div className="modal-bg" onClick={() => setCreated(null)}>
          <div className="card modal" onClick={(e) => e.stopPropagation()}>
            <h3>Here’s your meeting link</h3>
            <p className="muted small">Share it with the people you want to meet. It’s kept under “Saved links”.</p>
            <div className="linkbox">
              <span className="ellipsis">{linkFor(created.code)}</span>
              <button className="btn small primary" onClick={() => copy(created.code)}>{copied === created.code ? 'Copied!' : 'Copy'}</button>
            </div>
            <div className="row end">
              <button className="btn ghost" onClick={() => setCreated(null)}>Close</button>
              <button className="btn" onClick={() => nav(`/room/${created.code}`)}><Video size={16} /> Join now</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
