import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { api, getToken } from '../api.js'
import { useAuth } from '../App.jsx'

const Ctx = createContext(null)
export const useChat = () => useContext(Ctx)

/** Holds the conversation list and the realtime user socket for the whole app shell. */
export function ChatProvider({ children }) {
  const { user } = useAuth()
  const [convs, setConvs] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [connected, setConnected] = useState(true)
  const listeners = useRef(new Set())
  const ws = useRef(null)
  const activeRef = useRef(null) // id of the chat currently on screen

  const refresh = useCallback(() => api('/conversations').then((c) => { setConvs(c); setLoaded(true) }).catch(() => setLoaded(true)), [])

  useEffect(() => {
    let stop = false; let retry = 0; let timer
    const handle = (m) => {
      if (m.type === 'message') {
        const msg = m.message
        setConvs((cs) => {
          const i = cs.findIndex((c) => c.id === msg.conv_id)
          if (i < 0) { refresh(); return cs }
          const c = cs[i]
          const seen = msg.sender_id === user.id || msg.kind === 'system' || (activeRef.current === c.id && document.visibilityState === 'visible')
          return [{ ...c, last: msg, last_at: msg.created_at, unread: seen ? c.unread : c.unread + 1 }, ...cs.filter((_, j) => j !== i)]
        })
      } else if (m.type === 'conversation') {
        setConvs((cs) => (cs.some((c) => c.id === m.conversation.id) ? cs : [m.conversation, ...cs]))
      } else if (m.type === 'conversation_update') {
        setConvs((cs) => cs.map((c) => (c.id === m.conversation.id ? { ...m.conversation, unread: c.unread } : c)))
      } else if (m.type === 'removed_from') {
        setConvs((cs) => cs.filter((c) => c.id !== m.conv_id))
      } else if (m.type === 'read') {
        setConvs((cs) => cs.map((c) => (c.id === m.conv_id && c.last && c.last.sender_id === user.id && m.message_id >= c.last.id && c.kind !== 'group'
          ? { ...c, last: { ...c.last, seen: true } } : c)))
      } else if (m.type === 'pin') {
        setConvs((cs) => cs.map((c) => (c.id === m.message.conv_id ? { ...c, pinned: m.count } : c)))
      } else if (m.type === 'presence') {
        setConvs((cs) => cs.map((c) => (c.kind === 'group'
          ? { ...c, members: c.members.map((x) => (x.id === m.id ? { ...x, online: m.online } : x)) }
          : c.other.id === m.id ? { ...c, online: m.online } : c)))
      }
    }
    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws'
      const s = new WebSocket(`${proto}://${location.host}/ws/_user?token=${encodeURIComponent(getToken())}`)
      ws.current = s
      s.onopen = () => { retry = 0; setConnected(true); refresh() }
      s.onmessage = (e) => { const m = JSON.parse(e.data); handle(m); listeners.current.forEach((f) => f(m)) }
      s.onclose = (e) => {
        if (stop || e.code === 4401) return
        setConnected(false)
        timer = setTimeout(connect, Math.min(10000, 500 * 2 ** retry++))
      }
    }
    connect()
    const ping = setInterval(() => ws.current?.readyState === 1 && ws.current.send('{"type":"ping"}'), 20000)
    return () => { stop = true; clearTimeout(timer); clearInterval(ping); ws.current?.close() }
  }, [user.id, refresh])

  const totalUnread = convs.reduce((n, c) => n + (c.unread || 0), 0)
  const unreadDm = convs.reduce((n, c) => n + (c.kind !== 'group' ? c.unread || 0 : 0), 0)
  const unreadGroups = totalUnread - unreadDm
  useEffect(() => { document.title = totalUnread ? `(${totalUnread}) Connect` : 'Connect' }, [totalUnread])

  const value = useMemo(() => ({
    convs, loaded, connected, totalUnread, unreadDm, unreadGroups, activeRef, refresh, setConvs,
    subscribe: (fn) => { listeners.current.add(fn); return () => listeners.current.delete(fn) },
    send: (m) => ws.current?.readyState === 1 && ws.current.send(JSON.stringify(m)),
    markRead: (convId, messageId) => {
      setConvs((cs) => cs.map((c) => (c.id === convId ? { ...c, unread: 0 } : c)))
      api(`/conversations/${convId}/read`, { method: 'POST', body: { message_id: messageId } }).catch(() => {})
    },
    openWith: async (userId) => {
      const c = await api('/conversations', { method: 'POST', body: { user_id: userId } })
      setConvs((cs) => (cs.some((x) => x.id === c.id) ? cs : [c, ...cs]))
      return c
    },
  }), [convs, loaded, connected, totalUnread, unreadDm, unreadGroups, refresh])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
