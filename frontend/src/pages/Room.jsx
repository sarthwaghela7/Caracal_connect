import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ConnectionQuality, Room as LkRoom, RoomEvent, Track } from 'livekit-client'
import {
  Check, Copy, Expand, Hand, Keyboard, LayoutGrid, LayoutPanelLeft, Maximize, MessageSquare, Mic, MicOff,
  MonitorUp, MoreVertical, PhoneOff, Pin, PinOff, Send, Settings as Cog, Sparkles, UserCheck, UserX, Users,
  Video, VideoOff, Wallpaper, WifiOff, X,
} from '../icons.jsx'
import { api, getToken } from '../api.js'
import { useAuth } from '../App.jsx'
import Tile, { Avatar } from '../components/Tile.jsx'
import { Emblem } from '../components/Logo.jsx'
import { useTheme } from '../theme.js'
import Quality from '../components/Quality.jsx'
import Settings from '../components/Settings.jsx'
import { useGrid, useSize } from '../meet/layout.js'
import { useSpeaking } from '../meet/useSpeaking.js'
import { useMedia } from '../meet/useMedia.js'
import { hasEffects } from '../meet/backgrounds.js'
import { useLevel } from '../meet/useLevel.js'
import { useRecorder } from '../meet/useRecorder.js'
import { closeSounds, playSound, unlockSounds } from '../meet/sounds.js'

const GAP = 8
const TERMINAL = ['error', 'denied', 'removed', 'replaced', 'left', 'ended']
const LAYOUTS = [
  { id: 'auto', label: 'Auto', hint: 'Grid, or focus on the presenter / pinned person', icon: Sparkles },
  { id: 'tiled', label: 'Tiled', hint: 'Everyone in an equal grid', icon: LayoutGrid },
  { id: 'spotlight', label: 'Spotlight', hint: 'Only the active speaker or pinned person', icon: Maximize },
  { id: 'sidebar', label: 'Sidebar', hint: 'Main speaker, everyone else on the side', icon: LayoutPanelLeft },
]
const isMac = /Mac|iPhone|iPad/.test(navigator.platform)
const MOD = isMac ? '⌘' : 'Ctrl'
const SHORTCUTS = [
  [`${MOD} + D`, 'Turn microphone on / off'],
  [`${MOD} + E`, 'Turn camera on / off'],
  [`${MOD} + Alt + H`, 'Raise / lower hand'],
  [`${MOD} + Alt + C`, 'Open / close chat'],
  [`${MOD} + Alt + P`, 'Open / close people'],
  ['Double-click a tile', 'Full screen that tile'],
]

/** Self-view window: drag it anywhere on the stage, or minimize it to a small bubble. */
function FloatSelf({ children, name, id }) {
  const box = useRef(null)
  const [pos, setPos] = useState(null) // null = default corner; else { x, y } inside the stage
  const [min, setMin] = useState(false)
  const drag = useRef(null)

  const onDown = (e) => {
    if (e.target.closest('button')) return
    const el = box.current; const par = el.offsetParent
    const r = el.getBoundingClientRect(); const pr = par.getBoundingClientRect()
    drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top, pr, w: r.width, h: r.height, moved: false }
    el.setPointerCapture(e.pointerId)
  }
  const onMove = (e) => {
    const d = drag.current; if (!d) return
    d.moved = true
    const x = Math.min(Math.max(0, e.clientX - d.pr.left - d.dx), d.pr.width - d.w)
    const y = Math.min(Math.max(0, e.clientY - d.pr.top - d.dy), d.pr.height - d.h)
    setPos({ x, y })
  }
  const onUp = () => { drag.current = null }
  // keep it inside the stage if the window is resized
  useEffect(() => {
    const fix = () => {
      const el = box.current; if (!el || !pos) return
      const par = el.offsetParent; if (!par) return
      setPos((p) => p && ({ x: Math.min(p.x, Math.max(0, par.clientWidth - el.offsetWidth)), y: Math.min(p.y, Math.max(0, par.clientHeight - el.offsetHeight)) }))
    }
    addEventListener('resize', fix); return () => removeEventListener('resize', fix)
  }, [pos])

  return (
    <div ref={box} className={`float-self ${min ? 'min' : ''}`} style={pos ? { left: pos.x, top: pos.y, right: 'auto', bottom: 'auto' } : undefined}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      {min ? (
        <button className="float-bubble" onClick={() => setMin(false)} title="Show my video">
          <Avatar id={id} name={name} size="lg" /><span className="msym">open_in_full</span>
        </button>
      ) : (
        <>
          {children}
          <button className="float-min" onClick={() => setMin(true)} title="Minimize my video"><span className="msym">remove</span></button>
        </>
      )}
    </div>
  )
}

function RemoteAudio({ stream, sinkId }) {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.srcObject = stream || null
    if (!stream) return
    // browsers may block autoplay with sound: retry on the next user interaction
    const tryPlay = () => el.play().then(() => window.removeEventListener('pointerdown', tryPlay)).catch(() => {})
    tryPlay()
    window.addEventListener('pointerdown', tryPlay)
    // tracks can arrive after the stream is attached
    stream.addEventListener?.('addtrack', tryPlay)
    return () => { window.removeEventListener('pointerdown', tryPlay); stream.removeEventListener?.('addtrack', tryPlay) }
  }, [stream])
  useEffect(() => { if (sinkId && ref.current?.setSinkId) ref.current.setSinkId(sinkId).catch(() => {}) }, [sinkId])
  return <audio ref={ref} autoPlay playsInline />
}

function Preview({ stream, mirror = true }) {
  const ref = useRef(null)
  useEffect(() => { if (ref.current) ref.current.srcObject = stream || null }, [stream])
  return <video ref={ref} autoPlay playsInline muted className={mirror ? 'mirror' : ''} />
}

/** Mic button with a live input-level ring (isolated so the meter doesn't re-render the room). */
function MicButton({ stream, on, onClick }) {
  const level = useLevel(stream, on)
  return (
    <button className={`cb ${on ? '' : 'off'}`} onClick={onClick} data-tip={`${on ? 'Turn off' : 'Turn on'} microphone (${MOD}+D)`}
      style={on && level > 0.08 ? { boxShadow: `0 0 0 ${2 + level * 6}px var(--accent-soft), 0 0 0 2px var(--accent)` } : undefined}>
      {on ? <Mic size={20} /> : <MicOff size={20} />}
    </button>
  )
}

