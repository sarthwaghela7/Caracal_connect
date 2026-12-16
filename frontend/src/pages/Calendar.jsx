import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Plus, X } from '../icons.jsx'
import { DoodleFree } from '../components/Doodles.jsx'
import { api } from '../api.js'
import { addDays, fmtTime, onDay, roomEnd, roomStart, sameDay, ScheduleModal, startOfDay, startOfWeek, tz } from '../meet/schedule.jsx'
import { MeetingRow, useRooms } from './Meet.jsx'

const HOUR = 56 // px per hour in week view
const DAY_MS = 86400000

/** Place overlapping meetings side by side: each gets a column and the column count of its cluster. */
function layoutDay(evs) {
  const out = []
  let cluster = [], end = 0
  const flush = () => {
    const cols = Math.max(...cluster.map((c) => c.col)) + 1
    cluster.forEach((c) => out.push({ ...c, cols }))
    cluster = []; end = 0
  }
  for (const m of evs) {
    const s = roomStart(m).getTime(), e = roomEnd(m).getTime()
    if (cluster.length && s >= end) flush()
    const used = new Set(cluster.filter((c) => c.e > s).map((c) => c.col))
    let col = 0
    while (used.has(col)) col++
    cluster.push({ m, s, e, col })
    end = Math.max(end, e)
  }
  if (cluster.length) flush()
  return out
}

/** True on phone-width screens, kept in sync with resizes and rotation. */
function useNarrow(q = '(max-width: 760px)') {
  const [m, setM] = useState(() => matchMedia(q).matches)
  useEffect(() => {
    const mq = matchMedia(q), on = () => setM(mq.matches)
    mq.addEventListener('change', on); return () => mq.removeEventListener('change', on)
  }, [q])
  return m
}

