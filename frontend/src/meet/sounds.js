/**
 * Short meeting sounds, made with Web Audio so there is nothing to download.
 * They play on this device only: they aren't sent to the call or saved in recordings.
 */
// each note: [start (s), pitch (Hz), length (s), loudness]
const SOUNDS = {
  welcome: [[0, 523.25, 0.9, 0.1], [0.11, 659.25, 0.9, 0.1], [0.22, 783.99, 1, 0.1], [0.36, 1046.5, 1.3, 0.09]], // I'm in: a warm rising chord
  knock: [[0, 783.99, 0.7, 0.2], [0.2, 587.33, 0.9, 0.2], [0.75, 783.99, 0.7, 0.16], [0.95, 587.33, 0.9, 0.16]], // someone is waiting: a doorbell, twice
  enter: [[0, 587.33, 0.25, 0.06], [0.08, 880, 0.35, 0.06]], // someone came in: a small blip
}

/** Put a sound on an audio context's timeline; returns when it ends. */
export function schedule(ctx, name, at) {
  let end = at
  for (const [start, hz, len, vol] of SOUNDS[name]) {
    const t = at + start
    // a soft bell: the note plus a little of its octave, which fades sooner
    for (const [mult, part, fade] of [[1, 1, 1], [2, 0.25, 0.5]]) {
      const o = ctx.createOscillator(), g = ctx.createGain()
      o.frequency.value = hz * mult
      g.gain.setValueAtTime(0, t)
      g.gain.linearRampToValueAtTime(vol * part, t + 0.012)
      g.gain.exponentialRampToValueAtTime(0.0001, t + len * fade)
      o.connect(g).connect(ctx.destination)
      o.start(t); o.stop(t + len * fade + 0.02)
    }
    end = Math.max(end, t + len)
  }
  return end
}

let ctx = null, sink = '', busyUntil = 0
const last = {}

/** Call from a click: browsers only allow sound after one, and the first sound may come much later. */
export function unlockSounds() {
  const AC = window.AudioContext || window.webkitAudioContext
  if (!AC) return
  if (!ctx) { ctx = new AC(); sink = ''; busyUntil = 0 }
  ctx.resume().catch(() => {})
}

export async function playSound(name, speaker = '') {
  // several people at once (admit all) make one sound, not a pile of them
  const now = performance.now()
  if (!ctx || now - (last[name] ?? -Infinity) < 1000) return
  last[name] = now
  const c = ctx
  try {
    if (c.state !== 'running') await c.resume()
    if (c.setSinkId && speaker !== sink) { sink = speaker; await c.setSinkId(speaker === 'default' ? '' : speaker).catch(() => {}) }
    // one after another, so the welcome and a knock don't blur together
    busyUntil = schedule(c, name, Math.max(c.currentTime + 0.02, busyUntil - 0.5))
  } catch {} // a missing sound must never get in the way of the meeting
}

export function closeSounds() {
  ctx?.close().catch(() => {}); ctx = null
  for (const k in last) delete last[k]
}
