import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  Check, Copy, Expand, Hand, Keyboard, LayoutGrid, LayoutPanelLeft, Maximize, MessageSquare, Mic, MicOff,
  MonitorUp, MoreVertical, PhoneOff, Pin, PinOff, Send, Settings as Cog, Sparkles, UserCheck, UserX, Users,
  Video, VideoOff, WifiOff, X,
} from '../icons.jsx'
import { api, getToken } from '../api.js'
import { useAuth } from '../App.jsx'
import Tile, { Avatar } from '../components/Tile.jsx'
import Logo from '../components/Logo.jsx'
import Quality from '../components/Quality.jsx'
import Settings from '../components/Settings.jsx'
import { useGrid, useSize } from '../meet/layout.js'
import { useSpeaking } from '../meet/useSpeaking.js'
import { useMedia } from '../meet/useMedia.js'
import { useLevel } from '../meet/useLevel.js'
import { useRecorder } from '../meet/useRecorder.js'

const FALLBACK_ICE = { iceServers: [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
] }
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

/** Bitrate cap per outgoing video stream; mesh calls send one copy per person. */
const bitrateFor = (peerCount, presenting) =>
  presenting ? 2_500_000 : peerCount <= 1 ? 1_800_000 : peerCount <= 3 ? 900_000 : peerCount <= 6 ? 500_000 : 300_000

