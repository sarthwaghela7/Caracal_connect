import { useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { api } from '../api.js'
import { useAuth } from '../App.jsx'
import { Emblem } from '../components/Logo.jsx'
import { ThemeToggle } from '../components/ThemeToggle.jsx'
import { DoodleCall } from '../components/Doodles.jsx'
import { Field } from './Auth.jsx'

/** Shown on a meeting link when nobody is signed in: an email and a name are enough to join. */
export default function GuestJoin() {
  const { code } = useParams()
  const { signIn } = useAuth()
  const loc = useLocation()
  const [email, setEmail] = useState(loc.state?.email || '') // filled in when coming from an emailed invite
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setError('')
    try { signIn(await api('/auth/guest', { method: 'POST', body: { email, name, room: code } })) }
    catch (err) { setError(err.message); setBusy(false) }
  }

  return (
    <div className="lg-page">
      <header className="lg-top"><Emblem size={32} /><ThemeToggle /></header>

      <main className="lg-main">
        <form className="lg-form" onSubmit={submit}>
          <div>
            <h1>Join the meeting</h1>
            <p className="lg-lead">Enter your email and the name others will see. No account needed.</p>
          </div>
          <Field label="Email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Field label="Display name" required autoComplete="name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          {error && <div className="error" role="alert">{error}</div>}
          <div className="lg-actions">
            <Link to="/login" state={{ from: loc.pathname, email }} className="btn ghost">Sign in instead</Link>
            <button className="btn primary" disabled={busy}>{busy ? 'Please wait…' : 'Continue'}</button>
          </div>
        </form>

        <div className="lg-art" aria-hidden="true"><DoodleCall /></div>
      </main>

      <footer className="lg-foot"><span>© {new Date().getFullYear()} Caracal</span><span>Connect</span></footer>
    </div>
  )
}
