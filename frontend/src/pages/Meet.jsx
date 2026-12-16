import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarDots, CalendarPlus, Check, ChevronLeft, ChevronRight, Copy, Keyboard, Link2, NewVideo, Pencil, Plus, Video, X } from '../icons.jsx'
import { api } from '../api.js'
import { DoodleCalendar, DoodleCall, DoodleFree, DoodleLink } from '../components/Doodles.jsx'
import { addDays, fmtTime, linkFor, onDay, roomEnd, roomStart, sameDay, ScheduleModal, startOfDay, tz } from '../meet/schedule.jsx'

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
          {m.invited && <span className={`status ${m.invite_status === 'accepted' ? 'next' : 'soon'}`}>{m.invite_status === 'accepted' ? `From ${m.host_name}` : `Invite from ${m.host_name}`}</span>}
          {!m.invited && m.invitees?.length > 0 && <span className="status next" title={m.invitees.map((i) => `${i.email}: ${i.status}`).join('\n')}>
            {m.invitees.filter((i) => i.status === 'accepted').length}/{m.invitees.length} accepted</span>}
        </div>
        <div className="mrow-sub ellipsis">
          {scheduled ? `${fmtTime(roomStart(m))} – ${fmtTime(roomEnd(m))}` : m.created_at ? `Started ${fmtTime(roomStart(m))}` : 'Any time'}
          {live ? ` · ${m.participants} in call` : ''} · {m.code}
        </div>
      </div>
      <div className="mrow-actions">
        <button className="icon-btn" data-tip={copied ? 'Copied' : 'Copy link'} aria-label="Copy link" onClick={copy}>{copied ? <Check size={20} /> : <Copy size={20} />}</button>
        {m.invited && m.invite_status !== 'accepted' && <button className="btn small" onClick={() => nav(`/invite/${m.invite_token}`)}>Respond</button>}
        {onEdit && scheduled && !m.guest && !m.invited && <button className="icon-btn" data-tip="Edit" aria-label="Edit" onClick={() => onEdit(m)}><Pencil size={20} /></button>}
        {onRemove && !m.guest && !m.invited && <button className="icon-btn" data-tip="Remove" aria-label="Remove" onClick={() => onRemove(m.code)}><X size={20} /></button>}
        <button className={`btn small ${live || soon ? 'primary' : ''}`} onClick={() => nav(`/room/${m.code}`)}>{m.guest ? 'Join again' : 'Join'}</button>
      </div>
    </div>
  )
}

/** "New meeting" button with its three options. */
function NewMenu({ onStart, onLink, onSchedule }) {
  const [open, setOpen] = useState(false)
  const ref = useRef()
  useEffect(() => {
    if (!open) return
    const h = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false)
    const k = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k)
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k) }
  }, [open])
  const act = (f) => () => { setOpen(false); f() }
  return (
    <div className="new-menu" ref={ref}>
      <button className="btn primary mh-new" aria-expanded={open} onClick={() => setOpen(!open)}><NewVideo size={20} /> New meeting</button>
      {open && (
        <div className="menu-pop" role="menu">
          <button role="menuitem" onClick={act(onLink)}><Link2 size={20} /> Create a meeting for later</button>
          <button role="menuitem" onClick={act(onStart)}><Plus size={20} /> Start an instant meeting</button>
          <button role="menuitem" onClick={act(onSchedule)}><CalendarPlus size={20} /> Schedule a meeting</button>
        </div>
      )}
    </div>
  )
}

const SLIDES = [
  { art: DoodleCall, title: 'Meet face to face', text: 'Start a room in one click and bring in anyone who has the link.' },
  { art: DoodleCalendar, title: 'Plan ahead', text: 'Schedule meetings and see the whole week at a glance in Calendar.' },
  { art: DoodleLink, title: 'Share a link', text: 'Create a link now and use it whenever your team is ready.' },
]

function Carousel() {
  const [i, setI] = useState(0)
  const [paused, setPaused] = useState(false)
  useEffect(() => {
    if (paused) return
    const t = setInterval(() => setI((n) => (n + 1) % SLIDES.length), 7000)
    return () => clearInterval(t)
  }, [paused])
  const s = SLIDES[i], Art = s.art
  const go = (n) => setI((n + SLIDES.length) % SLIDES.length)
  return (
    <div className="art" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
      <div className="art-stage">
        <button className="icon-btn art-nav prev" aria-label="Previous" onClick={() => go(i - 1)}><ChevronLeft size={24} /></button>
        <div className="art-slide" key={i}><Art /><h3>{s.title}</h3><p>{s.text}</p></div>
        <button className="icon-btn art-nav next" aria-label="Next" onClick={() => go(i + 1)}><ChevronRight size={24} /></button>
      </div>
      <div className="art-dots">{SLIDES.map((x, n) => <button key={n} className={n === i ? 'on' : ''} aria-label={x.title} onClick={() => go(n)} />)}</div>
    </div>
  )
}

