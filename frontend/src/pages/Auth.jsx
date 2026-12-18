import { useState } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { api } from '../api.js'
import { useAuth } from '../App.jsx'
import { Emblem } from '../components/Logo.jsx'
import { ThemeToggle } from '../components/ThemeToggle.jsx'
import { DoodleCall } from '../components/Doodles.jsx'

export function Field({ label, aside, ...props }) {
  return (
    <label className="lg-field">
      <span className="lg-field-top"><span>{label}</span>{aside}</span>
      <input {...props} />
    </label>
  )
}

export default function Auth({ mode = 'login' }) {
  const { user, signIn } = useAuth()
  const loc = useLocation()
  const [form, setForm] = useState({ name: '', email: loc.state?.email || '', password: '' })
  const [show, setShow] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const signup = mode === 'signup'

  if (user) return <Navigate to={loc.state?.from || '/meet'} replace />

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setError('')
    try { signIn(await api(`/auth/${signup ? 'register' : 'login'}`, { method: 'POST', body: form })) }
    catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  const field = (k) => ({ value: form[k], onChange: (e) => setForm({ ...form, [k]: e.target.value }) })

  return (
    <div className="lg-page">
      <header className="lg-top"><Emblem size={32} /><ThemeToggle /></header>

      <main className="lg-main">
        <form className="lg-form" onSubmit={submit} key={mode}>
          <div>
            <h1>{signup ? 'Create your account' : 'Sign in'}</h1>
            <p className="lg-lead">{signup ? 'Your email is how colleagues find you for chats and meetings.' : 'Continue to Caracal Connect.'}</p>
          </div>
          {signup && <Field label="Full name" required autoComplete="name" maxLength={60} {...field('name')} />}
          <Field label="Email" type="email" required autoComplete="email" {...field('email')} />
          <Field label="Password" type={show ? 'text' : 'password'} required minLength={6}
            autoComplete={signup ? 'new-password' : 'current-password'} {...field('password')}
            placeholder={signup ? 'At least 6 characters' : undefined}
            aside={<button type="button" className="lg-link" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>} />
          {error && <div className="error">{error}</div>}
          <div className="lg-actions">
            {signup
              ? <Link to="/login" state={loc.state} className="btn ghost">Sign in instead</Link>
              : <Link to="/signup" state={loc.state} className="btn ghost">Create account</Link>}
            <button className="btn primary" disabled={busy}>{busy ? 'Please wait…' : signup ? 'Create account' : 'Sign in'}</button>
          </div>
        </form>

        <div className="lg-art" aria-hidden="true">
          <DoodleCall />
          <p>Chats, groups, a calendar and video meetings in one place.</p>
        </div>
      </main>

      <footer className="lg-foot"><span>© {new Date().getFullYear()} Caracal</span><span>Connect</span></footer>
    </div>
  )
}
