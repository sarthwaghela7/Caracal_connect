import { useState } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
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

function Showcase() {
  return (
    <div className="au-show">
      <div className="au-orb o1" /><div className="au-orb o2" /><div className="au-orb o3" />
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
      <div className="au-copy">
        <h1>Talk, plan and <span className="accent">meet</span>,<br />without the tab juggling.</h1>
        <ul>
          <li><MessageSquare size={18} /> Chats and groups with files and pins</li>
          <li><Video size={18} /> Video meetings with a waiting room</li>
          <li><Calendar size={18} /> A calendar that joins in one click</li>
        </ul>
      </div>
    </div>
  )
}

export default function Auth({ mode = 'login' }) {
  const { user, signIn } = useAuth()
  const loc = useLocation()
  const [form, setForm] = useState({ name: '', email: '', password: '' })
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
    <div className="au">
      <section className="au-form-side">
        <Logo size={30} />
        <div className="au-theme"><ThemeSwitcher compact /></div>
        <form className="au-form" onSubmit={submit} key={mode}>
          <div className="au-head">
            <h2>{signup ? 'Create your account' : 'Welcome back'}</h2>
            <p className="muted">{signup ? 'It takes a few seconds. Your email is how people find you.' : 'Log in to pick up where you left off.'}</p>
          </div>
          {signup && <Field icon="person" label="Full name" required autoComplete="name" maxLength={60} placeholder="Ada Lovelace" {...field('name')} />}
          <Field icon="mail" label="Email" type="email" required autoComplete="email" placeholder="you@company.com" {...field('email')} />
          <Field icon="lock" label="Password" type={show ? 'text' : 'password'} required minLength={6} placeholder={signup ? 'At least 6 characters' : '••••••••'}
            autoComplete={signup ? 'new-password' : 'current-password'} {...field('password')}
            aside={<button type="button" className="af-link" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>} />
          {error && <div className="error">{error}</div>}
          <button className="btn primary au-submit" disabled={busy}>
            {busy ? 'Please wait…' : signup ? 'Create account' : 'Log in'} {!busy && <ArrowRight size={18} />}
          </button>
          <p className="au-switch muted">
            {signup ? <>Already have an account? <Link to="/login" state={loc.state}>Log in</Link></>
              : <>New to Connect? <Link to="/signup" state={loc.state}>Create an account</Link></>}
          </p>
        </form>
        <div className="au-foot">
          <div className="au-trust"><Check size={15} /> Encrypted passwords <Check size={15} /> No ads <Check size={15} /> Your data stays yours</div>
          <span className="muted small">© {new Date().getFullYear()} Connect</span>
        </div>
      </section>
      <Showcase />
    </div>
  )
}
