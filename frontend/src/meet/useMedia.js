import { useCallback, useEffect, useRef, useState } from 'react'

const PREFS = 'mediaPrefs'
const loadPrefs = () => { try { return JSON.parse(localStorage.getItem(PREFS)) || {} } catch { return {} } }

const AUDIO = { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
const VIDEO = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } }

const audioC = (id) => ({ ...AUDIO, ...(id ? { deviceId: { ideal: id } } : {}) })
const videoC = (id) => ({ ...VIDEO, ...(id ? { deviceId: { ideal: id } } : {}) })

/**
 * Owns the local camera/mic stream, device lists and device switching.
 * `onTrack(kind, track)` is called when a device switch produces a new track,
 * so the caller can swap it into every peer connection.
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
  const onTrackRef = useRef(onTrack); onTrackRef.current = onTrack
  const enabled = useRef({ audio, video }); enabled.current = { audio, video }

  const savePrefs = (p) => { prefs.current = { ...prefs.current, ...p }; localStorage.setItem(PREFS, JSON.stringify(prefs.current)) }

  const refreshDevices = useCallback(async () => {
    const list = await navigator.mediaDevices.enumerateDevices()
    const by = { audioinput: [], videoinput: [], audiooutput: [] }
    list.forEach((d) => by[d.kind]?.push({ id: d.deviceId, label: d.label || `${d.kind} ${by[d.kind].length + 1}` }))
    setDevices(by)
  }, [])

  const start = useCallback(async () => {
    const s = streamRef.current
    let got
    try {
      got = await navigator.mediaDevices.getUserMedia({ audio: audioC(selected.audioinput), video: videoC(selected.videoinput) })
    } catch (e) {
      // try each kind on its own so one missing device doesn't block the other
      const parts = await Promise.allSettled([
        navigator.mediaDevices.getUserMedia({ audio: audioC(selected.audioinput) }),
        navigator.mediaDevices.getUserMedia({ video: videoC(selected.videoinput) }),
      ])
      got = new MediaStream(parts.flatMap((p) => (p.status === 'fulfilled' ? p.value.getTracks() : [])))
      if (!got.getTracks().length) setError('Camera and microphone are blocked. Allow access in your browser’s address bar.')
      else if (!got.getVideoTracks().length) setError('No camera found or access was blocked.')
      else if (!got.getAudioTracks().length) setError('No microphone found or access was blocked.')
    }
    got.getTracks().forEach((t) => {
      t.enabled = t.kind === 'audio' ? enabled.current.audio : enabled.current.video
      s.addTrack(t)
    })
    if (!s.getAudioTracks().length) setAudio(false)
    if (!s.getVideoTracks().length) setVideo(false)
    setStream(s)
    refreshDevices()
    return s
  }, [])

  useEffect(() => {
    navigator.mediaDevices?.addEventListener?.('devicechange', refreshDevices)
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', refreshDevices)
      streamRef.current.getTracks().forEach((t) => t.stop())
    }
  }, [refreshDevices])

  const toggle = (kind, on) => {
    const s = streamRef.current
    const tracks = kind === 'audio' ? s.getAudioTracks() : s.getVideoTracks()
    if (!tracks.length) return false
    tracks.forEach((t) => (t.enabled = on))
    kind === 'audio' ? setAudio(on) : setVideo(on)
    savePrefs({ [kind]: on })
    return true
  }

  const switchDevice = async (kind, id) => {
    setSelected((s) => ({ ...s, [kind]: id }))
    savePrefs({ [kind]: id })
    if (kind === 'audiooutput') return
    const isAudio = kind === 'audioinput'
    const s = streamRef.current
    const old = isAudio ? s.getAudioTracks()[0] : s.getVideoTracks()[0]
    old?.stop()
    try {
      const fresh = await navigator.mediaDevices.getUserMedia(isAudio ? { audio: audioC(id) } : { video: videoC(id) })
      const track = fresh.getTracks()[0]
      if (old) s.removeTrack(old)
      track.enabled = isAudio ? enabled.current.audio : enabled.current.video
      s.addTrack(track)
      setStream(new MediaStream(s.getTracks()))   // new object so previews re-render
      onTrackRef.current?.(isAudio ? 'audio' : 'video', track)
      setError('')
    } catch {
      setError('Could not switch to that device.')
    }
  }

  return { stream, streamRef, start, devices, selected, switchDevice, audio, video, toggle, error, setError }
}
