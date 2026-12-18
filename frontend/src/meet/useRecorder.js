import { useEffect, useRef, useState } from 'react'

const W = 1280, H = 720

/**
 * Records the whole meeting in the browser: every video tile composited on a canvas plus
 * a mix of everyone's audio. The file is saved to this device when recording stops.
 * `getTiles()` returns [{ key, name, stream, hasVideo, share }] for everyone currently in the call (incl. you),
 * plus one `share` tile per shared screen, which gets most of the picture.
 */
export function useRecorder(getTiles) {
  const [recording, setRecording] = useState(false)
  const [secs, setSecs] = useState(0)
  const st = useRef(null)
  const getRef = useRef(getTiles); getRef.current = getTiles

  const supported = typeof MediaRecorder !== 'undefined'

  const cleanup = () => {
    const s = st.current; if (!s) return
    clearInterval(s.draw); clearInterval(s.tick)
    s.ctx.close().catch(() => {})
    s.vids.forEach((v) => { v.srcObject = null })
    st.current = null
  }

  const start = async () => {
    if (!supported || st.current) return false
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H
    const g = canvas.getContext('2d')
    const ctx = new (window.AudioContext || window.webkitAudioContext)()
    await ctx.resume().catch(() => {})
    const dest = ctx.createMediaStreamDestination()
    const vids = new Map(); const srcs = new Map()

    const draw = () => {
      const tiles = getRef.current()
      // audio: connect each remote/local stream once (mic of "me" is included so your voice is recorded)
      tiles.forEach((t) => {
        const mic = t.stream?.getAudioTracks()[0] // by track: the stream object changes when a camera goes on or off
        if (!mic || srcs.has(mic.id)) return
        try { const n = ctx.createMediaStreamSource(new MediaStream([mic])); n.connect(dest); srcs.set(mic.id, n) } catch {}
      })
      g.fillStyle = '#14110d'; g.fillRect(0, 0, W, H)
      const n = Math.max(1, tiles.length)
      const cols = Math.ceil(Math.sqrt(n * (W / H))); const rows = Math.ceil(n / cols)
      const big = n > 1 && tiles.some((t) => t.share), side = W * 0.2 // a shared screen comes first: large, with cameras beside it
      tiles.forEach((t, i) => {
        const sh = Math.min(H / (n - 1), side * 0.75)
        const [x, y, cw, ch] = !big ? [(i % cols) * (W / cols), Math.floor(i / cols) * (H / rows), W / cols, H / rows]
          : i === 0 ? [0, 0, W - side, H] : [W - side, (i - 1) * sh, side, sh]
        let v = vids.get(t.key)
        if (t.stream && t.hasVideo && (!v || v.srcObject !== t.stream)) {
          v = v || Object.assign(document.createElement('video'), { muted: true, playsInline: true, autoplay: true })
          v.srcObject = t.stream; v.play().catch(() => {}); vids.set(t.key, v)
        }
        g.fillStyle = '#26211a'; g.fillRect(x + 3, y + 3, cw - 6, ch - 6)
        if (v && t.hasVideo && v.videoWidth) {
          const r = Math.min((cw - 6) / v.videoWidth, (ch - 6) / v.videoHeight)
          const dw = v.videoWidth * r, dh = v.videoHeight * r
          g.drawImage(v, x + (cw - dw) / 2, y + (ch - dh) / 2, dw, dh)
        } else {
          g.fillStyle = '#c8602d'; g.beginPath(); g.arc(x + cw / 2, y + ch / 2, Math.min(cw, ch) / 7, 0, 7); g.fill()
          g.fillStyle = '#fff'; g.font = `600 ${Math.min(cw, ch) / 6}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'
          g.fillText((t.name || '?')[0].toUpperCase(), x + cw / 2, y + ch / 2)
        }
        g.font = '600 18px sans-serif'; g.textAlign = 'left'; g.textBaseline = 'alphabetic'
        g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(x + 10, y + ch - 40, g.measureText(t.name || '').width + 16, 28)
        g.fillStyle = '#fff'; g.fillText(t.name || '', x + 18, y + ch - 20)
      })
    }

    const out = new MediaStream([...canvas.captureStream(15).getVideoTracks(), ...dest.stream.getAudioTracks()])
    const type = ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find((t) => MediaRecorder.isTypeSupported(t)) || ''
    const rec = new MediaRecorder(out, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: 2_500_000 })
    const chunks = []
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data)
    const started = Date.now()
    rec.onstop = () => {
      const blob = new Blob(chunks, { type: rec.mimeType || 'video/webm' })
      const ext = (rec.mimeType || '').includes('mp4') ? 'mp4' : 'webm'
      const a = Object.assign(document.createElement('a'), {
        href: URL.createObjectURL(blob),
        download: `caracal-meeting-${new Date(started).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.${ext}`,
      })
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(a.href), 60000)
      cleanup(); setRecording(false); setSecs(0)
    }
    draw()
    st.current = { rec, ctx, vids, draw: setInterval(draw, 66), tick: setInterval(() => setSecs(Math.floor((Date.now() - started) / 1000)), 1000) }
    rec.start(2000)
    setRecording(true)
    return true
  }

  const stop = () => { const r = st.current?.rec; if (r && r.state !== 'inactive') r.stop() }
  useEffect(() => () => { const r = st.current?.rec; if (r && r.state !== 'inactive') r.stop(); else cleanup() }, [])
  return { supported, recording, secs, start, stop }
}
