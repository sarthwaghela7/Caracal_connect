import { useEffect, useRef, useState } from 'react'
import { Mic, Speaker, Video, Wallpaper, X } from '../icons.jsx'
import Effects from './Effects.jsx'
import { useLevel } from '../meet/useLevel.js'
import { Pick } from '../meet/schedule.jsx'

function Select({ label, icon: Icon, list, value, onChange, empty }) {
  return (
    <div className="field">
      <span className="field-label"><Icon size={16} /> {label}</span>
      <Pick value={value} options={list.map((d) => ({ value: d.id, label: d.label }))} onChange={onChange}
        disabled={!list.length} placeholder={list.length ? 'Default' : empty} />
    </div>
  )
}

export default function Settings({ media, onClose, initialTab = 'audio' }) {
  const [tab, setTab] = useState(initialTab)
  const ref = useRef(null)
  const level = useLevel(media.stream, tab === 'audio')
  const canSink = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype
  const current = (kind) => media.selected[kind] || media.devices[kind][0]?.id || ''

  useEffect(() => { if (ref.current) ref.current.srcObject = media.stream }, [media.stream, media.video, tab])
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose()
    addEventListener('keydown', k); return () => removeEventListener('keydown', k)
  }, [onClose])

  const testSpeaker = async () => {
    const ctx = new AudioContext()
    const dest = ctx.createMediaStreamDestination()
    const o = ctx.createOscillator(); const g = ctx.createGain()
    o.frequency.value = 660; g.gain.setValueAtTime(0.15, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.8)
    o.connect(g).connect(dest); o.start(); o.stop(ctx.currentTime + 0.8)
    const a = new Audio(); a.srcObject = dest.stream
    if (canSink && media.selected.audiooutput) await a.setSinkId(media.selected.audiooutput).catch(() => {})
    a.play(); setTimeout(() => ctx.close(), 1000)
  }

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="card modal settings" onClick={(e) => e.stopPropagation()}>
        <div className="row between"><h2>Settings</h2><button className="icon-btn" onClick={onClose}><X size={20} /></button></div>
        <div className="seg">
          <button className={tab === 'audio' ? 'sel' : ''} onClick={() => setTab('audio')}><Mic size={16} /> Audio</button>
          <button className={tab === 'video' ? 'sel' : ''} onClick={() => setTab('video')}><Video size={16} /> Video</button>
          <button className={tab === 'effects' ? 'sel' : ''} onClick={() => setTab('effects')}><Wallpaper size={16} /> Effects</button>
        </div>
        {media.error && <div className="error">{media.error}</div>}
        {tab === 'audio' ? (
          <div className="settings-body">
            <Select label="Microphone" icon={Mic} list={media.devices.audioinput} value={current('audioinput')}
              onChange={(id) => media.switchDevice('audioinput', id)} empty="No microphone found" />
            <div className="meter" title="Speak to test your microphone"><i style={{ width: `${Math.round(level * 100)}%` }} /></div>
            <p className="muted small">{media.audio ? 'Speak to test your microphone.' : 'Your microphone is muted.'} Echo cancellation and noise suppression are on.</p>
            {canSink ? (
              <div className="row">
                <div className="grow"><Select label="Speaker" icon={Speaker} list={media.devices.audiooutput} value={current('audiooutput')}
                  onChange={(id) => media.switchDevice('audiooutput', id)} empty="System default" /></div>
                <button className="btn small" style={{ alignSelf: 'end' }} onClick={testSpeaker}>Test</button>
              </div>
            ) : <p className="muted small">Speaker selection isn’t supported in this browser; the system default is used.</p>}
          </div>
        ) : (
          <div className="settings-body">
            {tab === 'video' && <Select label="Camera" icon={Video} list={media.devices.videoinput} value={current('videoinput')}
              onChange={(id) => media.switchDevice('videoinput', id)} empty="No camera found" />}
            <div className="settings-preview">
              {media.video ? <video ref={ref} autoPlay playsInline muted className={media.facing === 'user' ? 'mirror' : ''} /> : <span className="muted">Camera is off</span>}
            </div>
            {tab === 'effects' && <Effects media={media} />}
          </div>
        )}
      </div>
    </div>
  )
}
