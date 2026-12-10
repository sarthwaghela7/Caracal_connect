import { useState } from 'react'
import { NavLink, Outlet, useMatch } from 'react-router-dom'
import { Calendar, LogOut, MessageSquare, Users, Video } from '../icons.jsx'
import { useAuth } from '../App.jsx'
import { useChat } from '../meet/chat.jsx'
import { Avatar } from './Tile.jsx'
import Logo, { Emblem } from './Logo.jsx'
import ThemeSwitcher from './ThemeSwitcher.jsx'

function Profile({ collapsed }) {
  const { user, signOut } = useAuth()
  const [open, setOpen] = useState(false)
  return (
    <div className="pop-wrap">
      <button className="profile-btn" onClick={() => setOpen(!open)} aria-label="Profile" data-tip={collapsed ? user.name : undefined}>
        <Avatar id={user.id} name={user.name} />
        <span className="profile-text"><b className="ellipsis">{user.name}</b><span className="ellipsis">{user.email}</span></span>
      </button>
      {open && (
        <>
          <div className="pop-bg" onClick={() => setOpen(false)} />
          <div className="pop profile-pop">
            <div className="profile-head">
              <Avatar id={user.id} name={user.name} size="md" />
              <div className="grow ellipsis"><b className="ellipsis">{user.name}</b><div className="muted small ellipsis">{user.email}</div></div>
            </div>
            <div className="pop-section"><span className="section-title">Appearance</span><ThemeSwitcher /></div>
            <button className="pop-item" onClick={signOut}><LogOut size={18} /><div>Log out</div></button>
          </div>
        </>
      )}
    </div>
  )
}

function Tab({ to, icon: Icon, label, badge, collapsed }) {
  return (
    <NavLink to={to} className="rail-item" data-tip={collapsed ? label : undefined}>
      {({ isActive }) => (
        <>
          <span className="rail-icon"><Icon size={22} weight={isActive ? 'fill' : 'duotone'} />{badge > 0 && <i className="badge">{badge > 99 ? '99+' : badge}</i>}</span>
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
      <nav className="rail">
        <button className="rail-brand" onClick={toggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          data-tip={collapsed ? 'Expand sidebar' : undefined} title={collapsed ? undefined : 'Collapse sidebar'}>
          {collapsed ? <Emblem size={34} /> : <Logo size={26} />}
        </button>
        <Tab to="/meet" icon={Video} label="Meet" collapsed={collapsed} />
        <Tab to="/calendar" icon={Calendar} label="Calendar" collapsed={collapsed} />
        <Tab to="/chats" icon={MessageSquare} label="Chats" badge={unreadDm} collapsed={collapsed} />
        <Tab to="/groups" icon={Users} label="Groups" badge={unreadGroups} collapsed={collapsed} />
        <div className="rail-spacer" />
        <Profile collapsed={collapsed} />
      </nav>
      <main className="shell-main"><Outlet /></main>
    </div>
  )
}
