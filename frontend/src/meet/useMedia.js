import { useCallback, useEffect, useRef, useState } from 'react'
import { NO_EFFECTS, hasEffects } from './backgrounds.js'

const PREFS = 'mediaPrefs'
const loadPrefs = () => { try { return JSON.parse(localStorage.getItem(PREFS)) || {} } catch { return {} } }

const AUDIO = { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
const VIDEO = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } }

const audioC = (id) => ({ ...AUDIO, ...(id ? { deviceId: { ideal: id } } : {}) })
const videoC = (id, facing) => ({ ...VIDEO, ...(facing ? { facingMode: { ideal: facing } } : id ? { deviceId: { ideal: id } } : {}) })

/**
 * Owns the local camera/mic stream, device lists and device switching.
 * `onTrack(kind, track)` is called when a device switch produces a new track,
 * so the caller can publish it to the meeting.
 *
 * With a background or face centring on, the stream holds the processed picture, never the plain camera:
 * if an effect can't run, the camera goes off instead of showing the room.
 */
export function useMedia(onTrack) {
  const prefs = useRef(loadPrefs())
  const streamRef = useRef(new MediaStream())
  const [stream, setStream] = useState(null)
  const [devices, setDevices] = useState({ audioinput: [], videoinput: [], audiooutput: [] })
  const [selected, setSelected] = useState({ audioinput: prefs.current.audioinput || '', videoinput: prefs.current.videoinput || '', audiooutput: prefs.current.audiooutput || '' })
  const [audio, setAudio] = useState(prefs.current.audio ?? true)
  const [video, setVideo] = useState(prefs.current.video ?? true)
  const [error, setError] = useState('')
  const [facing, setFacing] = useState('user') // 'user' = front/selfie, 'environment' = rear
  const facingRef = useRef('user')
  const onTrackRef = useRef(onTrack); onTrackRef.current = onTrack
  const enabled = useRef({ audio, video }); enabled.current = { audio, video }

  // camera effects (virtual background, blur, centre face)
  const [effects, setFx] = useState(() => ({ ...NO_EFFECTS, ...prefs.current.effects }))
  const [effectsBusy, setEffectsBusy] = useState(false)
  const fx = useRef(effects)
  const cam = useRef(null) // the real camera track
  const proc = useRef(null) // EffectsProcessor between the camera and the stream, when any effect is on
  const dead = useRef(false)
  const queue = useRef(Promise.resolve())
  /** Camera changes run one at a time, so quick taps can't leave two cameras open. */
  const serial = (fn) => { const p = queue.current.then(fn); queue.current = p.catch(() => {}); return p }

  const savePrefs = (p) => { prefs.current = { ...prefs.current, ...p }; localStorage.setItem(PREFS, JSON.stringify(prefs.current)) }

  const refreshDevices = useCallback(async () => {
    const list = await navigator.mediaDevices.enumerateDevices()
    const by = { audioinput: [], videoinput: [], audiooutput: [] }
    list.forEach((d) => by[d.kind]?.push({ id: d.deviceId, label: d.label || `${d.kind} ${by[d.kind].length + 1}` }))
    setDevices(by)
  }, [])

  const releaseCam = () => {
    const s = streamRef.current
    proc.current?.stop(); proc.current = null
    cam.current?.stop(); cam.current = null
    s.getVideoTracks().forEach((t) => { t.stop(); s.removeTrack(t) })
  }
  const camOff = () => {
    releaseCam()
    setStream(new MediaStream(streamRef.current.getTracks()))
    onTrackRef.current?.('video', null)
    setVideo(false)
  }
  const keepFx = (next) => { fx.current = next; setFx(next); savePrefs({ effects: next }) }

  const makeProcessor = async (raw, want) => {
    const { EffectsProcessor } = await import('./effects.js')
    const p = new EffectsProcessor(() => serial(() => {
      if (proc.current !== p) return
      camOff(); keepFx(NO_EFFECTS); setError('Your background stopped working, so your camera was turned off.')
    }))
    try { return [p, await p.start(raw, want)] } catch (e) { p.stop(); throw e }
  }

  /** Take over a newly opened camera track and put what others should see into the stream. */
  const takeCam = async (raw) => {
    releaseCam()
    cam.current = raw
    let track = raw
    if (hasEffects(fx.current)) {
      try { [proc.current, track] = await makeProcessor(raw, fx.current) } catch (e) {
        console.error('[effects]', e)
        releaseCam(); keepFx(NO_EFFECTS)
        throw Object.assign(new Error('Your background couldn’t load, so your camera is off. Turn it on to continue without a background.'), { effects: true })
      }
    }
    streamRef.current.addTrack(track)
    if (dead.current) releaseCam() // left the page while it was loading
    return track
  }

  /** Change the background or face centring, live. */
  const setEffects = (patch) => serial(async () => {
    const prev = fx.current, next = { ...prev, ...patch }, s = streamRef.current
    const swap = (track) => {
      s.getVideoTracks().forEach((t) => s.removeTrack(t))
      s.addTrack(track)
      setStream(new MediaStream(s.getTracks()))
      onTrackRef.current?.('video', track)
    }
    setFx(next); setEffectsBusy(true); setError('')
    try {
      if (cam.current && hasEffects(next)) {
        if (proc.current) await proc.current.set(next)
        else { const [p, track] = await makeProcessor(cam.current, next); proc.current = p; swap(track) }
      } else if (proc.current) { swap(cam.current); proc.current.stop(); proc.current = null }
      keepFx(next)
      if (dead.current) releaseCam()
    } catch (e) {
      console.error('[effects]', e)
      setFx(prev); setError('That effect couldn’t load. Check your connection, or try another browser.')
    } finally { setEffectsBusy(false) }
  })

  const start = useCallback(() => serial(async () => {
    const s = streamRef.current
    let got
    try {
      // when the camera is off we don't open it at all, so the camera light stays off
      got = await navigator.mediaDevices.getUserMedia({ audio: audioC(selected.audioinput), video: enabled.current.video ? videoC(selected.videoinput) : false })
    } catch (e) {
      // try each kind on its own so one missing device doesn't block the other
      const parts = await Promise.allSettled([
        navigator.mediaDevices.getUserMedia({ audio: audioC(selected.audioinput) }),
        enabled.current.video ? navigator.mediaDevices.getUserMedia({ video: videoC(selected.videoinput) }) : Promise.reject(new Error('camera off')),
      ])
      got = new MediaStream(parts.flatMap((p) => (p.status === 'fulfilled' ? p.value.getTracks() : [])))
      if (!got.getTracks().length) setError('Camera and microphone are blocked. Allow access in your browser’s address bar.')
      else if (!got.getVideoTracks().length && enabled.current.video) setError('No camera found or access was blocked.')
      else if (!got.getAudioTracks().length) setError('No microphone found or access was blocked.')
    }
    got.getAudioTracks().forEach((t) => { t.enabled = enabled.current.audio; s.addTrack(t) })
    if (got.getVideoTracks()[0]) {
      try { await takeCam(got.getVideoTracks()[0]) } catch (e) { setError(e.message) }
    }
    if (dead.current) { s.getTracks().forEach((t) => t.stop()); return s }
    if (!s.getAudioTracks().length) setAudio(false)
    if (!s.getVideoTracks().length && enabled.current.video) setVideo(false)
    setStream(s)
    refreshDevices()
    return s
  }), [])

  useEffect(() => {
    dead.current = false
    navigator.mediaDevices?.addEventListener?.('devicechange', refreshDevices)
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', refreshDevices)
      dead.current = true
      releaseCam()
      streamRef.current.getTracks().forEach((t) => t.stop())
    }
  }, [refreshDevices])

  /** Open the camera (optionally the other facing) and swap the new track in. */
  const openCamera = async (id, face) => {
    const s = streamRef.current
    const fresh = await navigator.mediaDevices.getUserMedia({ video: videoC(id, face) })
    let track
    try { track = await takeCam(fresh.getVideoTracks()[0]) } catch (e) { camOff(); throw e }
    setStream(new MediaStream(s.getTracks()))
    onTrackRef.current?.('video', track)
    refreshDevices()
    return track
  }

  /** Mic just mutes. Camera is fully released when off, so the hardware light goes out. */
  const toggle = async (kind, on) => {
    const s = streamRef.current
    if (kind === 'audio') {
      const tracks = s.getAudioTracks()
      if (!tracks.length) return false
      tracks.forEach((t) => (t.enabled = on))
      setAudio(on); savePrefs({ audio: on })
      return true
    }
    return serial(async () => {
      if (!on) { camOff(); savePrefs({ video: false }); return true }
      try {
        await openCamera(selected.videoinput, facingRef.current === 'environment' ? 'environment' : null)
        setVideo(true); savePrefs({ video: true }); setError('')
        return true
      } catch (e) { if (e.effects) setError(e.message); return false }
    })
  }

  /** Front <-> rear camera (selfie mode). */
  const flip = () => serial(async () => {
    const next = facingRef.current === 'user' ? 'environment' : 'user'
    try {
      await openCamera(null, next)
      facingRef.current = next; setFacing(next); setVideo(true); savePrefs({ video: true })
    } catch (e) { setError(e.effects ? e.message : 'Could not switch camera.') }
  })

  const switchDevice = async (kind, id) => {
    setSelected((s) => ({ ...s, [kind]: id }))
    savePrefs({ [kind]: id })
    if (kind === 'audiooutput') return
    if (kind === 'videoinput' && !enabled.current.video) return // camera is off: just remember the choice
    if (kind === 'videoinput') {
      return serial(async () => {
        cam.current?.stop() // some devices can't open two cameras at once
        try { await openCamera(id); setError('') } catch (e) {
          camOff(); setError(e.effects ? e.message : 'Could not switch to that device.')
        }
      })
    }
    const s = streamRef.current
    const old = s.getAudioTracks()[0]
    old?.stop()
    try {
      const track = (await navigator.mediaDevices.getUserMedia({ audio: audioC(id) })).getTracks()[0]
      if (old) s.removeTrack(old)
      track.enabled = enabled.current.audio
      s.addTrack(track)
      setStream(new MediaStream(s.getTracks()))   // new object so previews re-render
      onTrackRef.current?.('audio', track)
      setError('')
    } catch {
      setError('Could not switch to that device.')
    }
  }

  return { stream, streamRef, start, devices, selected, switchDevice, audio, video, toggle, error, setError, flip, facing, effects, effectsBusy, setEffects, canFlip: devices.videoinput.length > 1 }
}
