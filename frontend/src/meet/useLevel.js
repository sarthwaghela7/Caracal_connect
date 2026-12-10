import { useEffect, useState } from 'react'

/** 0..1 input level of a stream's audio track (for meters). */
export function useLevel(stream, active = true) {
  const [level, setLevel] = useState(0)
  const track = stream?.getAudioTracks()[0]
  useEffect(() => {
    if (!track || !active) return setLevel(0)
    const ac = new (window.AudioContext || window.webkitAudioContext)()
    const src = ac.createMediaStreamSource(new MediaStream([track]))
    const an = ac.createAnalyser(); an.fftSize = 256
    src.connect(an)
    const data = new Uint8Array(an.fftSize)
    let raf
    const loop = () => {
      an.getByteTimeDomainData(data)
      let peak = 0
      for (const v of data) peak = Math.max(peak, Math.abs(v - 128) / 128)
      setLevel((l) => Math.max(peak * 2.2 > 1 ? 1 : peak * 2.2, l * 0.85))
      raf = requestAnimationFrame(loop)
    }
    loop()
    return () => { cancelAnimationFrame(raf); src.disconnect(); ac.close() }
  }, [track?.id, active])
  return level
}