function useTicker(ms) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t) }, [ms])
  return now
}
const fmtDuration = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000)); const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60)
  return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`
}
const linkify = (text) => text.split(/(https?:\/\/\S+)/g).map((part, i) =>
  /^https?:\/\//.test(part) ? <a key={i} href={part} target="_blank" rel="noreferrer">{part}</a> : part)

export default function Room() {
  const { code } = useParams()
  const { user } = useAuth()
  const nav = useNavigate()
  const now = useTicker(1000)

  // ---------- state ----------
  const [phase, setPhase] = useState('prejoin') // prejoin | connecting | waiting | in | + TERMINAL
  const [error, setError] = useState('')
  const [room, setRoom] = useState(null)
  const [hostId, setHostId] = useState(null)
  const [hostPresent, setHostPresent] = useState(false)
  const [waitingRoom, setWaitingRoom] = useState(true)
  const [lobby, setLobby] = useState([])
  const [peers, setPeers] = useState({}) // id -> {id,name,audio,video,screen,hand} (from the meeting socket)
  const [rtc, setRtc] = useState({}) // id -> {stream,conn,quality} (from the LiveKit SFU)
  const [reconnecting, setReconnecting] = useState(false)
  const [online, setOnline] = useState(navigator.onLine)
  const [joinedAt, setJoinedAt] = useState(null)

  const [screen, setScreen] = useState(false)
  const [hand, setHand] = useState(false)

  const [layout, setLayout] = useState(() => localStorage.getItem('layout') || 'auto')
  const [menu, setMenu] = useState(null) // more | layout | null
  const [modal, setModal] = useState(null) // settings | effects | shortcuts | null
  const [pinned, setPinned] = useState(null)
  const [panel, setPanel] = useState(null) // chat | people | null
  const [, appTheme] = useTheme() // the room is always dark; its side panel follows the app theme, like Meet
  const [messages, setMessages] = useState([])
  const [unread, setUnread] = useState(0)
  const [draft, setDraft] = useState('')
  const [copied, setCopied] = useState(false)
  const [toasts, setToasts] = useState([])
  const [readyCard, setReadyCard] = useState(true)
  const [lastSpeaker, setLastSpeaker] = useState(null)
  const [chatPops, setChatPops] = useState([])
  const [floatPref, setFloatPref] = useState(() => localStorage.getItem('floatSelf') !== '0')

  // ---------- refs ----------
  const ws = useRef(null)
  const lk = useRef(null) // LiveKit room (SFU): we publish once, it forwards to everyone
  const pubs = useRef({}) // kind -> published local track
  const lkChain = useRef(Promise.resolve())
  const screenTrack = useRef(null)
  const chain = useRef(Promise.resolve())
  const retry = useRef(0)
  const retryTimer = useRef(null)
  const phaseRef = useRef(phase); phaseRef.current = phase
  const peersRef = useRef(peers); peersRef.current = peers
  const panelRef = useRef(panel); panelRef.current = panel
  const actions = useRef({})
  const heard = useRef({ host: false, welcomed: false, waiting: [] }) // what sounds depend on; the socket handler can't see fresh state
  const [diag, setDiag] = useState([])
  const log = useCallback((line) => {
    const t = new Date().toLocaleTimeString([], { hour12: false })
    console.log('[rtc]', line)
    setDiag((d) => [...d.slice(-80), `${t} ${line}`])
  }, [])

  const media = useMedia((kind, track) => publish(kind, track))

  const isHost = hostId === user.id
  const send = (m) => ws.current?.readyState === 1 && ws.current.send(JSON.stringify(m))
  const patchPeer = (id, p) => setPeers((s) => ({ ...s, [id]: { ...s[id], id, ...p } }))
  const patchRtc = (id, p) => setRtc((s) => ({ ...s, [id]: { ...s[id], ...p } }))

  const toast = useCallback((text) => {
    const id = Math.random()
    setToasts((t) => [...t.slice(-3), { id, text }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500)
  }, [])

  // ---------- media via LiveKit (SFU) ----------
  /** Publish (or replace / remove) one of my tracks. Serialized so quick toggles can't race. */
  function publish(kind, track) {
    lkChain.current = lkChain.current.then(async () => {
      const lp = lk.current?.localParticipant
      if (!lp) return
      const old = pubs.current[kind]
      if (old) { pubs.current[kind] = null; try { await lp.unpublishTrack(old, false) } catch {} }
      if (!track) return
      const opts = kind === 'screen'
        ? { source: Track.Source.ScreenShare, videoEncoding: { maxBitrate: 2_500_000, maxFramerate: 15 } }
        : { source: kind === 'audio' ? Track.Source.Microphone : Track.Source.Camera }
      try { pubs.current[kind] = (await lp.publishTrack(track, opts)).track } catch (e) { log(`publish ${kind} failed: ${e.message}`) }
    }).catch(() => {})
    return lkChain.current
  }

  const QUALITY = { [ConnectionQuality.Excellent]: 'good', [ConnectionQuality.Good]: 'good', [ConnectionQuality.Poor]: 'fair', [ConnectionQuality.Lost]: 'poor' }

  /** Two streams per person: mic + camera, and their screen while they present. Unchanged ones are kept, so nothing blinks. */
  const syncRemote = (part) => {
    let aud; let cam; let scr
    part.trackPublications.forEach((pub) => {
      const t = pub.isSubscribed && pub.track?.mediaStreamTrack
      if (!t) return
      if (pub.source === Track.Source.Microphone) aud = t
      else if (pub.source === Track.Source.ScreenShare) scr = t
      else if (pub.kind === 'video') cam = t
    })
    const keep = (old, tracks) => (old && old.getTracks().length === tracks.length && tracks.every((t) => old.getTracks().includes(t)) ? old : new MediaStream(tracks))
    setRtc((s) => {
      const was = s[part.identity]
      return { ...s, [part.identity]: { ...was, conn: 'connected', stream: keep(was?.stream, [aud, cam].filter(Boolean)), screenStream: scr ? keep(was?.screenStream, [scr]) : null } }
    })
  }

  const connectMedia = async () => {
    if (lk.current && lk.current.state !== 'disconnected') return
    let cfg
    try { cfg = await api(`/rooms/${code}/livekit-token`, { method: 'POST' }) } catch (e) { log(`media token failed: ${e.message}`); toast(e.message); return }
    const room = new LkRoom({ dynacast: true })
    lk.current = room
    room
      .on(RoomEvent.ParticipantConnected, syncRemote)
      .on(RoomEvent.TrackSubscribed, (_t, _p, part) => syncRemote(part))
      .on(RoomEvent.TrackUnsubscribed, (_t, _p, part) => syncRemote(part))
      .on(RoomEvent.ParticipantDisconnected, (part) => setRtc((s) => { const n = { ...s }; delete n[part.identity]; return n }))
      .on(RoomEvent.ConnectionQualityChanged, (q, part) => part && !part.isLocal && patchRtc(part.identity, { quality: QUALITY[q] || 'good' }))
      .on(RoomEvent.Reconnecting, () => { log('media: reconnecting'); setRtc((s) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, { ...v, conn: 'reconnecting' }]))) })
      .on(RoomEvent.Reconnected, () => { log('media: reconnected'); room.remoteParticipants.forEach(syncRemote) })
      .on(RoomEvent.Disconnected, () => {
        if (lk.current !== room || phaseRef.current !== 'in') return
        log('media: disconnected, retrying')
        setTimeout(() => { if (lk.current === room && phaseRef.current === 'in') connectMedia() }, 2000)
      })
    try {
      await room.connect(cfg.url, cfg.token)
      log(`media: connected, ${room.remoteParticipants.size} other(s) here`)
      const s = media.streamRef.current
      pubs.current = {}
      lkChain.current = Promise.resolve()
      for (const t of s.getTracks()) await publish(t.kind === 'audio' ? 'audio' : 'video', t)
      if (screenTrack.current) await publish('screen', screenTrack.current)
      room.remoteParticipants.forEach(syncRemote)
    } catch (e) { log(`media connect failed: ${e.message}`); toast('Couldn’t connect audio/video'); room.disconnect(); if (lk.current === room) lk.current = null }
  }

  // ---------- signaling socket (auto-reconnecting) ----------
  const handle = async (m) => {
    switch (m.type) {
      case 'pong': break
      case 'waiting': setPhase('waiting'); setHostPresent(m.host_present); break
      case 'denied': setPhase('denied'); break
      case 'removed': setPhase('removed'); break
      case 'replaced': setPhase('replaced'); break
      case 'ended': phaseRef.current = 'ended'; setPhase('ended'); break
      case 'welcome': {
        // first join or reconnect: refresh who is here, and (re)connect media if it isn't up
        setPeers(Object.fromEntries(m.peers.map((p) => [p.id, p])))
        setPhase('in'); setReconnecting(false); retry.current = 0
        setHostId(m.host_id); setWaitingRoom(m.waiting_room)
        heard.current.host = m.host_id === user.id
        if (!heard.current.welcomed) { heard.current.welcomed = true; actions.current.sound('welcome') } // not on reconnects
        setJoinedAt((t) => t || Date.now())
        const s = media.streamRef.current
        send({ type: 'state', audio: !!s.getAudioTracks()[0]?.enabled, video: !!s.getVideoTracks()[0]?.enabled, screen: !!screenTrack.current, hand: actions.current.hand, recording: actions.current.recording })
        const taping = m.peers.filter((p) => p.recording)
        if (taping.length) toast(`This meeting is being recorded by ${taping.map((p) => p.name).join(', ')}`)
        phaseRef.current = 'in'
        connectMedia()
        break
      }
      case 'lobby': { // only the host gets this
        const waiting = m.list.map((p) => p.id)
        if (waiting.some((id) => !heard.current.waiting.includes(id))) actions.current.sound('knock')
        heard.current.waiting = waiting
        setLobby(m.list)
        break
      }
      case 'settings': setWaitingRoom(m.waiting_room); break
      case 'force-mute': actions.current.forceMute(); break
      case 'peer-joined':
        if (!peersRef.current[m.peer.id]) {
          toast(`${m.peer.name} joined`)
          if (heard.current.host) actions.current.sound('enter')
        }
        patchPeer(m.peer.id, m.peer)
        break
      case 'peer-state':
        if (m.peer.hand && !peersRef.current[m.peer.id]?.hand) toast(`${m.peer.name} raised a hand`)
        if (!!m.peer.recording !== !!peersRef.current[m.peer.id]?.recording) toast(`${m.peer.name} ${m.peer.recording ? 'started' : 'stopped'} recording this meeting`)
        patchPeer(m.peer.id, m.peer)
        break
      case 'peer-left': {
        const name = peersRef.current[m.id]?.name
        if (name) toast(`${name} left`)
        setPeers((s) => { const n = { ...s }; delete n[m.id]; return n })
        break
      }
      case 'chat':
        setMessages((s) => [...s, m])
        if (panelRef.current !== 'chat') setUnread((n) => n + 1)
        if (m.from !== user.id && panelRef.current !== 'chat') {
          const id = Math.random()
          setChatPops((l) => [...l.slice(-2), { id, name: m.name, text: m.text }])
          setTimeout(() => setChatPops((l) => l.filter((x) => x.id !== id)), 12000)
          if (document.hidden) { document.title = `💬 ${m.name}: ${m.text.slice(0, 40)}`; if (window.Notification?.permission === 'granted') new Notification(m.name, { body: m.text }) }
        }
        break
    }
  }

  const connect = useCallback(() => {
    clearTimeout(retryTimer.current)
    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    const sock = new WebSocket(`${proto}://${location.host}/ws/${code}?token=${encodeURIComponent(getToken())}`)
    ws.current = sock
    sock.onmessage = (ev) => {
      if (ws.current !== sock) return // stale socket from before a reconnect
      const m = JSON.parse(ev.data)
      chain.current = chain.current.then(() => handle(m)).catch(console.error)
    }
    sock.onclose = (e) => {
      if (ws.current !== sock || TERMINAL.includes(phaseRef.current)) return
      if (e.code === 4404) { setError('This meeting doesn’t exist or has ended.'); return setPhase('error') }
      if (e.code === 4401) { setError('Your session expired. Log in again.'); return setPhase('error') }
      if (e.code === 4409 || e.code === 4403) return
      setReconnecting(true)
      const delay = Math.min(10000, 500 * 2 ** retry.current++)
      retryTimer.current = setTimeout(connect, delay)
    }
  }, [code])

  // load room + ICE config + media for the pre-join screen
  useEffect(() => {
    api(`/rooms/${code}`).then(setRoom).catch((e) => { setError(e.message); setPhase('error') })
    media.start()
    const up = () => { setOnline(true); if (ws.current?.readyState !== 1 && !TERMINAL.includes(phaseRef.current) && phaseRef.current !== 'prejoin') connect() }
    const down = () => setOnline(false)
    addEventListener('online', up); addEventListener('offline', down)
    return () => {
      removeEventListener('online', up); removeEventListener('offline', down)
      phaseRef.current = 'left'
      clearTimeout(retryTimer.current)
      ws.current?.close()
      lk.current?.disconnect(); lk.current = null
      screenTrack.current?.stop()
      closeSounds()
    }
  }, [code, connect])

  // heartbeat keeps proxies / NATs from dropping an idle socket
  useEffect(() => {
    if (phase !== 'in' && phase !== 'waiting') return
    const t = setInterval(() => send({ type: 'ping' }), 20000)
    return () => clearInterval(t)
  }, [phase])

  // refresh participant count and recording notice until we're in
  useEffect(() => {
    if (phase !== 'prejoin' && phase !== 'waiting') return
    const t = setInterval(() => api(`/rooms/${code}`).then(setRoom).catch(() => {}), 5000)
    return () => clearInterval(t)
  }, [phase, code])

  const join = () => { unlockSounds(); setPhase('connecting'); connect() }
  const leave = () => {
    rec.stop()
    phaseRef.current = 'left'
    send({ type: 'bye' })
    ws.current?.close()
    lk.current?.disconnect()
    nav('/')
  }
  const endForAll = () => {
    if (!confirm('End this meeting for everyone?')) return
    send({ type: 'end-all' })
    leave()
  }

  // ---------- my controls ----------
  const setMic = (on) => {
    if (!media.toggle('audio', on)) return toast('No microphone available')
    send({ type: 'state', audio: on })
  }
  const setCam = async (on) => {
    if (!(await media.toggle('video', on))) return toast('Couldn’t turn on the camera')
  }
  const flipCam = () => media.flip()
  // the camera can also go off on its own (device lost, effect failed), so follow its real state
  useEffect(() => { if (phase === 'in') send({ type: 'state', video: media.video }) }, [phase, media.video])
  useEffect(() => { if (phase === 'in' && media.error) toast(media.error) }, [media.error])
  actions.current.forceMute = () => { if (media.streamRef.current.getAudioTracks()[0]?.enabled) { setMic(false); toast('The host muted you') } }
  actions.current.hand = hand
  actions.current.sound = (name) => playSound(name, media.selected.audiooutput)
  const toggleHand = () => { setHand(!hand); send({ type: 'state', hand: !hand }) }

  const stopScreen = () => {
    screenTrack.current?.stop()
    screenTrack.current = null
    publish('screen', null)
    setScreen(false); send({ type: 'state', screen: false })
  }
  const toggleScreen = async () => {
    if (screen) return stopScreen()
    try {
      const track = (await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } } })).getVideoTracks()[0]
      track.contentHint = 'detail' // favour sharp text over smooth motion
      screenTrack.current = track
      track.onended = stopScreen
      publish('screen', track)
      setScreen(true); send({ type: 'state', screen: true })
    } catch {}
  }

  const copyLink = async () => {
    await navigator.clipboard.writeText(`${location.origin}/room/${code}`)
    setCopied(true); setTimeout(() => setCopied(false), 1500)
  }
  useEffect(() => { const f = () => { if (!document.hidden) document.title = room?.title ? `${room.title} · Caracal Connect` : 'Caracal Connect' }; document.addEventListener('visibilitychange', f); return () => document.removeEventListener('visibilitychange', f) }, [room])
  const openPanel = (p) => { setPanel((cur) => (cur === p ? null : p)); if (p === 'chat') { setUnread(0); setChatPops([]) } }
  const sendChat = (e) => { e.preventDefault(); if (draft.trim()) { send({ type: 'chat', text: draft }); setDraft('') } }
  const togglePin = (id) => setPinned(pinned === id ? null : id)
  const pickLayout = (l) => { setLayout(l); localStorage.setItem('layout', l); setMenu(null) }
  const toggleFullscreen = () => { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.(); setMenu(null) }

  // keyboard shortcuts
  useEffect(() => {
    if (phase !== 'in') return
    const onKey = (e) => {
      if (!(e.metaKey || e.ctrlKey)) return
      const k = e.key.toLowerCase()
      const fn = !e.altKey && k === 'd' ? () => setMic(!media.audio)
        : !e.altKey && k === 'e' ? () => setCam(!media.video)
        : e.altKey && e.code === 'KeyH' ? toggleHand
        : e.altKey && e.code === 'KeyC' ? () => openPanel('chat')
        : e.altKey && e.code === 'KeyP' ? () => openPanel('people')
        : null
      if (fn) { e.preventDefault(); fn() }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })

  // ---------- participants & layout ----------
  const screenStream = useMemo(() => (screen && screenTrack.current ? new MediaStream([screenTrack.current]) : null), [screen])
  const me = { rear: media.facing === 'environment', id: user.id, name: user.name, audio: media.audio, video: media.video, screen, hand, stream: media.stream, screenStream }
  const others = Object.values(peers).map((p) => ({ conn: 'connecting', ...rtc[p.id], ...p }))
  const everyone = [me, ...others]
  // a shared screen is a tile of its own, next to the camera of the person sharing it
  const shares = [...others, me].filter((p) => p.screen).map((p) => ({ id: `${p.id}:screen`, owner: p.id, share: true, name: p.name, audio: true, conn: p.conn, quality: p.quality, stream: p.screenStream }))
  const tiles = [...shares, ...[...everyone].sort((a, b) => !!b.screen - !!a.screen)]

  const tilesRef = useRef([]); tilesRef.current = tiles.map((p) => ({ key: p.id, name: p.share ? `${p.name}’s screen` : p.name, stream: p.stream, share: p.share, hasVideo: !!p.video || !!p.share }))
  const rec = useRecorder(() => tilesRef.current)
  actions.current.recording = rec.recording
  const wasRecording = useRef(false)
  useEffect(() => { // however it ends (button, browser stopping it), take the notice down
    if (wasRecording.current && !rec.recording) send({ type: 'state', recording: false })
    wasRecording.current = rec.recording
  }, [rec.recording])
  const recorders = others.filter((p) => p.recording)
  const toggleRec = async () => {
    setMenu(null)
    if (rec.recording) return rec.stop()
    if (!rec.supported) return toast('Recording isn’t supported in this browser')
    // tell everyone first: nothing is recorded unless the notice went out
    if (ws.current?.readyState !== 1) return toast('You’re reconnecting. Try recording again in a moment.')
    send({ type: 'state', recording: true })
    const ok = await rec.start().catch(() => false)
    if (!ok) { send({ type: 'state', recording: false }); return toast('Recording couldn’t start') }
    toast('Recording started. Everyone in the meeting has been told. It saves to this device when you stop.')
  }

  const speaking = useSpeaking(useMemo(
    () => [{ id: user.id, stream: media.stream }, ...others.map((p) => ({ id: p.id, stream: p.stream }))],
    [media.stream, others.map((p) => p.stream?.id + p.stream?.getAudioTracks().length).join()],
  ))
  useEffect(() => {
    const remote = [...speaking].find((id) => id !== user.id)
    if (remote) setLastSpeaker(remote)
  }, [speaking])

  const pin = tiles.find((p) => p.id === pinned) ? pinned : null
  // with someone else in the call, my own video floats (draggable / minimizable) instead of taking a grid slot
  const selfFloat = floatPref && others.length > 0 && !screen && pin !== user.id
  const layoutPeople = selfFloat ? tiles.filter((p) => p.id !== user.id) : tiles
  const mainId = pin || shares[0]?.id || (peers[lastSpeaker] ? lastSpeaker : others[0]?.id) || user.id

  let mode = layout
  if (layout === 'auto') mode = pin || shares.length ? 'sidebar' : others.length === 1 ? 'pip' : 'tiled'
  if ((mode === 'tiled' || mode === 'pip') && pin) mode = 'sidebar'
  if (tiles.length === 1) mode = 'tiled'
  if (selfFloat && mode === 'pip' && others.length > 1) mode = 'tiled'

  const [stageRef, stageSize] = useSize()
  const grid = useGrid(stageSize, layoutPeople.length, GAP)
  const ordered = [...layoutPeople].sort((a, b) => (!!b.share - !!a.share) || (!!b.screen - !!a.screen) || (!!b.hand - !!a.hand) || (speaking.has(b.id) - speaking.has(a.id)))
  const overflow = layoutPeople.length - grid.visible
  const gridTiles = overflow > 0 ? ordered.slice(0, grid.visible - 1) : layoutPeople

  const removePeer = (p) => { if (confirm(`Remove ${p.name} from the meeting?`)) send({ type: 'remove', id: p.id }) }
  const tileProps = (p, extra = {}) => ({
    key: p.id, p, local: (p.owner || p.id) === user.id, speaking: speaking.has(p.id), pinned: pin === p.id, isHost,
    quality: p.quality, conn: p.conn,
    onFlip: p.id === user.id && media.canFlip && media.video ? flipCam : null,
    onPin: () => togglePin(p.id), onMute: () => send({ type: 'mute', id: p.id }), onRemove: () => removePeer(p),
    ...extra,
  })

  const qualities = others.map((p) => p.quality).filter(Boolean)
  const myQuality = !online || reconnecting ? 'poor' : qualities.includes('poor') ? 'poor' : qualities.includes('fair') ? 'fair' : 'good'
  const raisedHands = everyone.filter((p) => p.hand)

  // ---------- terminal screens ----------
  if (TERMINAL.includes(phase)) {
    const msg = {
      error: ['Can’t join this meeting', error],
      denied: ['You can’t join this meeting', 'Someone in the meeting denied your request to join.'],
      removed: ['You’ve been removed from the meeting', 'The host removed you from this meeting.'],
      replaced: ['You joined from another tab', 'This meeting is open in another tab or window.'],
      left: ['You left the meeting', ''],
      ended: ['The meeting has ended', 'The host ended this meeting for everyone.'],
    }[phase]
    return (
      <div className="center"><div className="card auth">
        <Emblem size={36} />
        <h2>{msg[0]}</h2>{msg[1] && <p className="muted">{msg[1]}</p>}
        <div className="row">
          <button className="btn primary" onClick={() => nav('/')}>Return home</button>
          {phase !== 'error' && <button className="btn" onClick={() => location.reload()}>Rejoin</button>}
        </div>
      </div></div>
    )
  }

  // ---------- pre-join / waiting ----------
  if (phase === 'prejoin' || phase === 'connecting' || phase === 'waiting') {
    const n = room?.participants ?? 0
    const hostView = room && room.host_id === user.id
    return (
      <div className="prejoin-page">
        <header className="topbar"><Emblem size={32} /></header>
        <div className="prejoin">
          <div className="prejoin-video">
            {media.stream && media.video ? <Preview stream={media.stream} mirror={media.facing === 'user'} /> : (
              <div className="prejoin-off"><Avatar id={user.id} name={user.name} size="lg" /><span>{media.stream ? 'Camera is off' : 'Starting camera…'}</span></div>
            )}
            {media.canFlip && media.video && <button className="tile-flip" onClick={media.flip} title="Switch camera"><span className="msym">flip_camera_android</span></button>}
            <div className="prejoin-name">{user.name}</div>
            <div className="prejoin-ctl">
              <MicButton stream={media.stream} on={media.audio} onClick={() => media.toggle('audio', !media.audio)} />
              <button className={`cb ${media.video ? '' : 'off'}`} onClick={() => setCam(!media.video)} data-tip={media.video ? 'Turn off camera' : 'Turn on camera'}>
                {media.video ? <Video size={20} /> : <VideoOff size={20} />}
              </button>
              <button className={`cb ${hasEffects(media.effects) ? 'on' : ''}`} onClick={() => setModal('effects')} data-tip="Backgrounds & effects"><Wallpaper size={20} /></button>
              <button className="cb" onClick={() => setModal('settings')} data-tip="Audio & video settings"><Cog size={20} /></button>
            </div>
          </div>

          <div className="prejoin-info">
            {phase === 'prejoin' && (
              <>
                <h1>Ready to join?</h1>
                <p className="muted">{room?.title}</p>
                <p className="muted small">{!room ? ' ' : n === 0 ? 'No one else is here yet' : n === 1 ? '1 person is in this call' : `${n} people are in this call`}</p>
                {room?.recording && <p className="pill rec told" role="status"><i className="rec-dot" /> This meeting is being recorded</p>}
                {media.error && <p className="error small">{media.error}</p>}
                <button className="btn primary big" onClick={join} disabled={!room || !media.stream}>{hostView ? 'Join now' : 'Ask to join'}</button>
                <button className="btn ghost" onClick={leave}>Back to home</button>
              </>
            )}
            {phase === 'connecting' && <><div className="spinner" /><p>Joining…</p></>}
            {phase === 'waiting' && (
              <>
                <div className="spinner" />
                <h2>{hostPresent ? 'Asking to be let in…' : 'Waiting for the host'}</h2>
                <p className="muted small">{hostPresent ? 'You’ll join the call when someone lets you in.' : 'You’ll be asked to be let in once the host joins.'}</p>
                {room?.recording && <p className="pill rec told" role="status"><i className="rec-dot" /> This meeting is being recorded</p>}
                <button className="btn" onClick={leave}>Cancel</button>
              </>
            )}
          </div>
        </div>
        {(modal === 'settings' || modal === 'effects') && <Settings key={modal} media={media} initialTab={modal === 'effects' ? 'effects' : 'audio'} onClose={() => setModal(null)} />}
      </div>
    )
  }

  // ---------- meeting ----------
  const mainP = tiles.find((p) => p.id === mainId) || me
  const strip = layoutPeople.filter((p) => p.id !== mainP.id)

  return (
    <div className="room" data-theme="dark">
      {others.map((p) => <RemoteAudio key={p.id} stream={p.stream} sinkId={media.selected.audiooutput} />)}

      <header className="room-head">
        <div className="row ellipsis">
          <Emblem size={26} />
          <b className="ellipsis">{room?.title || code}</b>
          {joinedAt && <span className="pill">{fmtDuration(now - joinedAt)}</span>}
        </div>
        <div className="row">
          {rec.recording && <button className="pill rec" onClick={rec.stop} title="Stop recording"><i className="rec-dot" /> REC {fmtDuration(rec.secs * 1000)}</button>}
          {recorders.length > 0 && <span className="pill rec told" role="status" title={`Being recorded by ${recorders.map((p) => p.name).join(', ')}`}><i className="rec-dot" /><span className="only-sm">Recording</span><span className="ellipsis hide-sm">{recorders.length === 1 ? `${recorders[0].name} is recording` : `${recorders.length} people are recording`}</span></span>}
          {(reconnecting || !online) && <span className="pill warn"><WifiOff size={14} /> {online ? 'Reconnecting…' : 'You’re offline'}</span>}
          {!reconnecting && online && others.length > 0 && <span className="pill"><Quality q={myQuality} /> <span className="hide-sm">{myQuality === 'good' ? 'Connection good' : myQuality === 'fair' ? 'Connection unstable' : 'Connection poor'}</span></span>}
        </div>
      </header>

      <div className="room-body">
        <div className={`stage mode-${mode}`}>
          {mode === 'tiled' && (
            <div className="tiled-area" ref={stageRef}>
              <div className="tiled" style={{ width: grid.cols * grid.w + GAP * (grid.cols - 1), gap: GAP }}>
                {gridTiles.map((p) => <Tile {...tileProps(p, { style: { width: grid.w, height: grid.h } })} />)}
                {overflow > 0 && (
                  <button className="tile more" style={{ width: grid.w, height: grid.h }} onClick={() => setPanel('people')}>
                    <div className="more-avatars">{ordered.slice(grid.visible - 1, grid.visible + 2).map((p) => <Avatar key={p.id} id={p.id} name={p.name} />)}</div>
                    <span>{overflow + 1} others</span>
                  </button>
                )}
                {everyone.length === 1 && readyCard && (
                  <div className="card ready-card" role="dialog" aria-label="Your meeting’s ready">
                    <div className="row between"><h3>Your meeting’s ready</h3>
                      <button className="icon-btn" aria-label="Close" onClick={() => setReadyCard(false)}><X size={18} /></button></div>
                    <p className="muted small">Share this link with people you want in the meeting.</p>
                    <div className="linkbox"><span className="ellipsis">{location.host}/room/{code}</span>
                      <button className="btn small primary" onClick={copyLink}>{copied ? <><Check size={16} /> Copied</> : <><Copy size={16} /> Copy</>}</button></div>
                    {isHost && waitingRoom && <p className="muted small">People using this link will need your permission to join.</p>}
                  </div>
                )}
              </div>
            </div>
          )}
          {mode === 'pip' && <Tile {...tileProps(others[0], { className: 'fill' })} />}
          {mode === 'spotlight' && <Tile {...tileProps(mainP, { className: 'fill' })} />}
          {mode === 'sidebar' && (
            <>
              <div className="main-area"><Tile {...tileProps(mainP, { className: 'fill' })} /></div>
              <div className="filmstrip">{strip.map((p) => <Tile {...tileProps(p, { className: 'strip' })} />)}</div>
            </>
          )}

          {selfFloat && <FloatSelf id={user.id} name={user.name}><Tile {...tileProps(me, { className: 'fill pip-self' })} /></FloatSelf>}

        </div>

        {panel && (
          <aside className="panel" data-theme={appTheme}>
            <div className="panel-head">
              <b>{panel === 'chat' ? 'In-call messages' : 'People'}</b>
              <button className="icon-btn" onClick={() => setPanel(null)}><X size={18} /></button>
            </div>

            {panel === 'people' ? (
              <div className="panel-scroll">
                <button className="btn full" onClick={copyLink}>{copied ? <><Check size={16} /> Copied</> : <><Copy size={16} /> Copy meeting link</>}</button>

                {isHost && (
                  <div className="host-box">
                    <div className="section-title">Host controls</div>
                    <label className="switch-row">
                      <span>Waiting room<div className="muted small">People must be admitted before joining</div></span>
                      <input type="checkbox" className="switch" checked={waitingRoom} onChange={(e) => send({ type: 'waiting-room', on: e.target.checked })} />
                    </label>
                    <button className="btn full small" onClick={() => { send({ type: 'mute-all' }); toast('Muted everyone') }}><MicOff size={14} /> Mute everyone</button>
                  </div>
                )}

                {isHost && lobby.length > 0 && (
                  <>
                    <div className="section-title row between">
                      <span>Waiting to join ({lobby.length})</span>
                      <button className="link small" onClick={() => send({ type: 'admit-all' })}>Admit all</button>
                    </div>
                    <ul className="people">
                      {lobby.map((p) => (
                        <li key={p.id}>
                          <Avatar id={p.id} name={p.name} />
                          <div className="grow ellipsis">{p.name}{p.guest_email && <div className="muted small ellipsis" title={p.guest_email}>Guest · {p.guest_email}</div>}</div>
                          <button className="icon-btn" title="Deny" onClick={() => send({ type: 'deny', id: p.id })}><X size={16} /></button>
                          <button className="icon-btn ok" title="Admit" onClick={() => send({ type: 'admit', id: p.id })}><UserCheck size={16} /></button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}

                {raisedHands.length > 0 && (
                  <>
                    <div className="section-title">Raised hands ({raisedHands.length})</div>
                    <ul className="people">
                      {raisedHands.map((p) => (
                        <li key={p.id}><Avatar id={p.id} name={p.name} /><div className="grow ellipsis">{p.name}{p.id === user.id && ' (You)'}</div><Hand size={16} className="hand-color" /></li>
                      ))}
                    </ul>
                  </>
                )}

                <div className="section-title">In the meeting ({everyone.length})</div>
                <ul className="people">
                  {everyone.map((p) => (
                    <li key={p.id} className={speaking.has(p.id) && p.audio ? 'is-speaking' : ''}>
                      <Avatar id={p.id} name={p.name} />
                      <div className="grow ellipsis">
                        <div className="ellipsis">{p.name}{p.id === user.id && ' (You)'}</div>
                        <div className="muted small row" style={{ gap: 6 }}>
                          {p.id === hostId && <span>Meeting host</span>}
                          {p.screen && <span>Presenting</span>}
                          {p.id !== user.id && p.conn !== 'connected' && <span>{p.conn === 'reconnecting' ? 'Reconnecting…' : 'Connecting…'}</span>}
                          {p.id !== user.id && p.conn === 'connected' && <Quality q={p.quality} />}
                        </div>
                      </div>
                      {p.hand && <Hand size={16} className="hand-color" />}
                      <button className="icon-btn" title={pin === p.id ? 'Unpin' : 'Pin to screen'} onClick={() => togglePin(p.id)}>
                        {pin === p.id ? <PinOff size={16} /> : <Pin size={16} />}
                      </button>
                      {isHost && p.id !== user.id ? (
                        <>
                          <button className="icon-btn" title="Mute" disabled={!p.audio} onClick={() => send({ type: 'mute', id: p.id })}>
                            {p.audio ? <Mic size={16} /> : <MicOff size={16} className="danger" />}
                          </button>
                          <button className="icon-btn" title="Remove" onClick={() => removePeer(p)}><UserX size={16} /></button>
                        </>
                      ) : (
                        <span className="icon-btn static">{p.audio ? <Mic size={16} /> : <MicOff size={16} className="danger" />}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <>
                <div className="messages">
                  {messages.length === 0 && <p className="muted small">Messages can only be seen by people in the call and are deleted when the call ends.</p>}
                  {messages.map((m, i) => (
                    <div key={i} className={`msg ${m.from === user.id ? 'mine' : ''}`}>
                      <div className="small muted">{m.from === user.id ? 'You' : m.name} · {new Date(m.ts * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
                      <div>{linkify(m.text)}</div>
                    </div>
                  ))}
                </div>
                <form className="chat-input" onSubmit={sendChat}>
                  <input autoFocus placeholder="Send a message" value={draft} onChange={(e) => setDraft(e.target.value)} />
                  <button className="icon-btn ok" disabled={!draft.trim()}><Send size={18} /></button>
                </form>
              </>
            )}
          </aside>
        )}

        <div className="toasts">
          {isHost && lobby.length > 0 && panel !== 'people' && (
            <div className="toast knock">
              <div className="row">
                <Avatar id={lobby[0].id} name={lobby[0].name} />
                <div className="grow">
                  <b>{lobby.length === 1 ? lobby[0].name : `${lobby.length} people`}</b>
                  {lobby.length === 1 && lobby[0].guest_email && <div className="muted small">Guest · {lobby[0].guest_email}</div>}
                  <div className="muted small">{lobby.length === 1 ? 'wants to join this meeting' : 'want to join this meeting'}</div>
                </div>
              </div>
              <div className="row end">
                {lobby.length === 1 ? (
                  <><button className="btn small ghost" onClick={() => send({ type: 'deny', id: lobby[0].id })}>Deny</button>
                    <button className="btn small primary" onClick={() => send({ type: 'admit', id: lobby[0].id })}>Admit</button></>
                ) : (
                  <><button className="btn small ghost" onClick={() => setPanel('people')}>View all</button>
                    <button className="btn small primary" onClick={() => send({ type: 'admit-all' })}>Admit all</button></>
                )}
              </div>
            </div>
          )}
          {toasts.map((t) => <div key={t.id} className="toast">{t.text}</div>)}
        </div>
      </div>

      {panel !== 'chat' && chatPops.length > 0 && (
        <div className="chat-pops">
              {chatPops.map((c) => (
                <button key={c.id} className="chat-pop" onClick={() => openPanel('chat')}>
                  <b>{c.name}</b><span>{c.text}</span>
                </button>
              ))}
            </div>
          )}

      <footer className="bar">
        <div className="bar-info ellipsis">{new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}<span className="sep">|</span>{code}</div>

        <div className="bar-center">
          <MicButton stream={media.stream} on={media.audio} onClick={() => setMic(!media.audio)} />
          <button className={`cb ${media.video ? '' : 'off'}`} onClick={() => setCam(!media.video)} data-tip={`${media.video ? 'Turn off' : 'Turn on'} camera (${MOD}+E)`}>
            {media.video ? <Video size={20} /> : <VideoOff size={20} />}
          </button>
          {navigator.mediaDevices?.getDisplayMedia && (
            <button className={`cb hide-sm ${screen ? 'on' : ''}`} onClick={toggleScreen} data-tip={screen ? 'Stop presenting' : 'Present your screen'}><MonitorUp size={20} /></button>
          )}
          <button className={`cb ${hand ? 'on' : ''}`} onClick={toggleHand} data-tip={hand ? 'Lower hand' : 'Raise hand'}><Hand size={20} /></button>
          <div className="pop-wrap">
            <button className={`cb ${menu === 'more' || menu === 'layout' ? 'on' : ''}`} onClick={() => setMenu(menu === 'more' || menu === 'layout' ? null : 'more')} data-tip="More options"><MoreVertical size={20} /></button>
            {(menu === 'more' || menu === 'layout') && (
              <>
                <div className="pop-bg" onClick={() => setMenu(null)} />
                <div className="pop">
                  {menu === 'more' ? (
                    <>
                      <button className="pop-item" onClick={() => setMenu('layout')}><LayoutGrid size={18} /><div>Change layout<div className="muted small">{LAYOUTS.find((l) => l.id === layout)?.label}</div></div></button>
                      <button className="pop-item" onClick={() => { const v = !floatPref; setFloatPref(v); localStorage.setItem('floatSelf', v ? '1' : '0'); setMenu(null) }}><span className="msym">picture_in_picture_alt</span><div>{floatPref ? 'Show my video in the grid' : 'Float my video'}<div className="muted small">{floatPref ? 'Instead of a movable window' : 'Movable, minimizable window'}</div></div></button>
                      <button className="pop-item" onClick={() => { setModal('effects'); setMenu(null) }}><Wallpaper size={18} /><div>Backgrounds and effects<div className="muted small">Blur, virtual background, centre my face</div></div></button>
                      <button className="pop-item" onClick={toggleRec}><span className="msym" style={{ color: 'var(--danger)' }}>{rec.recording ? 'stop_circle' : 'fiber_manual_record'}</span><div>{rec.recording ? 'Stop recording' : 'Record meeting'}<div className="muted small">{rec.recording ? 'Saves the video to this device' : 'Everyone is told. Saved to this device'}</div></div></button>
                      <button className="pop-item" onClick={toggleFullscreen}><Expand size={18} /><div>{document.fullscreenElement ? 'Exit full screen' : 'Full screen'}</div></button>
                      <button className="pop-item" onClick={() => { copyLink(); setMenu(null); toast('Meeting link copied') }}><Copy size={18} /><div>Copy meeting link</div></button>
                      {pin && <button className="pop-item" onClick={() => { setPinned(null); setMenu(null) }}><PinOff size={18} /><div>Unpin {tiles.filter((p) => p.id === pin).map((p) => (p.share ? `${p.name}’s screen` : p.name))}</div></button>}
                      <button className="pop-item" onClick={() => { setModal('diag'); setMenu(null) }}><Sparkles size={18} /><div>Connection details<div className="muted small">Troubleshoot audio / video</div></div></button>
                      <button className="pop-item" onClick={() => { setModal('shortcuts'); setMenu(null) }}><Keyboard size={18} /><div>Keyboard shortcuts</div></button>
                      <button className="pop-item" onClick={() => { setModal('settings'); setMenu(null) }}><Cog size={18} /><div>Settings<div className="muted small">Microphone, speaker, camera</div></div></button>
                    </>
                  ) : (
                    <>
                      <div className="section-title">Layout</div>
                      {LAYOUTS.map((l) => (
                        <button key={l.id} className={`pop-item ${layout === l.id ? 'sel' : ''}`} onClick={() => pickLayout(l.id)}>
                          <l.icon size={18} /><div><div>{l.label}</div><div className="muted small">{l.hint}</div></div>
                          {layout === l.id && <Check size={16} className="push" />}
                        </button>
                      ))}
                    </>
                  )}
                </div>
              </>
            )}
          </div>
          <div className="pop-wrap">
            <button className="cb leave" onClick={() => setMenu(menu === 'leave' ? null : 'leave')} data-tip="Leave call"><PhoneOff size={20} /></button>
            {menu === 'leave' && (
              <>
                <div className="pop-bg" onClick={() => setMenu(null)} />
                <div className="pop">
                  <button className="pop-item" onClick={leave}><PhoneOff size={18} /><div>Leave call<div className="muted small">Others stay in the meeting</div></div></button>
                  {isHost && <button className="pop-item" onClick={endForAll} style={{ color: 'var(--danger)' }}><X size={18} /><div>End meeting for everyone<div className="muted small">Removes all participants</div></div></button>}
                </div>
              </>
            )}
          </div>
        </div>

        <div className="bar-right">
          <button className={`cb flat ${panel === 'people' ? 'on' : ''}`} onClick={() => openPanel('people')} data-tip="People">
            <Users size={20} /><i className="count">{everyone.length}</i>
            {isHost && lobby.length > 0 && <i className="badge">{lobby.length}</i>}
          </button>
          <button className={`cb flat ${panel === 'chat' ? 'on' : ''}`} onClick={() => openPanel('chat')} data-tip="Chat">
            <MessageSquare size={20} />{unread > 0 && <i className="badge">{unread}</i>}
          </button>
        </div>
      </footer>

      {(modal === 'settings' || modal === 'effects') && <Settings key={modal} media={media} initialTab={modal === 'effects' ? 'effects' : 'audio'} onClose={() => setModal(null)} />}
      {modal === 'diag' && (
        <div className="modal-bg" onClick={() => setModal(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }}>
            <div className="row between"><h2>Connection details</h2><button className="icon-btn" onClick={() => setModal(null)}><X size={20} /></button></div>
            <pre style={{ maxHeight: '55vh', overflow: 'auto', fontSize: 11, whiteSpace: 'pre-wrap', background: 'var(--surface-2)', padding: 10, borderRadius: 10 }}>{diag.join('\n') || 'No events yet.'}</pre>
            <button className="btn" onClick={() => navigator.clipboard?.writeText(diag.join('\n'))}>Copy log</button>
          </div>
        </div>
      )}
      {modal === 'shortcuts' && (
        <div className="modal-bg" onClick={() => setModal(null)}>
          <div className="card modal" onClick={(e) => e.stopPropagation()}>
            <div className="row between"><h2>Keyboard shortcuts</h2><button className="icon-btn" onClick={() => setModal(null)}><X size={20} /></button></div>
            <ul className="shortcuts">{SHORTCUTS.map(([k, d]) => <li key={k}><span>{d}</span><kbd>{k}</kbd></li>)}</ul>
          </div>
        </div>
      )}
    </div>
  )
}