/** The sender for a media kind, found via its transceiver so it works even when its track is null. */
const senderFor = (pc, kind) =>
  pc.getTransceivers().find((t) => t.receiver.track?.kind === kind && t.direction !== 'stopped')?.sender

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
  const [peers, setPeers] = useState({}) // id -> {id,name,audio,video,screen,hand,stream,conn,quality}
  const [reconnecting, setReconnecting] = useState(false)
  const [online, setOnline] = useState(navigator.onLine)
  const [joinedAt, setJoinedAt] = useState(null)

  const [screen, setScreen] = useState(false)
  const [hand, setHand] = useState(false)

  const [layout, setLayout] = useState(() => localStorage.getItem('layout') || 'auto')
  const [menu, setMenu] = useState(null) // more | layout | null
  const [modal, setModal] = useState(null) // settings | shortcuts | null
  const [pinned, setPinned] = useState(null)
  const [panel, setPanel] = useState(null) // chat | people | null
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
  const pcs = useRef({}) // id -> { pc, initiator, timers }
  const iceConfig = useRef(FALLBACK_ICE)
  const screenTrack = useRef(null)
  const chain = useRef(Promise.resolve())
  const retry = useRef(0)
  const retryTimer = useRef(null)
  const phaseRef = useRef(phase); phaseRef.current = phase
  const peersRef = useRef(peers); peersRef.current = peers
  const panelRef = useRef(panel); panelRef.current = panel
  const actions = useRef({})
  const [diag, setDiag] = useState([])
  const log = useCallback((line) => {
    const t = new Date().toLocaleTimeString([], { hour12: false })
    console.log('[rtc]', line)
    setDiag((d) => [...d.slice(-80), `${t} ${line}`])
  }, [])

  const media = useMedia((kind, track) => {
    if (kind === 'video' && screenTrack.current) return // keep presenting; camera swap applies after
    Object.values(pcs.current).forEach(({ pc }) =>
      senderFor(pc, kind)?.replaceTrack(track))
  })

  const isHost = hostId === user.id
  const send = (m) => ws.current?.readyState === 1 && ws.current.send(JSON.stringify(m))
  const patchPeer = (id, p) => setPeers((s) => ({ ...s, [id]: { ...s[id], id, ...p } }))

  const toast = useCallback((text) => {
    const id = Math.random()
    setToasts((t) => [...t.slice(-3), { id, text }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500)
  }, [])

  // ---------- peer connections ----------
  const clearTimers = (e) => { clearTimeout(e?.restartTimer); clearTimeout(e?.rebuildTimer) }

  const closePc = (id) => {
    const e = pcs.current[id]
    if (!e) return
    clearTimers(e); e.pc.close(); delete pcs.current[id]
  }
  const closePeer = (id) => { closePc(id); setPeers((s) => { const n = { ...s }; delete n[id]; return n }) }

  const applyBitrate = useCallback(() => {
    const count = Object.keys(pcs.current).length
    const cap = bitrateFor(count, !!screenTrack.current)
    for (const { pc } of Object.values(pcs.current)) {
      const sender = senderFor(pc, 'video')
      if (!sender?.track) continue
      const params = sender.getParameters()
      if (!params.encodings?.length) params.encodings = [{}]
      if (params.encodings[0].maxBitrate === cap) continue
      params.encodings[0].maxBitrate = cap
      sender.setParameters(params).catch(() => {})
    }
  }, [])

  const offerTo = async (id, restart = false) => {
    const e = pcs.current[id]
    if (!e) return
    await e.pc.setLocalDescription(await e.pc.createOffer(restart ? { iceRestart: true } : undefined))
    send({ type: 'offer', to: id, data: e.pc.localDescription, restart })
  }

  const makePc = useCallback((id, offerer = true) => {
    closePc(id)
    const pc = new RTCPeerConnection(iceConfig.current)
    const tag = `${(peersRef.current[id]?.name || id).split(' ')[0]}`
    const srv = iceConfig.current.iceServers || []
    log(`[${tag}] new connection as ${offerer ? 'offerer' : 'answerer'}; ICE servers: ${srv.length}, TURN: ${srv.filter((x) => [].concat(x.urls).some((u) => /^turns?:/.test(u))).length}`)
    pc.oniceconnectionstatechange = () => log(`[${tag}] ice: ${pc.iceConnectionState}`)
    pc.onicegatheringstatechange = () => log(`[${tag}] gathering: ${pc.iceGatheringState}`)
    pc.onsignalingstatechange = () => log(`[${tag}] signaling: ${pc.signalingState}`)
    pc.onicecandidateerror = (e) => log(`[${tag}] ICE server error ${e.errorCode} ${e.errorText || ''} ${e.url || ''}`)
    // the side with the lower id drives ICE restarts, so both sides never restart at once
    const entry = { pc, initiator: user.id < id, offerer, pending: [] }
    // never leave a call half-connected: if it hasn't come up in 8 s, the original offerer rebuilds it
    entry.rebuildTimer = setTimeout(() => {
      if (pcs.current[id] !== entry || pc.connectionState === 'connected') return
      if (offerer) { makePc(id, true); offerTo(id).catch(() => {}) } else send({ type: 'retry', to: id })
    }, 8000)
    pcs.current[id] = entry
    const stream = media.streamRef.current
    stream.getTracks().forEach((t) => {
      const track = t.kind === 'video' && screenTrack.current ? screenTrack.current : t
      pc.addTrack(track, stream)
    })
    // always negotiate both kinds, so we can still hear/see the other side
    // (and add our mic/camera later) even if we joined without one
    if (offerer) ['audio', 'video'].forEach((kind) => {
      if (!pc.getTransceivers().some((t) => t.receiver.track?.kind === kind)) pc.addTransceiver(kind, { direction: 'sendrecv', streams: [stream] })
    })
    pc.onicecandidate = (e) => {
      if (!e.candidate) return log(`[${tag}] finished gathering my candidates`)
      log(`[${tag}] my candidate: ${/ typ (\w+)/.exec(e.candidate.candidate)?.[1] || '?'}`)
      send({ type: 'ice', to: id, data: e.candidate })
    }
    pc.ontrack = (e) => {
      // some browsers omit the stream; keep one MediaStream per peer and add tracks to it
      let st = e.streams[0]
      if (!st) {
        st = entry.remote || (entry.remote = new MediaStream())
        if (!st.getTracks().includes(e.track)) st.addTrack(e.track)
      }
      entry.remote = st
      e.track.onunmute = () => patchPeer(id, { stream: st, t: Date.now() })
      patchPeer(id, { stream: st, t: Date.now() })
    }
    pc.onconnectionstatechange = () => {
      if (pcs.current[id] !== entry) return
      const s = pc.connectionState
      log(`[${tag}] connection: ${s}`)
      if (s === 'connected') {
        clearTimers(entry)
        patchPeer(id, { conn: 'connected' })
        applyBitrate()
      } else if (s === 'disconnected') {
        patchPeer(id, { conn: 'reconnecting' })
        clearTimeout(entry.restartTimer)
        entry.restartTimer = setTimeout(() => actions.current.restart(id), 2500)
      } else if (s === 'failed') {
        patchPeer(id, { conn: 'reconnecting' })
        actions.current.restart(id)
      } else if (s === 'connecting' || s === 'new') {
        patchPeer(id, { conn: peersRef.current[id]?.conn === 'connected' ? 'reconnecting' : 'connecting' })
      }
    }
    return entry
  }, [applyBitrate])

  /** ICE restart first; if that doesn't recover in 10 s, rebuild the connection from scratch. */
  actions.current.restart = (id) => {
    const e = pcs.current[id]
    if (!e || e.pc.connectionState === 'connected' || ws.current?.readyState !== 1) return
    if (!e.initiator) return // the other side drives recovery
    offerTo(id, true).catch(() => {})
    clearTimeout(e.rebuildTimer)
    e.rebuildTimer = setTimeout(() => {
      if (pcs.current[id] !== e || e.pc.connectionState === 'connected') return
      makePc(id); offerTo(id).catch(() => {})
    }, 10000)
  }

  // connection quality from WebRTC stats
  useEffect(() => {
    if (phase !== 'in') return
    const t = setInterval(async () => {
      for (const [id, e] of Object.entries(pcs.current)) {
        try {
          const stats = await e.pc.getStats()
          let rtt = null; let lost = 0; let recv = 0
          stats.forEach((r) => {
            if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded' && r.currentRoundTripTime != null) rtt = r.currentRoundTripTime * 1000
            if (r.type === 'inbound-rtp') { lost += r.packetsLost || 0; recv += r.packetsReceived || 0 }
          })
          const dl = lost - (e.lost || 0); const dr = recv - (e.recv || 0)
          e.lost = lost; e.recv = recv
          const loss = dl + dr > 0 ? dl / (dl + dr) : 0
          const q = e.pc.connectionState !== 'connected' ? 'poor'
            : (rtt ?? 0) > 450 || loss > 0.08 ? 'poor' : (rtt ?? 0) > 220 || loss > 0.025 ? 'fair' : 'good'
          if (peersRef.current[id]?.quality !== q) patchPeer(id, { quality: q })
        } catch {}
      }
    }, 3000)
    return () => clearInterval(t)
  }, [phase])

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
        // fresh session (first join or reconnect): rebuild every connection
        Object.keys(pcs.current).forEach(closePc)
        setPeers(Object.fromEntries(m.peers.map((p) => [p.id, { ...p, conn: 'connecting' }])))
        setPhase('in'); setReconnecting(false); retry.current = 0
        setHostId(m.host_id); setWaitingRoom(m.waiting_room)
        setJoinedAt((t) => t || Date.now())
        const s = media.streamRef.current
        send({ type: 'state', audio: !!s.getAudioTracks()[0]?.enabled, video: !!s.getVideoTracks()[0]?.enabled, screen: !!screenTrack.current, hand: actions.current.hand })
        for (const p of m.peers) { makePc(p.id, true); await offerTo(p.id) } // newcomer offers to everyone here
        break
      }
      case 'lobby': setLobby(m.list); break
      case 'settings': setWaitingRoom(m.waiting_room); break
      case 'force-mute': actions.current.forceMute(); break
      case 'peer-joined':
        if (!peersRef.current[m.peer.id]) toast(`${m.peer.name} joined`)
        patchPeer(m.peer.id, { ...m.peer, conn: 'connecting' })
        break
      case 'peer-state':
        if (m.peer.hand && !peersRef.current[m.peer.id]?.hand) toast(`${m.peer.name} raised a hand`)
        patchPeer(m.peer.id, m.peer)
        break
      case 'peer-left': {
        const name = peersRef.current[m.id]?.name
        if (name) toast(`${name} left`)
        closePeer(m.id)
        break
      }
      case 'offer': {
        log('got offer')
        let e = pcs.current[m.from]
        if (!m.restart || !e) e = makePc(m.from, false)
        await e.pc.setRemoteDescription(m.data)
        // let us send on every offered kind, so a mic/camera added later reaches them
        e.pc.getTransceivers().forEach((t) => { if (t.direction === 'recvonly') t.direction = 'sendrecv' })
        for (const c of e.pending.splice(0)) { try { await e.pc.addIceCandidate(c) } catch {} }
        await e.pc.setLocalDescription(await e.pc.createAnswer())
        send({ type: 'answer', to: m.from, data: e.pc.localDescription })
        break
      }
      case 'answer': {
        log('got answer')
        const e = pcs.current[m.from]
        if (e?.pc.signalingState === 'have-local-offer') {
          await e.pc.setRemoteDescription(m.data)
          for (const c of e.pending.splice(0)) { try { await e.pc.addIceCandidate(c) } catch {} }
        }
        break
      }
      case 'retry': {
        if (pcs.current[m.from]?.pc.connectionState !== 'connected') { makePc(m.from, true); await offerTo(m.from) }
        break
      }
      case 'ice': {
        const e = pcs.current[m.from]
        if (!e) break
        log(`their candidate: ${/ typ (\w+)/.exec(m.data?.candidate || '')?.[1] || '?'}`)
        if (!e.pc.remoteDescription) { e.pending.push(m.data); break } // candidate beat the offer/answer
        try { await e.pc.addIceCandidate(m.data) } catch {}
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
    api('/ice').then((c) => { iceConfig.current = c }).catch(() => {})
    media.start()
    const up = () => { setOnline(true); if (ws.current?.readyState !== 1 && !TERMINAL.includes(phaseRef.current) && phaseRef.current !== 'prejoin') connect() }
    const down = () => setOnline(false)
    addEventListener('online', up); addEventListener('offline', down)
    return () => {
      removeEventListener('online', up); removeEventListener('offline', down)
      phaseRef.current = 'left'
      clearTimeout(retryTimer.current)
      ws.current?.close()
      Object.keys(pcs.current).forEach(closePc)
      screenTrack.current?.stop()
    }
  }, [code, connect])

  // heartbeat keeps proxies / NATs from dropping an idle socket
  useEffect(() => {
    if (phase !== 'in' && phase !== 'waiting') return
    const t = setInterval(() => send({ type: 'ping' }), 20000)
    return () => clearInterval(t)
  }, [phase])

  // refresh participant count on the pre-join screen
  useEffect(() => {
    if (phase !== 'prejoin') return
    const t = setInterval(() => api(`/rooms/${code}`).then(setRoom).catch(() => {}), 5000)
    return () => clearInterval(t)
  }, [phase, code])

  const join = () => { setPhase('connecting'); connect() }
  const leave = () => {
    rec.stop()
    phaseRef.current = 'left'
    send({ type: 'bye' })
    ws.current?.close()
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
    if (!(await media.toggle('video', on))) return toast('No camera available')
    send({ type: 'state', video: on })
  }
  const flipCam = async () => { await media.flip(); send({ type: 'state', video: true }) }
  actions.current.forceMute = () => { if (media.streamRef.current.getAudioTracks()[0]?.enabled) { setMic(false); toast('The host muted you') } }
  actions.current.hand = hand
  const toggleHand = () => { setHand(!hand); send({ type: 'state', hand: !hand }) }

  const replaceVideo = (track) =>
    Object.values(pcs.current).forEach(({ pc }) => senderFor(pc, 'video')?.replaceTrack(track))
  const stopScreen = () => {
    screenTrack.current?.stop()
    screenTrack.current = null
    const cam = media.streamRef.current.getVideoTracks()[0]
    replaceVideo(cam || null)
    setScreen(false); send({ type: 'state', screen: false })
    applyBitrate()
  }
  const toggleScreen = async () => {
    if (screen) return stopScreen()
    try {
      const track = (await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } } })).getVideoTracks()[0]
      track.contentHint = 'detail' // favour sharp text over smooth motion
      screenTrack.current = track
      track.onended = stopScreen
      replaceVideo(track)
      setScreen(true); send({ type: 'state', screen: true })
      applyBitrate()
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
  const me = { rear: media.facing === 'environment', id: user.id, name: user.name, audio: media.audio, video: media.video, screen, hand, stream: screen ? screenStream : media.stream }
  const others = Object.values(peers)
  const everyone = [me, ...others]

  const tilesRef = useRef([]); tilesRef.current = everyone.map((p) => ({ key: p.id, name: p.name, stream: p.stream, hasVideo: !!p.video || !!p.screen }))
  const rec = useRecorder(() => tilesRef.current)
  const toggleRec = async () => {
    setMenu(null)
    if (rec.recording) return rec.stop()
    if (!rec.supported) return toast('Recording isn’t supported in this browser')
    if (await rec.start()) toast('Recording started. It saves to this device when you stop.')
  }
  useEffect(() => { applyBitrate() }, [others.length, applyBitrate])

  const speaking = useSpeaking(useMemo(
    () => [{ id: user.id, stream: media.stream }, ...others.map((p) => ({ id: p.id, stream: p.stream }))],
    [media.stream, others.map((p) => p.stream?.id + p.stream?.getAudioTracks().length).join()],
  ))
  useEffect(() => {
    const remote = [...speaking].find((id) => id !== user.id)
    if (remote) setLastSpeaker(remote)
  }, [speaking])

  const pin = everyone.find((p) => p.id === pinned) ? pinned : null
  const presenter = others.find((p) => p.screen) || (screen ? me : null)
  // with someone else in the call, my own video floats (draggable / minimizable) instead of taking a grid slot
  const selfFloat = floatPref && others.length > 0 && !screen && pin !== user.id
  const layoutPeople = selfFloat ? others : everyone
  const mainId = pin || presenter?.id || (peers[lastSpeaker] ? lastSpeaker : others[0]?.id) || user.id

  let mode = layout
  if (layout === 'auto') mode = pin || presenter ? 'sidebar' : others.length === 1 ? 'pip' : 'tiled'
  if ((mode === 'tiled' || mode === 'pip') && pin) mode = 'sidebar'
  if (everyone.length === 1) mode = 'tiled'
  if (selfFloat && mode === 'pip' && others.length > 1) mode = 'tiled'

  const [stageRef, stageSize] = useSize()
  const grid = useGrid(stageSize, layoutPeople.length, GAP)
  const ordered = [...layoutPeople].sort((a, b) => (b.hand - a.hand) || (speaking.has(b.id) - speaking.has(a.id)))
  const overflow = layoutPeople.length - grid.visible
  const gridTiles = overflow > 0 ? ordered.slice(0, grid.visible - 1) : layoutPeople

  const removePeer = (p) => { if (confirm(`Remove ${p.name} from the meeting?`)) send({ type: 'remove', id: p.id }) }
  const tileProps = (p, extra = {}) => ({
    key: p.id, p, local: p.id === user.id, speaking: speaking.has(p.id), pinned: pin === p.id, isHost,
    quality: p.quality, conn: p.conn,
    onFlip: p.id === user.id && media.canFlip && media.video && !screen ? flipCam : null,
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
        <Logo size={34} />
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
        <header className="topbar"><Logo /></header>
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
              <button className="cb" onClick={() => setModal('settings')} data-tip="Audio & video settings"><Cog size={20} /></button>
            </div>
          </div>

          <div className="prejoin-info">
            {phase === 'prejoin' && (
              <>
                <h1>Ready to join?</h1>
                <p className="muted">{room?.title}</p>
                <p className="muted small">{!room ? ' ' : n === 0 ? 'No one else is here yet' : n === 1 ? '1 person is in this call' : `${n} people are in this call`}</p>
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
                <button className="btn" onClick={leave}>Cancel</button>
              </>
            )}
          </div>
        </div>
        {modal === 'settings' && <Settings media={media} onClose={() => setModal(null)} />}
      </div>
    )
  }

  // ---------- meeting ----------
  const mainP = everyone.find((p) => p.id === mainId) || me
  const strip = layoutPeople.filter((p) => p.id !== mainP.id)

  return (
    <div className="room">
      {others.map((p) => <RemoteAudio key={p.id} stream={p.stream} sinkId={media.selected.audiooutput} />)}

      <header className="room-head">
        <div className="row ellipsis">
          <Logo size={24} text={false} />
          <b className="ellipsis">{room?.title || code}</b>
          {joinedAt && <span className="pill">{fmtDuration(now - joinedAt)}</span>}
        </div>
        <div className="row">
          {rec.recording && <button className="pill rec" onClick={rec.stop} title="Stop recording"><i className="rec-dot" /> REC {fmtDuration(rec.secs * 1000)}</button>}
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

          {everyone.length === 1 && readyCard && (
            <div className="card ready-card">
              <div className="row between"><h3>Your meeting’s ready</h3>
                <button className="icon-btn" onClick={() => setReadyCard(false)}><X size={18} /></button></div>
              <p className="muted small">Share this link with people you want in the meeting.</p>
              <div className="linkbox"><span className="ellipsis">{location.host}/room/{code}</span>
                <button className="btn small primary" onClick={copyLink}>{copied ? <Check size={14} /> : <Copy size={14} />}</button></div>
              {isHost && waitingRoom && <p className="muted small">People using this link will need your permission to join.</p>}
            </div>
          )}
        </div>

        {panel && (
          <aside className="panel">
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
                          <div className="grow ellipsis">{p.name}</div>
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
                      <button className="pop-item" onClick={toggleRec}><span className="msym" style={{ color: 'var(--danger)' }}>{rec.recording ? 'stop_circle' : 'fiber_manual_record'}</span><div>{rec.recording ? 'Stop recording' : 'Record meeting'}<div className="muted small">{rec.recording ? 'Saves the video to this device' : 'Saved to this device as a video file'}</div></div></button>
                      <button className="pop-item" onClick={toggleFullscreen}><Expand size={18} /><div>{document.fullscreenElement ? 'Exit full screen' : 'Full screen'}</div></button>
                      <button className="pop-item" onClick={() => { copyLink(); setMenu(null); toast('Meeting link copied') }}><Copy size={18} /><div>Copy meeting link</div></button>
                      {pin && <button className="pop-item" onClick={() => { setPinned(null); setMenu(null) }}><PinOff size={18} /><div>Unpin {everyone.find((p) => p.id === pin)?.name}</div></button>}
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

      {modal === 'settings' && <Settings media={media} onClose={() => setModal(null)} />}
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
