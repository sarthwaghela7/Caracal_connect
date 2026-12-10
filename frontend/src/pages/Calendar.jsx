import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Plus, X } from '../icons.jsx'
import { api } from '../api.js'
import { addDays, EmptyArt, fmtTime, onDay, roomEnd, roomStart, sameDay, ScheduleModal, startOfDay, startOfWeek } from '../meet/schedule.jsx'
import { MeetingRow, useRooms } from './Meet.jsx'

const HOUR = 52 // px per hour in week view

export default function Calendar() {
  const nav = useNavigate()
  const today = startOfDay(new Date())
  const [view, setView] = useState(() => localStorage.getItem('calView') || 'month')
  const [cursor, setCursor] = useState(today) // anchors month / week
  const [day, setDay] = useState(today)
  const [rooms, setRooms, load] = useRooms()
  const [sched, setSched] = useState(null)
  const [error, setError] = useState('')
  const scroller = useRef()

  useEffect(() => { localStorage.setItem('calView', view) }, [view])
  useEffect(() => { if (view === 'week' && scroller.current) scroller.current.scrollTop = HOUR * 7.5 }, [view])

  const step = (n) => setCursor(view === 'month' ? new Date(cursor.getFullYear(), cursor.getMonth() + n, 1) : addDays(cursor, 7 * n))
  const goToday = () => { setCursor(today); setDay(today) }
  const remove = async (c) => {
    if (!confirm('Remove this meeting? Its link will stop working.')) return
    try { await api(`/rooms/${c}`, { method: 'DELETE' }); setRooms((rs) => rs.filter((r) => r.code !== c)) } catch (e) { setError(e.message) }
  }
  const saved = (r) => { setSched(null); load(); const d = startOfDay(roomStart(r)); setDay(d); setCursor(d) }

  const label = view === 'month'
    ? cursor.toLocaleDateString([], { month: 'long', year: 'numeric' })
    : (() => { const s = startOfWeek(cursor), e = addDays(s, 6)
        return `${s.toLocaleDateString([], { day: 'numeric', month: 'short' })} – ${e.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}` })()

  // month grid: 6 weeks starting Monday on/before the 1st
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1)
  const gridStart = startOfWeek(first)
  const cells = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i))
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(cursor), i))
  const agenda = onDay(rooms, day)
  const upcoming = rooms.filter((r) => r.starts_at && roomEnd(r) > new Date()).sort((a, b) => a.starts_at - b.starts_at).slice(0, 4)
  const now = new Date()

  return (
    <div className="meet-page cal">
      <div className="cal-bar">
        <h1>{label}</h1>
        <div className="row cal-nav">
          <button className="btn small" onClick={goToday}>Today</button>
          <button className="icon-btn" onClick={() => step(-1)}><ChevronLeft size={16} /></button>
          <button className="icon-btn" onClick={() => step(1)}><ChevronRight size={16} /></button>
        </div>
        <div className="seg">
          {['month', 'week'].map((v) => <button key={v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>{v[0].toUpperCase() + v.slice(1)}</button>)}
        </div>
        <button className="btn primary new-btn" onClick={() => setSched({ day })}><Plus size={16} /> Schedule</button>
      </div>

      {error && <div className="dash-error">{error}<button className="icon-btn sm" onClick={() => setError('')}><X size={14} /></button></div>}

      <div className="cal-body">
        <div className="cal-main">
          {view === 'month' ? (
            <div className="month">
              {weekDays.map((d) => <div key={d} className="month-head">{d.toLocaleDateString([], { weekday: 'short' })}</div>)}
              {cells.map((d) => {
                const evs = onDay(rooms, d)
                return (
                  <div key={d} className={`mcell ${d.getMonth() !== cursor.getMonth() ? 'out' : ''} ${sameDay(d, day) ? 'sel' : ''} ${d < today ? 'gone' : ''}`}
                    onClick={() => setDay(d)} onDoubleClick={() => setSched({ day: d })}>
                    <span className={`mnum ${sameDay(d, today) ? 'today' : ''}`}>{d.getDate()}</span>
                    {evs.slice(0, 2).map((m) => (
                      <button key={m.code} className={`chip ${m.participants ? 'live' : ''}`} onClick={(e) => { e.stopPropagation(); setDay(d); setSched({ room: m }) }}>
                        <i />{fmtTime(roomStart(m))} {m.title}
                      </button>
                    ))}
                    {evs.length > 2 && <span className="more">+{evs.length - 2} more</span>}
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="week">
              <div className="week-head">
                <span />
                {weekDays.map((d) => (
                  <button key={d} className={`wh ${sameDay(d, today) ? 'today' : ''} ${sameDay(d, day) ? 'sel' : ''}`} onClick={() => setDay(d)}>
                    <small>{d.toLocaleDateString([], { weekday: 'short' })}</small><b>{d.getDate()}</b>
                  </button>
                ))}
              </div>
              <div className="week-scroll" ref={scroller}>
                <div className="week-grid" style={{ height: HOUR * 24 }}>
                  <div className="hours">{Array.from({ length: 24 }, (_, h) => <span key={h} style={{ top: h * HOUR }}>{h ? fmtTime(new Date(2000, 0, 1, h)) : ''}</span>)}</div>
                  {weekDays.map((d) => (
                    <div key={d} className={`wcol ${sameDay(d, today) ? 'today' : ''}`}
                      onClick={(e) => {
                        const y = e.clientY - e.currentTarget.getBoundingClientRect().top
                        const mins = Math.floor(y / HOUR * 2) * 30
                        setDay(d); setSched({ day: new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, mins) })
                      }}>
                      {onDay(rooms, d).map((m) => {
                        const s = roomStart(m), top = (s.getHours() + s.getMinutes() / 60) * HOUR
                        return (
                          <button key={m.code} className={`wev ${m.participants ? 'live' : ''} ${roomEnd(m) < now ? 'past' : ''}`}
                            style={{ top, height: Math.max(22, (m.duration / 60) * HOUR - 2) }}
                            onClick={(e) => { e.stopPropagation(); setDay(d); setSched({ room: m }) }}>
                            <b className="ellipsis">{m.title}</b><span>{fmtTime(s)} – {fmtTime(roomEnd(m))}</span>
                          </button>
                        )
                      })}
                      {sameDay(d, today) && <i className="now-line" style={{ top: (now.getHours() + now.getMinutes() / 60) * HOUR }} />}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        <aside className="cal-side">
          <div className="row between">
            <div><small className="muted">{sameDay(day, today) ? 'Today' : day.toLocaleDateString([], { weekday: 'long' })}</small>
              <h3>{day.toLocaleDateString([], { day: 'numeric', month: 'long' })}</h3></div>
            <button className="icon-btn" title="Schedule on this day" onClick={() => setSched({ day })}><Plus size={17} /></button>
          </div>
          {agenda.length ? (
            <div className="side-list">{agenda.map((m) => <MeetingRow key={m.code} m={m} onEdit={(r) => setSched({ room: r })} onRemove={remove} />)}</div>
          ) : (
            <div className="side-empty"><EmptyArt /><p className="muted small">Nothing scheduled. Double-click a day{view === 'week' ? ' or click a time slot' : ''} to add a meeting.</p></div>
          )}
          {upcoming.length > 0 && <>
            <h4 className="gm-h">Coming up</h4>
            {upcoming.map((m) => (
              <button key={m.code} className="up-row" onClick={() => { const d = startOfDay(roomStart(m)); setDay(d); setCursor(d) }}>
                <span className="up-date"><small>{roomStart(m).toLocaleDateString([], { month: 'short' })}</small><b>{roomStart(m).getDate()}</b></span>
                <span className="grow ellipsis"><b className="ellipsis">{m.title}</b><small className="muted">{fmtTime(roomStart(m))} · {m.duration} min</small></span>
              </button>
            ))}
          </>}
        </aside>
      </div>

      {sched && <ScheduleModal day={sched.day || day} room={sched.room} onClose={() => setSched(null)} onSaved={saved} />}
    </div>
  )
}
