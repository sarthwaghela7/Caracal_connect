import { useEffect, useRef, useState } from 'react'
import { Hand, Maximize2, MicOff, MonitorUp, Pin, PinOff, UserX } from '../icons.jsx'
import Quality from './Quality.jsx'

const COLORS = ['#5c6bc0', '#00897b', '#e8710a', '#8d6e63', '#c2185b', '#7b1fa2', '#0288d1', '#689f38', '#d93025', '#5f6368']
export const colorFor = (id = '') => COLORS[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length]

export function Avatar({ id, name, size = 'sm' }) {
  return <span className={`avatar ${size}`} style={{ background: colorFor(id) }}>{(name || '?')[0].toUpperCase()}</span>
}

export default function Tile({ p, local, speaking, pinned, isHost, quality, conn, onFlip, onPin, onMute, onRemove, style, className = '' }) {
  const ref = useRef(null)
  const root = useRef(null)
  useEffect(() => {
    if (ref.current && ref.current.srcObject !== (p.stream || null)) ref.current.srcObject = p.stream || null
  }, [p.stream])

  // a phone held upright sends a tall picture: show all of it (letterboxed) in a wide tile, instead of cropping the face
  const [shape, setShape] = useState({ portraitVideo: false, wideTile: true })
  useEffect(() => {
    const v = ref.current; const box = root.current
    if (!v || !box) return
    const measure = () => setShape({
      portraitVideo: v.videoWidth > 0 && v.videoHeight > v.videoWidth * 1.05,
      wideTile: box.clientWidth > box.clientHeight * 1.05,
    })
    v.addEventListener('loadedmetadata', measure); v.addEventListener('resize', measure)
    const ro = new ResizeObserver(measure); ro.observe(box)
    measure()
    return () => { v.removeEventListener('loadedmetadata', measure); v.removeEventListener('resize', measure); ro.disconnect() }
  }, [p.stream])
  const fitAll = p.share || (shape.portraitVideo && shape.wideTile)

  const showVideo = !!p.stream && (p.video || p.share) && p.stream.getVideoTracks().length > 0
  const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : root.current?.requestFullscreen?.())
  const status = !local && (conn === 'reconnecting' ? 'Reconnecting…' : conn === 'connecting' ? 'Connecting…' : null)

  return (
    <div ref={root} className={`tile ${speaking && p.audio ? 'speaking' : ''} ${className}`} style={style} onDoubleClick={fullscreen}>
      {/* Always muted: remote audio plays through dedicated <audio> elements. */}
      <video ref={ref} autoPlay playsInline muted
        className={`${local && !p.share && !p.rear ? 'mirror' : ''} ${fitAll ? 'contain' : ''} ${showVideo ? '' : 'hidden'}`} />
      {!showVideo && <div className="tile-avatar"><Avatar id={p.owner || p.id} name={p.name} size="lg" /></div>}
      {onFlip && <button className="tile-flip" onClick={(e) => { e.stopPropagation(); onFlip() }} onDoubleClick={(e) => e.stopPropagation()} title="Switch camera"><span className="msym">flip_camera_android</span></button>}
      {status && <div className="tile-status"><span className="spinner sm" /> {status}</div>}

      <div className="tile-badges">
        {p.hand && <span className="chip hand" title="Hand raised"><Hand size={14} /></span>}
        {!p.audio && <span className="chip" title="Muted"><MicOff size={14} /></span>}
      </div>

      <div className="label">
        {!local && <Quality q={quality} />}
        {p.share && <MonitorUp size={14} />}
        <span className="ellipsis">{p.share ? (local ? 'Your screen' : `${p.name}’s screen`) : `${p.name}${local ? ' (You)' : ''}`}</span>
      </div>

      <div className="tile-actions">
        <button title={pinned ? 'Unpin' : 'Pin'} onClick={onPin}>{pinned ? <PinOff size={16} /> : <Pin size={16} />}</button>
        <button title="Full screen" onClick={fullscreen}><Maximize2 size={16} /></button>
        {isHost && !local && !p.share && (
          <>
            <button title="Mute for everyone" disabled={!p.audio} onClick={onMute}><MicOff size={16} /></button>
            <button title="Remove from meeting" onClick={onRemove}><UserX size={16} /></button>
          </>
        )}
      </div>
    </div>
  )
}

export function GroupAvatar({ id, title, size = 'sm' }) {
  const initials = (title || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('')
  return <span className={`avatar group ${size}`} style={{ background: colorFor(id) }}>{initials}</span>
}
