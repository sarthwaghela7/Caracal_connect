import ThemeSwitcher from '../components/ThemeSwitcher.jsx'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Calendar, CalendarPlus, Check, ChevronLeft, ChevronRight, Clock, Copy, Keyboard, Link2, Lightning, Pencil, Plus, Video, X } from '../icons.jsx'
import { api } from '../api.js'
import { useAuth } from '../App.jsx'
import { useChat } from '../meet/chat.jsx'
import { Emblem } from '../components/Logo.jsx'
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
          {m.guest ? <span className="in-call">{m.participants ? 'Live · you left' : 'Attended'} · </span> : null}{m.participants ? <span className="in-call">{m.participants} in call · </span> : null}{m.code}{m.notes ? ` · ${m.notes}` : ''}
        </div>
      </div>
      <button className="icon-btn" title="Copy link" onClick={copy}>{copied ? <Check size={17} /> : <Copy size={17} />}</button>
      {onEdit && scheduled && !m.guest && <button className="icon-btn" title="Edit" onClick={() => onEdit(m)}><Pencil size={17} /></button>}
      {onRemove && !m.guest && <button className="icon-btn" title="Remove meeting" onClick={() => onRemove(m.code)}><X size={17} /></button>}
      <button className={`btn small ${m.participants || soon ? 'primary' : ''}`} onClick={() => nav(`/room/${m.code}`)}>{m.guest ? 'Join again' : m.participants ? 'Join now' : 'Join'}</button>
    </div>
  )
}