export default function Calendar() {
  const today = startOfDay(new Date())
  const [view, setView] = useState(() => (localStorage.getItem('calView') === 'week' ? 'week' : 'month'))
  const [cursor, setCursor] = useState(today) // anchors month / week
  const [day, setDay] = useState(today)
  const [rooms, setRooms, load] = useRooms()
  const [sched, setSched] = useState(null)
  const nav = useNavigate()
  const open = (m) => (m.invited ? nav(`/invite/${m.invite_token}`) : setSched({ room: m }))
  const [error, setError] = useState('')
  const [now, setNow] = useState(new Date())
  const scroller = useRef()
  const narrow = useNarrow()
  const span = view === 'week' && narrow ? 3 : 7 // phones show three days at a time

  useEffect(() => { localStorage.setItem('calView', view) }, [view])
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(t) }, [])
  useEffect(() => {
    if (view !== 'week' || !scroller.current) return
    const h = cols.some((d) => sameDay(d, today)) ? Math.max(0, now.getHours() - 2) : 8
    scroller.current.scrollTop = HOUR * h
  }, [view, span, cursor.getTime()])

  const step = (n) => {
    const c = view === 'month' ? new Date(cursor.getFullYear(), cursor.getMonth() + n, 1) : addDays(cursor, span * n)
    setCursor(c)
    if (view === 'week') setDay(addDays(day, span * n))
  }
  const goToday = () => { setCursor(today); setDay(today) }
  const remove = async (c) => {
    if (!confirm('Remove this meeting? Its link will stop working.')) return
    try { await api(`/rooms/${c}?tz=${encodeURIComponent(tz())}`, { method: 'DELETE' }); setRooms((rs) => rs.filter((r) => r.code !== c)) } catch (e) { setError(e.message) }
  }
  const saved = (r) => { setSched(null); load(); const d = startOfDay(roomStart(r)); setDay(d); setCursor(d) }
  const pickDay = (d) => { setDay(d); if (view === 'month' && d.getMonth() !== cursor.getMonth()) setCursor(new Date(d.getFullYear(), d.getMonth(), 1)) }

  const weekStart = span === 7 ? startOfWeek(cursor) : startOfDay(cursor)
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(cursor), i)) // Mon..Sun, for month headers
  const cols = Array.from({ length: span }, (_, i) => addDays(weekStart, i)) // days shown in week view
  const title = view === 'month'
    ? <>{cursor.toLocaleDateString([], { month: 'long' })} <span>{cursor.getFullYear()}</span></>
    : (() => {
        const e = cols[span - 1], same = weekStart.getMonth() === e.getMonth()
        return <>{weekStart.toLocaleDateString([], { month: 'short', day: 'numeric' })} – {e.toLocaleDateString([], same ? { day: 'numeric' } : { month: 'short', day: 'numeric' })} <span>{e.getFullYear()}</span></>
      })()

  // month grid: 6 weeks starting Monday on/before the 1st
  const gridStart = startOfWeek(new Date(cursor.getFullYear(), cursor.getMonth(), 1))
  const cells = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i))
  const agenda = onDay(rooms, day)
  const upcoming = rooms.filter((r) => r.starts_at && roomEnd(r) > now).sort((a, b) => a.starts_at - b.starts_at).slice(0, 5)
  const monthCount = rooms.filter((r) => r.starts_at && roomStart(r).getMonth() === cursor.getMonth() && roomStart(r).getFullYear() === cursor.getFullYear()).length
  const nowTop = (now.getHours() + now.getMinutes() / 60) * HOUR

  return (
    <div className="cl">
      <header className="cl-bar">
        <div className="cl-title">
          <h1>{title}</h1>
          <span className="muted small">{view === 'month' ? `${monthCount} meeting${monthCount === 1 ? '' : 's'} this month` : `Week ${weekNumber(weekStart)}`}</span>
        </div>
        <div className="cl-nav">
          <button className="icon-btn" aria-label="Previous" data-tip="Previous" onClick={() => step(-1)}><ChevronLeft size={18} /></button>
          <button className="btn small" onClick={goToday}>Today</button>
          <button className="icon-btn" aria-label="Next" data-tip="Next" onClick={() => step(1)}><ChevronRight size={18} /></button>
        </div>
        <div className="seg cl-seg" role="tablist">
          {['month', 'week'].map((v) => <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'on' : ''} onClick={() => { setView(v); if (v === 'week') setCursor(day) }}>{v[0].toUpperCase() + v.slice(1)}</button>)}
        </div>
        <button className="btn primary cl-new" onClick={() => setSched({ day })}><Plus size={20} /> Create</button>
        <i className="cl-break" aria-hidden="true" />
      </header>

      {error && <div className="dash-error">{error}<button className="icon-btn sm" onClick={() => setError('')}><X size={14} /></button></div>}

      <div className="cl-body">
        <section className="cl-main">
          {view === 'month' ? (
            <div className="cl-month">
              <div className="cl-dow">{weekDays.map((d) => <span key={d}>{d.toLocaleDateString([], { weekday: 'short' })}</span>)}</div>
              <div className="cl-cells">
                {cells.map((d) => {
                  const evs = onDay(rooms, d)
                  const cls = ['cl-cell', d.getMonth() !== cursor.getMonth() && 'out', sameDay(d, day) && 'sel', sameDay(d, today) && 'today', d < today && 'past', (d.getDay() + 6) % 7 > 4 && 'weekend'].filter(Boolean).join(' ')
                  return (
                    <div key={d} className={cls} onClick={() => pickDay(d)} onDoubleClick={() => d >= today && setSched({ day: d })}>
                      <div className="cl-cell-head">
                        <span className="cl-num">{d.getDate() === 1 ? d.toLocaleDateString([], { month: 'short', day: 'numeric' }) : d.getDate()}</span>
                        {d >= today && <button className="cl-add" aria-label="Schedule on this day" onClick={(e) => { e.stopPropagation(); setDay(d); setSched({ day: d }) }}><Plus size={14} /></button>}
                      </div>
                      <div className="cl-evs">
                        {evs.slice(0, 2).map((m) => (
                          <button key={m.code} className={`cl-ev ${m.participants ? 'live' : ''} ${roomEnd(m) < now ? 'done' : ''}`} title={`${fmtTime(roomStart(m))} ${m.title}`}
                            onClick={(e) => { e.stopPropagation(); setDay(d); open(m) }}>
                            <span className="cl-ev-time">{fmtTime(roomStart(m))}</span><span className="cl-ev-title">{m.title}</span>
                          </button>
                        ))}
                        {evs.length > 2 && <span className="cl-more">+{evs.length - 2} more</span>}
                      </div>
                      {evs.length > 0 && <div className="cl-dots" aria-hidden="true">{evs.slice(0, 3).map((m) => <i key={m.code} />)}</div>}
                    </div>
                  )
                })}
              </div>
            </div>
          ) : (
            <div className="cl-week" style={{ '--cols': span }}>
              <div className="cl-week-head">
                <span className="cl-gmt">{gmtLabel()}</span>
                {cols.map((d) => (
                  <button key={d} className={`cl-wh ${sameDay(d, today) ? 'today' : ''} ${sameDay(d, day) ? 'sel' : ''}`} onClick={() => setDay(d)}>
                    <small>{d.toLocaleDateString([], { weekday: 'short' })}</small><b>{d.getDate()}</b>
                  </button>
                ))}
              </div>
              <div className="cl-week-scroll" ref={scroller}>
                <div className="cl-week-grid" style={{ height: HOUR * 24, '--hour': `${HOUR}px` }}>
                  <div className="cl-hours">{Array.from({ length: 24 }, (_, h) => <span key={h} style={{ top: h * HOUR }}>{h ? fmtTime(new Date(2000, 0, 1, h)) : ''}</span>)}</div>
                  {cols.map((d) => (
                    <div key={d} className={`cl-col ${sameDay(d, today) ? 'today' : ''} ${d < today ? 'past' : ''}`}
                      onClick={(e) => {
                        const y = e.clientY - e.currentTarget.getBoundingClientRect().top
                        const at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, Math.floor(y / HOUR * 2) * 30)
                        if (at < now) return
                        setDay(d); setSched({ day: at })
                      }}>
                      {layoutDay(onDay(rooms, d)).map(({ m, col, cols }) => {
                        const s = roomStart(m), top = (s.getHours() + s.getMinutes() / 60) * HOUR
                        const mins = Math.min(m.duration || 30, (startOfDay(s).getTime() + DAY_MS - s.getTime()) / 60000)
                        const height = Math.max(24, (mins / 60) * HOUR - 3)
                        return (
                          <button key={m.code} className={`cl-wev ${m.participants ? 'live' : ''} ${roomEnd(m) < now ? 'done' : ''} ${height < 40 ? 'short' : ''}`}
                            style={{ top: top + 1, height, left: `calc(${(col / cols) * 100}% + 3px)`, width: `calc(${100 / cols}% - 6px)` }}
                            onClick={(e) => { e.stopPropagation(); setDay(d); open(m) }}>
                            <b>{m.title}</b><span>{fmtTime(s)} – {fmtTime(roomEnd(m))}</span>
                          </button>
                        )
                      })}
                      {sameDay(d, today) && <i className="cl-now" style={{ top: nowTop }} />}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </section>

        <aside className="cl-side">
          <div className="cl-side-head">
            <div>
              <small>{sameDay(day, today) ? 'Today' : day.toLocaleDateString([], { weekday: 'long' })}</small>
              <h3>{day.toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' })}</h3>
            </div>
            {day >= today && <button className="icon-btn" data-tip="Schedule on this day" onClick={() => setSched({ day })}><Plus size={18} /></button>}
          </div>
          {agenda.length ? (
            <div className="cl-agenda">{agenda.map((m) => <MeetingRow key={m.code} m={m} compact onEdit={(r) => setSched({ room: r })} onRemove={remove} />)}</div>
          ) : (
            <div className="cl-side-empty">
              <DoodleFree />
              <b>No meetings</b>
              <p className="muted small">{day < today ? 'Nothing happened on this day.' : `Double-click a day${view === 'week' ? ' or click a time slot' : ''} to schedule.`}</p>
            </div>
          )}

          {upcoming.length > 0 && <>
            <h4 className="cl-side-label">Coming up</h4>
            <div className="cl-upcoming">
              {upcoming.map((m) => (
                <button key={m.code} className="cl-up" onClick={() => { const d = startOfDay(roomStart(m)); setDay(d); setCursor(d) }}>
                  <span className="cl-up-date"><small>{roomStart(m).toLocaleDateString([], { month: 'short' })}</small><b>{roomStart(m).getDate()}</b></span>
                  <span className="cl-up-text"><b className="ellipsis">{m.title}</b><small>{roomStart(m).toLocaleDateString([], { weekday: 'short' })} · {fmtTime(roomStart(m))} · {m.duration} min</small></span>
                  {m.participants > 0 && <span className="status live"><i />Live</span>}
                </button>
              ))}
            </div>
          </>}
        </aside>
      </div>

      {sched && <ScheduleModal day={sched.day || day} room={sched.room} onClose={() => setSched(null)} onSaved={saved} />}
    </div>
  )
}

function weekNumber(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const n = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - n)
  return Math.ceil(((t - new Date(Date.UTC(t.getUTCFullYear(), 0, 1))) / DAY_MS + 1) / 7)
}

function gmtLabel() {
  const off = -new Date().getTimezoneOffset(), h = Math.trunc(off / 60), m = Math.abs(off % 60)
  return `GMT${off >= 0 ? '+' : '−'}${Math.abs(h)}${m ? `:${String(m).padStart(2, '0')}` : ''}`
}
