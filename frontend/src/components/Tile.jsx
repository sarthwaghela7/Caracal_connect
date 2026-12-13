import { useEffect, useRef } from 'react'
import { Hand, Maximize2, MicOff, MonitorUp, Pin, PinOff, UserX } from '../icons.jsx'
import Quality from './Quality.jsx'

const COLORS = ['#F07A1A', '#E8A317', '#D9541E', '#8A5A2B', '#3F7D58', '#2F6F8F', '#6B4E9B', '#B23A48']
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

  const showVideo = !!p.stream && (p.video || p.screen) && p.stream.getVideoTracks().length > 0
  const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : root.current?.requestFullscreen?.())
  const status = !local && (conn === 'reconnecting' ? 'Reconnecting…' : conn === 'connecting' ? 'Connecting…' : null)

  return (
    <div ref={root} className={`tile ${speaking && p.audio ? 'speaking' : ''} ${className}`} style={style} onDoubleClick={fullscreen}>
      {/* Always muted: remote audio plays through dedicated <audio> elements. */}
      <video ref={ref} autoPlay playsInline muted
        className={`${local && !p.screen && !p.rear ? 'mirror' : ''} ${p.screen ? 'contain' : ''} ${showVideo ? '' : 'hidden'}`} />
      {!showVideo && <div className="tile-avatar"><Avatar id={p.id} name={p.name} size="lg" /></div>}
      {onFlip && <button className="tile-flip" onClick={(e) => { e.stopPropagation(); onFlip() }} onDoubleClick={(e) => e.stopPropagation()} title="Switch camera"><span className="msym">flip_camera_android</span></button>}
      {status && <div className="tile-status"><span className="spinner sm" /> {status}</div>}

      <div className="tile-badges">
        {p.hand && <span className="chip hand" title="Hand raised"><Hand size={14} /></span>}
        {!p.audio && <span className="chip" title="Muted"><MicOff size={14} /></span>}
      </div>

      <div className="label">
        {!local && <Quality q={quality} />}
        {p.screen && <MonitorUp size={14} />}
        <span className="ellipsis">{p.name}{local ? ' (You)' : ''}{p.screen ? ' is presenting' : ''}</span>
      </div>

      <div className="tile-actions">
        <button title={pinned ? 'Unpin' : 'Pin'} onClick={onPin}>{pinned ? <PinOff size={16} /> : <Pin size={16} />}</button>
        <button title="Full screen" onClick={fullscreen}><Maximize2 size={16} /></button>
        {isHost && !local && (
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