function greeting(h) { return h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening' }
const mood = (h) => (h < 5 ? '🌙' : h < 12 ? '☀️' : h < 17 ? '🌤️' : h < 20 ? '🌇' : '🌙')

/** A ticking clock: seconds are what make the page feel alive. */
function LiveClock() {
  const [t, setT] = useState(new Date())
  useEffect(() => { const id = setInterval(() => setT(new Date()), 1000); return () => clearInterval(id) }, [])
  const hm = t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
  return <div className="cx-clock" aria-label="Current time"><b>{hm}</b><span className="cx-sec">{String(t.getSeconds()).padStart(2, '0')}</span></div>
}

function Stat({ icon, value, label, hot, onClick }) {
  return (
    <button className={`cx-stat ${hot ? 'hot' : ''}`} onClick={onClick}>
      <span className="msym cx-stat-ico" aria-hidden="true">{icon}</span>
      <b>{value}</b><small>{label}</small>
    </button>
  )
}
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
              {n > 0 && <i className="wcount">{n}</i>}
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
  const { unreadDm, unreadGroups } = useChat()
  const today = startOfDay(new Date())
  const [now, setNow] = useState(new Date())
  const [day, setDay] = useState(today)
  const [rooms, setRooms, load] = useRooms()
  const [showToday, setShowToday] = useState(() => localStorage.getItem('showToday') === '1')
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
  const live = rooms.find((r) => r.participants > 0)
  const next = rooms.filter((r) => r.starts_at && roomEnd(r) > now).sort((a, b) => a.starts_at - b.starts_at)[0]
  const todayCount = onDay(rooms, today).filter((r) => roomEnd(r) > now).length
  // every meeting that belongs to today: scheduled ones plus instant rooms started today
  const todayRooms = rooms.filter((r) => sameDay(roomStart(r), today)).sort((a, b) => roomStart(b) - roomStart(a))
  const todayAll = todayRooms.length
  const attendedToday = todayRooms.filter((r) => r.guest).length

  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i))
  const weekCount = week.reduce((n, d) => n + onDay(rooms, d).length, 0)
  const focus = live || next

  return (
    <div className="meet-page cx home-live">
      <div className="meet-theme"><ThemeSwitcher compact /></div>
      <section className="cx-left">
        <div className="cx-hero">
          <i className="orb o1" /><i className="orb o2" /><i className="orb o3" />
          <Emblem size={120} className="cx-mark" />
          <div className="cx-hero-top">
            <p className="cx-date">{now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</p>
            <LiveClock />
          </div>
          <h1 className="cx-hello">{greeting(now.getHours())},<br /><span className="accent">{user.name.split(' ')[0]}</span> <span className="wave" aria-hidden="true">{mood(now.getHours())}</span></h1>
          <p className="cx-sub">
            {todayCount ? `${todayCount} meeting${todayCount > 1 ? 's' : ''} still ahead today.` : todayAll ? `${todayAll} meeting${todayAll > 1 ? 's' : ''} today${attendedToday ? `, ${attendedToday} attended` : ''}.` : 'Nothing else on the books today. A good time to catch up.'}
          </p>
          <div className="cx-stats">
            <Stat icon="event" value={todayAll} label="Today" onClick={() => setDay(today)} hot={todayAll > 0} />
            <Stat icon="date_range" value={weekCount} label="This week" onClick={() => nav('/calendar')} />
            <Stat icon="mark_chat_unread" value={unreadDm + unreadGroups} label="Unread" onClick={() => nav('/chats')} hot={unreadDm + unreadGroups > 0} />
          </div>
        </div>

        <div className={`up-card ${live ? 'is-live' : ''}`}>
          {focus ? <>
            <div className="up-top">
              <span className="up-tag">{live ? <><i className="pulse" /> Live now</> : 'Up next'}</span>
              <span className="up-when">{live ? `${live.participants} in call` : until(roomStart(next) - now)}</span>
            </div>
            <b className="up-title ellipsis">{focus.title}</b>
            <span className="muted small">{focus.starts_at ? `${roomStart(focus).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} · ${fmtTime(roomStart(focus))} – ${fmtTime(roomEnd(focus))}` : focus.code}</span>
            <div className="up-actions">
              <button className="btn primary small" onClick={() => nav(`/room/${focus.code}`)}><Video size={16} /> {focus.guest ? 'Join again' : 'Join'}</button>
              <button className="btn small" onClick={() => copy(focus.code)}>{copied === focus.code ? <Check size={16} /> : <Copy size={16} />} Copy link</button>
            </div>
          </> : <>
            <div className="up-top"><span className="up-tag">Up next</span></div>
            <b className="up-title">Your calendar is clear</b>
            <span className="muted small">Plan something with your team, or take the quiet time.</span>
          </>}
        </div>

        {todayRooms.length > 0 && (
          <div className={`today-card ${showToday ? 'open' : ''}`}>
            <button className="today-head" onClick={() => { setShowToday(!showToday); localStorage.setItem('showToday', showToday ? '0' : '1') }} aria-expanded={showToday}>
              <span className="up-tag">Today’s meetings</span>
              <span className="up-when">{todayRooms.length}{attendedToday ? ` · ${attendedToday} attended` : ''}</span>
              <span className="msym today-chev">{showToday ? 'expand_less' : 'expand_more'}</span>
            </button>
            {showToday && todayRooms.slice(0, 5).map((r) => (
              <button key={r.code} className="today-row" onClick={() => nav(`/room/${r.code}`)}>
                <b className="ellipsis">{r.title}</b>
                <span className="muted small">{fmtTime(roomStart(r))} · {r.guest ? 'Attended' : 'Hosted'}{r.participants ? ' · Live' : ''}</span>
              </button>
            ))}
          </div>
        )}

        <div className="cx-actions">
          <button className="cx-act main" onClick={startNow}><span className="cx-ico"><Lightning size={20} /></span><b>Start now</b><small>Instant room</small></button>
          <button className="cx-act c2" onClick={() => setSched({})}><span className="cx-ico"><CalendarPlus size={20} /></span><b>Schedule</b><small>Pick a time</small></button>
          <button className="cx-act c3" onClick={linkLater}><span className="cx-ico"><Link2 size={20} /></span><b>Get a link</b><small>Use it later</small></button>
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
      </section>

      {sched && <ScheduleModal day={sched.day || day} room={sched.room} onClose={() => setSched(null)}
        onSaved={(r) => { setSched(null); load(); setDay(startOfDay(roomStart(r))) }} />}

      {created && (
        <div className="modal-bg" onClick={() => setCreated(null)}>
          <div className="card modal" onClick={(e) => e.stopPropagation()}>
            <h3>Here’s your meeting link</h3>
            <p className="muted small">Share it with the people you want to meet. </p>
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
