import { createContext, useContext, useEffect, useState } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { api, getToken, setToken } from './api.js'
import Auth from './pages/Auth.jsx'
import Chats from './pages/Chats.jsx'
import Meet from './pages/Meet.jsx'
import Calendar from './pages/Calendar.jsx'
import Room from './pages/Room.jsx'
import Invite from './pages/Invite.jsx'
import Trackers from './pages/Trackers.jsx'
import Tracker from './pages/Tracker.jsx'
import Shell from './components/Shell.jsx'
import { ChatProvider } from './meet/chat.jsx'

const AuthCtx = createContext(null)
export const useAuth = () => useContext(AuthCtx)

export const isGuest = (u) => !!u?.email?.endsWith('@guest.local')

function Protected({ children, allowGuest = false }) {
  const { user, signOut } = useAuth()
  const loc = useLocation()
  if (!user) return <Navigate to="/login" state={{ from: loc.pathname }} replace />
  if (isGuest(user) && !allowGuest) {
    return (
      <div className="center"><div className="card auth">
        <h2>You’re signed in as a guest</h2>
        <p className="muted">Guests can join meetings from a link. Create an account to use chats, groups and the calendar.</p>
        <div className="row">
          <button className="btn primary" onClick={async () => { await signOut(); location.assign('/signup') }}>Create account</button>
          <button className="btn" onClick={signOut}>Sign out</button>
        </div>
      </div></div>
    )
  }
  return children
}

export default function App() {
  const [user, setUser] = useState(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    if (!getToken()) return setReady(true)
    api('/me').then(setUser).catch(() => setToken(null)).finally(() => setReady(true))
  }, [])

  const signIn = ({ token, user }) => { setToken(token); setUser(user) }
  const signOut = async () => { try { await api('/auth/logout', { method: 'POST' }) } catch {} setToken(null); setUser(null) }

  if (!ready) return <div className="center muted">Loading…</div>
  return (
    <AuthCtx.Provider value={{ user, signIn, signOut }}>
      <Routes>
        <Route path="/login" element={<Auth mode="login" key="login" />} />        <Route path="/signup" element={<Auth mode="signup" key="signup" />} />
        <Route element={<Protected><ChatProvider><Shell /></ChatProvider></Protected>}>
          <Route path="/chats" element={<Chats key="dm" />} />
          <Route path="/chats/:id" element={<Chats key="dm" />} />
          <Route path="/groups" element={<Chats key="group" kind="group" />} />
          <Route path="/groups/:id" element={<Chats key="group" kind="group" />} />
          <Route path="/meet" element={<Meet />} />
          <Route path="/calendar" element={<Calendar />} />
          <Route path="/trackers" element={<Trackers />} />
          <Route path="/trackers/:id" element={<Tracker />} />
        </Route>
        <Route path="/invite/:token" element={<Invite />} />
        <Route path="/room/:code" element={<Protected allowGuest><Room /></Protected>} />
        <Route path="*" element={<Navigate to="/meet" replace />} />
      </Routes>
    </AuthCtx.Provider>
  )
}
