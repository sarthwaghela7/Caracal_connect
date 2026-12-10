import { useState } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { api } from '../api.js'
import { useAuth } from '../App.jsx'
import Logo from '../components/Logo.jsx'

export default function Auth() {
  const { user, signIn } = useAuth()
  const loc = useLocation()
  const [mode, setMode] = useState('login')
  const [form, setForm] = useState({ name: '', email: '', password: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  if (user) return <Navigate to={loc.state?.from || '/meet'} replace />

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setError('')
    try { signIn(await api(`/auth/${mode === 'login' ? 'login' : 'register'}`, { method: 'POST', body: form })) }
    catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  const field = (k) => ({ value: form[k], onChange: (e) => setForm({ ...form, [k]: e.target.value }) })
  const swap = (m) => { setMode(m); setError('') }

  return (
    <div className="auth-page">
      <div className="auth-side">
        <Logo size={34} />
        <h1>Chat, call and <span className="accent">meet</span> in one place.</h1>
        <p className="muted">Message the people you work with, share files and photos, and jump into a video meeting whenever talking is faster.</p>
      </div>
      <div className="center">
        <form className="card auth" onSubmit={submit}>
          <div className="seg full">
            <button type="button" className={mode === 'login' ? 'sel' : ''} onClick={() => swap('login')}>Log in</button>
            <button type="button" className={mode === 'signup' ? 'sel' : ''} onClick={() => swap('signup')}>Sign up</button>
          </div>
          <div>
            <h2>{mode === 'login' ? 'Welcome back' : 'Create your account'}</h2>
            <p className="muted small">{mode === 'login' ? 'Log in with your email to continue.' : 'Your email is your identity on Connect. People can find you by it.'}</p>
          </div>
          {mode === 'signup' && <label>Full name<input required autoComplete="name" maxLength={60} {...field('name')} /></label>}
          <label>Email<input type="email" required autoComplete="email" {...field('email')} /></label>
          <label>Password<input type="password" required minLength={6}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'} {...field('password')} /></label>
          {error && <div className="error">{error}</div>}
          <button className="btn primary" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Create account'}</button>
        </form>
      </div>
    </div>
  )
}
