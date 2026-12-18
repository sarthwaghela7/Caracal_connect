import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../api.js'
import { useAuth } from '../App.jsx'
import { Calendar, Check, Clock, Download, OpenInNew, Video, X } from '../icons.jsx'

const utc = (ts) => new Date(ts * 1000).toISOString().replace(/[-:]|\.\d{3}/g, '')
const iso = (ts) => new Date(ts * 1000).toISOString()

/** Links that open the event pre-filled in each calendar app, for people who'd rather not use the emailed invite. */
function calLinks(m) {
  const end = m.starts_at + m.duration * 60
  const details = `${m.notes ? m.notes + '\n\n' : ''}Join: ${m.link}`
  const q = (o) => new URLSearchParams(o).toString()
  return {
    google: `https://calendar.google.com/calendar/render?${q({ action: 'TEMPLATE', text: m.title, dates: `${utc(m.starts_at)}/${utc(end)}`, details, location: m.link })}`,
    outlook: `https://outlook.live.com/calendar/0/action/compose?${q({ subject: m.title, startdt: iso(m.starts_at), enddt: iso(end), body: details, location: m.link, path: '/calendar/action/compose', rru: 'addevent' })}`,
    office: `https://outlook.office.com/calendar/0/action/compose?${q({ subject: m.title, startdt: iso(m.starts_at), enddt: iso(end), body: details, location: m.link, path: '/calendar/action/compose', rru: 'addevent' })}`,
    ics: `/api/invites/${m.token}/ics`,
  }
}

/** Public page an invite email links to: accept / decline, then add it to any calendar. No account needed. */
export default function Invite() {
  const { token } = useParams()
  const [params] = useSearchParams()
  const { user } = useAuth()
  const nav = useNavigate()
  const [m, setM] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const auto = useRef(params.get('r'))

  const reply = async (status) => {
    setBusy(true); setError('')
    try { setM(await api(`/invites/${token}`, { method: 'POST', body: { status } })) } catch (e) { setError(e.message) }
    setBusy(false)
  }

  useEffect(() => {
    api(`/invites/${token}`).then((d) => {
      setM(d)
      const r = auto.current; auto.current = null
      if ((r === 'accepted' || r === 'declined') && d.status !== r) reply(r) // the Accept / Decline buttons in the email
    }).catch((e) => setError(e.message))
  }, [token])

  if (!m) return <div className="center">{error ? <div className="card auth"><h2>Invite not found</h2><p className="muted">{error}</p></div> : <span className="muted">Loading…</span>}</div>

  const start = new Date(m.starts_at * 1000), end = new Date((m.starts_at + m.duration * 60) * 1000)
  const past = end < new Date()
  const links = calLinks(m)
  return (
    <div className="center">
      <div className="card auth invite-card">
        <p className="muted small">{m.host_name} invited {m.email}</p>
        <h2>{m.title}</h2>
        <div className="invite-when">
          <span><Calendar size={18} /> {start.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span>
          <span><Clock size={18} /> {start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} – {end.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}</span>
        </div>
        {m.notes && <p className="invite-notes">{m.notes}</p>}

        {!past && (
          <div className="invite-rsvp">
            <span className="muted small">Going?</span>
            <button className={`btn small ${m.status === 'accepted' ? 'primary' : ''}`} disabled={busy} onClick={() => reply('accepted')}><Check size={16} /> Yes</button>
            <button className={`btn small ${m.status === 'declined' ? 'primary' : ''}`} disabled={busy} onClick={() => reply('declined')}><X size={16} /> No</button>
          </div>
        )}
        {error && <p className="error small">{error}</p>}

        {m.status === 'accepted' && !past && (
          <div className="invite-add">
            <b>Add to your calendar</b>
            <div className="invite-cals">
              <a className="btn small" href={links.google} target="_blank" rel="noreferrer"><OpenInNew size={16} /> Google</a>
              <a className="btn small" href={links.outlook} target="_blank" rel="noreferrer"><OpenInNew size={16} /> Outlook.com</a>
              <a className="btn small" href={links.office} target="_blank" rel="noreferrer"><OpenInNew size={16} /> Outlook (work)</a>
              <a className="btn small" href={links.ics} download><Download size={16} /> Apple / other (.ics)</a>
            </div>
            <p className="muted small">If you accepted from the email in Gmail, Outlook or Apple Mail, it’s already in your calendar.</p>
          </div>
        )}
        {m.status === 'declined' && <p className="muted small">You declined. {m.host_name} will see your reply.</p>}

        <div className="row">
          <button className="btn primary" onClick={() => nav(`/room/${m.code}`, { state: { email: m.email } })}><Video size={18} /> Join meeting</button>
          {user && <button className="btn ghost" onClick={() => nav('/calendar')}>Open Calendar</button>}
        </div>
      </div>
    </div>
  )
}
