import { useEffect, useRef, useState } from 'react'

/**
 * Detects who is speaking. `sources` is [{ id, stream }]. Returns a Set of ids
 * currently above the voice threshold.
 */
export function useSpeaking(sources) {
  const [speaking, setSpeaking] = useState(() => new Set())
  const ctx = useRef(null)
  const nodes = useRef({})

  const key = sources.map((s) => `${s.id}:${s.stream?.getAudioTracks().map((t) => t.id).join(',')}`).join('|')

  useEffect(() => {
    if (!ctx.current) ctx.current = new (window.AudioContext || window.webkitAudioContext)()
    const ac = ctx.current
    const seen = new Set()
    for (const { id, stream } of sources) {
      const track = stream?.getAudioTracks()[0]
      if (!track) continue
      seen.add(id)
      if (nodes.current[id]?.track === track) continue
      nodes.current[id]?.src.disconnect()
      const src = ac.createMediaStreamSource(new MediaStream([track]))
      const analyser = ac.createAnalyser()
      analyser.fftSize = 512
      src.connect(analyser)
      nodes.current[id] = { track, src, analyser, data: new Uint8Array(analyser.fftSize) }
    }
    for (const id of Object.keys(nodes.current)) {
      if (!seen.has(id)) { nodes.current[id].src.disconnect(); delete nodes.current[id] }
    }
  }, [key])

  useEffect(() => {
    const t = setInterval(() => {
      const ac = ctx.current
      if (ac?.state === 'suspended') ac.resume().catch(() => {})
      const now = new Set()
      for (const [id, n] of Object.entries(nodes.current)) {
        if (!n.track.enabled || n.track.readyState !== 'live') continue
        n.analyser.getByteTimeDomainData(n.data)
        let sum = 0
        for (const v of n.data) { const x = (v - 128) / 128; sum += x * x }
        if (Math.sqrt(sum / n.data.length) > 0.035) now.add(id)
      }
      setSpeaking((prev) => (prev.size === now.size && [...now].every((i) => prev.has(i)) ? prev : now))
    }, 200)
    return () => { clearInterval(t); ctx.current?.close(); ctx.current = null; nodes.current = {} }
  }, [])

  return speaking
}
