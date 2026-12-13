import { useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { api } from '../api.js'
import { useAuth } from '../App.jsx'
import Logo from '../components/Logo.jsx'
import ThemeSwitcher from '../components/ThemeSwitcher.jsx'
import { ArrowRight, Calendar, Check, MessageSquare, Video } from '../icons.jsx'

function Field({ label, aside, icon, ...props }) {
  return (
    <label className="af">
      <span className="af-top"><span>{label}</span>{aside}</span>
      <span className="af-box"><span className="msym af-ico">{icon}</span><input {...props} /></span>
    </label>
  )
}

function Showcase({ onGo }) {
  return (
    <div className="au-show">
      <div className="au-orb o1" /><div className="au-orb o2" /><div className="au-orb o3" />
      <div className="au-m au-m-top"><Logo size={40} /></div>
      <div className="au-stage">
      <div className="au-float f1">
        <div className="f-call">
          {['#e5781c', '#3f7d5c', '#6b5fd0', '#c2452d'].map((c, i) => <span key={i} style={{ background: c }}>{'ASMR'[i]}</span>)}
        </div>
        <div className="f-meta"><i className="pulse" /> Design sync · 4 in call</div>
      </div>
      <div className="au-float f2">
        <div className="f-bubble in">Can we move standup to 10?</div>
        <div className="f-bubble out">Done, invite updated 👍</div>
      </div>
      <div className="au-float f3"><b>10:00</b><span>Standup · 15 min</span></div>
      </div>
      <div className="au-copy">
        <h1>Talk, plan and <span className="accent">meet</span>,<br />without the tab juggling.</h1>
        <ul>
          <li><MessageSquare size={18} /> Chats and groups with files and pins</li>
          <li><Video size={18} /> Video meetings with a waiting room</li>
          <li><Calendar size={18} /> A calendar that joins in one click</li>
        </ul>
        <div className="au-m au-cta">
          <button className="btn primary au-submit" onClick={() => onGo('/login')}>Log in <ArrowRight size={18} /></button>
          <button className="btn au-ghost" onClick={() => onGo('/signup')}>Create account</button>
        </div>
      </div>
      <div className="au-m au-m-theme"><span>Appearance</span><ThemeSwitcher compact /></div>
    </div>
  )
}

export default function Auth({ mode = 'login' }) {
  const { user, signIn } = useAuth()
  const loc = useLocation()
  const nav = useNavigate()
  const [form, setForm] = useState({ name: '', email: '', password: '' })
  const [show, setShow] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [guest, setGuest] = useState(false)
  const signup = mode === 'signup'
  // On phones the first thing people see is the landing page; the form comes after tapping Log in / Create account.
  const welcome = !loc.state?.skip
  const go = (path) => nav(path, { state: { ...loc.state, skip: true } })

  if (user) return <Navigate to={loc.state?.from || '/meet'} replace />

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setError('')
    try { signIn(await api(guest ? '/auth/guest' : `/auth/${signup ? 'register' : 'login'}`, { method: 'POST', body: guest ? { name: form.name } : form })) }
    catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  const field = (k) => ({ value: form[k], onChange: (e) => setForm({ ...form, [k]: e.target.value }) })

  return (
    <div className={`au ${welcome ? 'welcome' : 'in-form'}`}>
      <section className="au-form-side">
        <div className="au-topbar"><Logo size={46} />
          <button type="button" className="au-back" onClick={() => nav(mode === 'signup' ? '/signup' : '/login', { state: { ...loc.state, skip: false } })}>← Back</button></div>
        <form className="au-form" onSubmit={submit} key={mode}>
          <div className="au-head">
            <h2>{guest ? 'Join as a guest' : signup ? 'Create your account' : 'Welcome back'}</h2>
            <p className="muted">{guest ? 'No account needed. Enter your name and you can join the meeting.' : signup ? 'It takes a few seconds. Your email is how people find you.' : 'Log in to pick up where you left off.'}</p>
          </div>
          {(signup || guest) && <Field icon="person" label="Full name" required autoComplete="name" maxLength={60} placeholder="Ada Lovelace" {...field('name')} />}
          {!guest && <>
            <Field icon="mail" label="Email" type="email" required autoComplete="email" placeholder="you@company.com" {...field('email')} />
            <Field icon="lock" label="Password" type={show ? 'text' : 'password'} required minLength={6} placeholder={signup ? 'At least 6 characters' : '••••••••'}
              autoComplete={signup ? 'new-password' : 'current-password'} {...field('password')}
              aside={<button type="button" className="af-link" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>} />
          </>}
          {error && <div className="error">{error}</div>}
          <button className="btn primary au-submit" disabled={busy}>
            {busy ? 'Please wait…' : guest ? 'Join as guest' : signup ? 'Create account' : 'Log in'} {!busy && <ArrowRight size={18} />}
          </button>
          {/* Guest login disabled for now. To re-enable, uncomment this button and the /auth/guest endpoint in backend/main.py.
          <button type="button" className="btn au-ghost au-guest" onClick={() => { setGuest(!guest); setError('') }}>
            {guest ? 'I have an account' : 'Continue as guest'}
          </button>
          */}
          <p className="au-switch muted">
            {signup ? <>Already have an account? <Link to="/login" state={{ ...loc.state, skip: true }}>Log in</Link></>
              : <>New to Connect? <Link to="/signup" state={{ ...loc.state, skip: true }}>Create an account</Link></>}
          </p>
        </form>
        <div className="au-foot">
          <div className="au-trust"><Check size={15} /> Encrypted passwords <Check size={15} /> No ads <Check size={15} /> Your data stays yours</div>
          <span className="muted small">© {new Date().getFullYear()} Connect</span>
        </div>
      </section>
      <Showcase onGo={go} />
    </div>
  )
}