export default function Meet() {
  const nav = useNavigate()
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
    try { await api(`/rooms/${c}?tz=${encodeURIComponent(tz())}`, { method: 'DELETE' }); setRooms((rs) => rs.filter((r) => r.code !== c)) } catch (e) { setError(e.message) }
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

  return (
    <div className="mh">
      <div className="mh-hero">
        <section className="mh-left">
          <h1>Meetings for everyone on your team</h1>
          <p className="mh-lead">Start a call, plan the week, and pick up the conversation in chat, all from one place.</p>
          <div className="mh-cta">
            <NewMenu onStart={startNow} onLink={linkLater} onSchedule={() => setSched({})} />
            <form className="mh-code" onSubmit={join}>
              <label className="mh-input">
                <Keyboard size={22} />
                <input placeholder="Enter a code or link" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Meeting code or link" />
              </label>
              <button className="btn ghost" disabled={!parsed}>Join</button>
            </form>
          </div>
          {error && <div className="dash-error">{error}<button className="icon-btn sm" onClick={() => setError('')}><X size={16} /></button></div>}

          {focus && (
            <div className={`mh-next ${live ? 'is-live' : ''}`}>
              <span className={`status ${live ? 'live' : 'next'}`}>{live ? 'Happening now' : 'Up next'}</span>
              <div className="mh-next-main">
                <b className="ellipsis">{focus.title}</b>
                <span className="muted small">{live ? `${live.participants} in call` : `${sameDay(roomStart(focus), today) ? 'Today' : roomStart(focus).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}, ${fmtTime(roomStart(focus))}`}</span>
              </div>
              <button className="icon-btn" aria-label="Copy link" data-tip={copied === focus.code ? 'Copied' : 'Copy link'} onClick={() => copy(focus.code)}>{copied === focus.code ? <Check size={20} /> : <Copy size={20} />}</button>
              <button className="btn primary small" onClick={() => nav(`/room/${focus.code}`)}>{focus.guest ? 'Join again' : 'Join'}</button>
            </div>
          )}
        </section>

        <section className="mh-right"><Carousel /></section>
      </div>

      <section className="mh-agenda">
        <header className="mh-agenda-head">
          <h2>{isToday ? 'Today' : day.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
          <button className="btn ghost small" onClick={() => nav('/calendar')}><CalendarDots size={18} /> Open calendar</button>
        </header>
        <div className="mh-days" role="tablist" aria-label="Pick a day">
          {week.map((d) => {
            const n = forDay(d).length
            return (
              <button key={d} role="tab" aria-selected={sameDay(d, day)} className={`mh-day ${sameDay(d, day) ? 'on' : ''}`} onClick={() => setDay(d)}>
                {sameDay(d, today) ? 'Today' : d.toLocaleDateString([], { weekday: 'short', day: 'numeric' })}
                {n > 0 && <i>{n}</i>}
              </button>
            )
          })}
        </div>
        {events.length ? (
          <div className="mh-list">{events.map((m) => <MeetingRow key={m.code} m={m} onEdit={(r) => setSched({ room: r })} onRemove={remove} />)}</div>
        ) : (
          <div className="mh-empty">
            <DoodleFree />
            <div>
              <b>{isToday ? 'Nothing else today' : 'Nothing scheduled'}</b>
              <p className="muted">Enjoy the quiet, or plan something with your team.</p>
              <button className="btn small" onClick={() => setSched({ day })}><CalendarPlus size={18} /> Schedule a meeting</button>
            </div>
          </div>
        )}
      </section>

      {sched && <ScheduleModal day={sched.day || day} room={sched.room} onClose={() => setSched(null)}
        onSaved={(r) => { setSched(null); load(); setDay(startOfDay(roomStart(r))) }} />}

      {created && (
        <div className="modal-bg" onClick={() => setCreated(null)}>
          <div className="card modal mh-created" onClick={(e) => e.stopPropagation()}>
            <div className="row between"><h3>Here’s your meeting link</h3><button className="icon-btn" aria-label="Close" onClick={() => setCreated(null)}><X size={22} /></button></div>
            <p className="muted">Copy this link and send it to people you want to meet with. Save it so you can use it later, too.</p>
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
