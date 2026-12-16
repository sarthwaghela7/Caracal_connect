import { useEffect, useState } from 'react'
import { NavLink, Outlet, useMatch } from 'react-router-dom'
import { Calendar, LogOut, MessageSquare, Tracker, Users, Video } from '../icons.jsx'
import { useAuth } from '../App.jsx'
import { useChat } from '../meet/chat.jsx'
import { Avatar } from './Tile.jsx'
import { Emblem } from './Logo.jsx'
import { ThemePicker, ThemeToggle } from './ThemeToggle.jsx'

function Clock() {
  const [now, setNow] = useState(new Date())
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 15000); return () => clearInterval(t) }, [])
  return (
    <span className="appbar-clock">
      {now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · {now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}
    </span>
  )
}

function Profile() {
  const { user, signOut } = useAuth()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const k = (e) => e.key === 'Escape' && setOpen(false)
    addEventListener('keydown', k); return () => removeEventListener('keydown', k)
  }, [open])
  return (
    <div className="pop-wrap">
      <button className="profile-btn" onClick={() => setOpen(!open)} aria-label={`Account: ${user.name}`} aria-expanded={open} data-tip={open ? undefined : user.name}>
        <Avatar id={user.id} name={user.name} />
      </button>
      {open && (
        <>
          <div className="pop-bg" onClick={() => setOpen(false)} />
          <div className="pop profile-pop" role="dialog" aria-label="Account">
            <div className="profile-card">
              <Avatar id={user.id} name={user.name} size="md" />
              <b className="ellipsis">Hi, {user.name.split(' ')[0]}!</b>
              <span className="ellipsis">{user.email}</span>
            </div>
            <div className="theme-pick">
              <div className="section-title">Appearance</div>
              <ThemePicker />
            </div>
            <button className="pop-item" onClick={signOut}><LogOut size={18} /><div>Sign out</div></button>
          </div>
        </>
      )}
    </div>
  )
}

function Tab({ to, icon: Icon, label, badge }) {
  return (
    <NavLink to={to} className="rail-item">
      {({ isActive }) => (
        <>
          <span className="rail-icon"><Icon size={22} weight={isActive ? 'fill' : 'regular'} />{badge > 0 && <i className="badge">{badge > 99 ? '99+' : badge}</i>}</span>
          <span className="rail-label">{label}</span>
        </>
      )}
    </NavLink>
  )
}

export default function Shell() {
  const { unreadDm, unreadGroups } = useChat()
  const chatMatch = useMatch('/chats/:id')
  const groupMatch = useMatch('/groups/:id')
  const inChat = chatMatch || groupMatch
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('railCollapsed') === '1')
  const toggle = () => { setCollapsed(!collapsed); localStorage.setItem('railCollapsed', collapsed ? '0' : '1') }

  return (
    <div className={`shell ${inChat ? 'in-chat' : ''} ${collapsed ? 'rail-collapsed' : ''}`}>
      <header className="appbar">
        <div className="appbar-brand">
          <button className="icon-btn appbar-menu" onClick={toggle} aria-label={collapsed ? 'Expand menu' : 'Collapse menu'} aria-expanded={!collapsed}>
            <span className="msym" style={{ fontSize: 24 }}>menu</span>
          </button>
          <Emblem size={30} />
        </div>
        <span className="appbar-spacer" />
        <Clock />
        <ThemeToggle />
        <Profile />
      </header>
      <div className="shell-body">
        <nav className="rail" aria-label="Main">
          <Tab to="/meet" icon={Video} label="Meet" />
          <Tab to="/calendar" icon={Calendar} label="Calendar" />
          <Tab to="/chats" icon={MessageSquare} label="Chats" badge={unreadDm} />
          <Tab to="/groups" icon={Users} label="Groups" badge={unreadGroups} />
          <Tab to="/trackers" icon={Tracker} label="Trackers" />
          <div className="rail-spacer" />
        </nav>
        <main className="shell-main"><Outlet /></main>
      </div>
    </div>
  )
}
