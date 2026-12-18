/**
 * Camera effects: virtual background, blur and "centre my face".
 * Everything runs in this browser with MediaPipe; the model and runtime files are served by our own server.
 *
 * @mediapipe/tasks-vision is pinned to 0.10.21 on purpose: 1.x reports usage metrics to Google.
 * Loaded on demand (import()), because the runtime is about 10 MB.
 */
import { FaceDetector, ImageSegmenter } from '@mediapipe/tasks-vision'
import wasmLoaderPath from '../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js?url'
import wasmBinaryPath from '../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm?url'
import segmenterModel from './models/selfie_segmenter.tflite?url'
import faceModel from './models/face_detector.tflite?url'
import { backgroundImage } from './backgrounds.js'
import { Matte } from './matte.js'

const wasm = { wasmLoaderPath, wasmBinaryPath }
const FPS = 30
const MASK = 256 // the segmentation model's input and output size
const FACE_EVERY = 150 // ms between face checks
const MAX_ZOOM = 2.2

const canvas = (w, h, opts) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h
  return [c, c.getContext('2d', opts)]
}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const ease = (lo, hi, v) => { const t = clamp((v - lo) / (hi - lo), 0, 1); return t * t * (3 - 2 * t) }
const resize = (c, w, h) => { if (c.width !== w || c.height !== h) { c.width = w; c.height = h } }

// MediaPipe wants strictly increasing timestamps
let lastTs = 0
const stamp = () => (lastTs = Math.max(lastTs + 1, performance.now()))

const once = (load) => { let p; return () => (p ||= load().catch((e) => { p = null; throw e })) }

const getSegmenter = once(async () => {
  const [blank, ctx] = canvas(MASK, MASK); ctx.fillRect(0, 0, MASK, MASK)
  let error
  for (const delegate of ['GPU', 'CPU']) {
    try {
      const s = await ImageSegmenter.createFromOptions(wasm, {
        baseOptions: { modelAssetPath: segmenterModel, delegate },
        runningMode: 'VIDEO', outputConfidenceMasks: true, outputCategoryMask: false,
      })
      const r = s.segmentForVideo(blank, stamp()) // some GPUs only fail once used; this also warms it up
      r.confidenceMasks[0].getAsFloat32Array(); r.close()
      return s
    } catch (e) { error = e }
  }
  throw error
})

const getFaces = once(() => FaceDetector.createFromOptions(wasm, {
  baseOptions: { modelAssetPath: faceModel, delegate: 'CPU' }, runningMode: 'VIDEO', minDetectionConfidence: 0.5,
}))

/** Page timers drop to once a second in a hidden tab; a worker's don't, so the video keeps moving for everyone else. */
function ticker(fn) {
  const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${Math.floor(1000 / FPS)})`], { type: 'text/javascript' }))
  const w = new Worker(url)
  w.onmessage = fn
  return () => { w.terminate(); URL.revokeObjectURL(url) }
}

/** Where to crop (0..1 of the frame) so the face, or group of faces, sits in the middle at a comfortable size. */
export function frameFaces(boxes) {
  if (!boxes.length) return { x: 0, y: 0, z: 1 }
  const x0 = Math.min(...boxes.map((b) => b.x)), x1 = Math.max(...boxes.map((b) => b.x + b.w))
  const y0 = Math.min(...boxes.map((b) => b.y)), y1 = Math.max(...boxes.map((b) => b.y + b.h))
  const cx = clamp((x0 + x1) / 2, 0.01, 0.99), cy = (y0 + y1) / 2
  const fit = Math.min(0.36 / (y1 - y0), 0.7 / (x1 - x0)) // zoom that gives a head-and-shoulders view
  const reach = 0.5 / Math.min(cx, 1 - cx) // zoom needed before the crop can be centred on cx
  const most = Math.min(0.42 / (y1 - y0), 0.9 / (x1 - x0)) // any closer cuts off hair (boxes run from brow to chin)
  const z = clamp(Math.max(fit, Math.min(reach, most)), 1, MAX_ZOOM)
  return { x: clamp(cx - 0.5 / z, 0, 1 - 1 / z), y: clamp(cy - 0.52 / z, 0, 1 - 1 / z), z }
}

export class EffectsProcessor {
  constructor(onFail) {
    this.onFail = onFail
    this.fx = null
    this.view = { x: 0, y: 0, z: 1 }
    this.goal = this.view
    this.seenFace = 0; this.faceAt = 0; this.drawnAt = 0; this.nextAt = 0; this.cost = 0; this.fails = 0
    ;[this.out, this.ctx] = canvas(1280, 720)
    ;[this.seg, this.segCtx] = canvas(MASK, MASK, { willReadFrequently: true })
    ;[this.mask, this.maskCtx] = canvas(MASK, MASK, { willReadFrequently: true })
    ;[this.frame, this.frameCtx] = canvas(1280, 720) // the camera picture after centring
    ;[this.person, this.personCtx] = canvas(1280, 720) // plain cut-out, when WebGL isn't there to refine it
    ;[this.room, this.roomCtx] = canvas(320, 180)
    ;[this.small, this.smallCtx] = canvas(320, 180)
    ;[this.tiny, this.tinyCtx] = canvas(32, 18)
    try { this.matte = new Matte(MASK) } catch (e) { console.warn('[effects] simple cut-out:', e.message) }
    ;[this.face, this.faceCtx] = canvas(256, 256, { willReadFrequently: true })
    this.lastBox = null; this.look = 0
    this.maskData = this.maskCtx.createImageData(MASK, MASK)
    this.conf = new Float32Array(MASK * MASK)
    this.sums = new Float64Array((MASK + 1) * (MASK + 1))
  }

  /** Load whatever `fx` needs, then switch to it. Until it is ready the previous effect stays on. */
  async set(fx) {
    const [segmenter, faces, image] = await Promise.all([
      fx.bg !== 'none' ? getSegmenter() : null, fx.center ? getFaces() : null, backgroundImage(fx.bg),
    ])
    Object.assign(this, { fx, segmenter, faces, image })
    if (!fx.center) this.goal = { x: 0, y: 0, z: 1 }
  }

  /** Returns the processed track. It only resolves after a finished frame, so the plain camera is never sent by accident. */
  async start(raw, fx) {
    await this.set(fx)
    const v = this.video = document.createElement('video')
    v.muted = true; v.playsInline = true; v.autoplay = true
    v.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none' // Safari stalls detached videos
    v.srcObject = new MediaStream([raw])
    document.body.append(v)
    await v.play()
    if (v.readyState < 2) await new Promise((r) => v.addEventListener('loadeddata', r, { once: true }))
    this.draw()
    this.track = this.out.captureStream(FPS).getVideoTracks()[0]
    this.stopTicker = ticker(() => this.tick())
    return this.track
  }

  stop() {
    this.stopTicker?.()
    this.track?.stop()
    this.matte?.close()
    if (this.video) { this.video.srcObject = null; this.video.remove() }
  }

  tick() {
    const t = performance.now()
    if (t < this.nextAt || this.video.readyState < 2) return
    try { this.draw(); this.fails = 0 } catch (e) {
      console.error('[effects]', e)
      if (++this.fails === 30) { this.stopTicker(); this.onFail?.() }
    }
    const took = performance.now() - t
    this.cost = this.cost * 0.9 + took * 0.1
    this.nextAt = t + (this.cost > 18 ? this.cost * 1.8 : 0) // slow device: fewer frames rather than a frozen page
  }

  draw() {
    const v = this.video, W = v.videoWidth, H = v.videoHeight
    if (!W || !H) return
    resize(this.out, W, H)
    this.follow()
    const { x, y, z } = this.view, { ctx, fx } = this
    const shot = [v, x * W, y * H, W / z, H / z, 0, 0, W, H]
    if (fx.bg === 'none') { ctx.drawImage(...shot); return }

    // everything below works on the centred picture, so zooming in also gives the model a closer look
    resize(this.frame, W, H)
    this.frameCtx.drawImage(...shot)
    this.findPerson()
    if (this.image) {
      const iw = this.image.naturalWidth, ih = this.image.naturalHeight, k = Math.max(W / iw, H / ih)
      ctx.drawImage(this.image, (W - iw * k) / 2, (H - ih * k) / 2, iw * k, ih * k)
    } else {
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(this.blurredRoom(W, H, fx.bg === 'blur-light' ? 3 : 8), 0, 0, W, H)
    }
    ctx.drawImage(this.cutOut(W, H), 0, 0)
  }

  /** Run the model and tidy its answer into an alpha mask. */
  findPerson() {
    this.segCtx.drawImage(this.frame, 0, 0, MASK, MASK)
    const r = this.segmenter.segmentForVideo(this.seg, stamp())
    const m = r.confidenceMasks[0].getAsFloat32Array(), c = this.conf, px = this.maskData.data
    // steady where little changes (no flicker), immediate where a lot does (no trail behind a moving hand)
    for (let i = 0; i < m.length; i++) { const d = m[i] - c[i]; c[i] += d * Math.min(1, 0.4 + Math.abs(d)) }
    r.close()
    const N = MASK, R = 8, sums = this.sums, row = N + 1 // running totals make the neighbourhood average cheap
    for (let y = 0; y < N; y++) for (let x = 0, line = 0; x < N; x++) {
      line += c[y * N + x]; sums[(y + 1) * row + x + 1] = sums[y * row + x + 1] + line
    }
    for (let y = 0; y < N; y++) {
      const y0 = Math.max(0, y - R), y1 = Math.min(N, y + R + 1)
      for (let x = 0; x < N; x++) {
        const x0 = Math.max(0, x - R), x1 = Math.min(N, x + R + 1), v = c[y * N + x]
        const around = (sums[y1 * row + x1] - sums[y0 * row + x1] - sums[y1 * row + x0] + sums[y0 * row + x0]) / ((y1 - y + R) * (x1 - x0)) // above the picture counts as room: the model sometimes sees a sliver of person there
        // a doubtful patch deep inside the body is body (a clear gap, such as under an arm, stays open); a lone speck is room
        const a = Math.max(v, ease(0.72, 0.92, around) * ease(0.1, 0.3, v)) * ease(0.06, 0.22, around)
        px[(y * N + x) * 4 + 3] = ease(0.1, 0.9, a) * 255
      }
    }
    this.maskCtx.putImageData(this.maskData, 0, 0)
  }

  /** Just the person, on a transparent canvas the size of the video. */
  cutOut(W, H) {
    if (this.matte && !this.matte.lost) return this.matte.cut(this.frame, this.maskData.data)
    const p = this.personCtx
    resize(this.person, W, H)
    p.globalCompositeOperation = 'copy'
    p.drawImage(this.mask, 0, 0, W, H)
    p.globalCompositeOperation = 'source-in'
    p.drawImage(this.frame, 0, 0)
    return this.person
  }

  /** The room, blurred without the person in it: otherwise their own colours spread into a glow around them. */
  blurredRoom(W, H, radius) {
    const k = 320 / Math.max(W, H), w = Math.round(W * k), h = Math.round(H * k)
    const { room, roomCtx: r, small, smallCtx: s, tiny, tinyCtx: t } = this
    resize(room, w, h); resize(small, w, h)
    s.imageSmoothingQuality = t.imageSmoothingQuality = 'high'
    const spread = (src, size, times) => { // shrink and enlarge; repeating fills the hole from its surroundings
      const tw = Math.max(2, Math.round(w / size)), th = Math.max(2, Math.round(h / size))
      resize(tiny, tw, th); t.clearRect(0, 0, tw, th); t.drawImage(src, 0, 0, tw, th)
      for (let i = 0; i < times; i++) s.drawImage(tiny, 0, 0, w, h)
    }
    r.globalCompositeOperation = 'copy'
    r.drawImage(this.frame, 0, 0, w, h)
    spread(room, 40, 1) // only seen if the person fills the whole picture
    r.globalCompositeOperation = 'destination-out'
    for (const [dx, dy] of [[0, 0], [-4, 0], [4, 0], [0, -4], [0, 4], [-3, -3], [3, -3], [-3, 3], [3, 3]]) r.drawImage(this.mask, dx, dy, w, h)
    spread(room, 40, 8)
    spread(room, 16, 4)
    spread(room, radius, 3)
    if ('filter' in s) { // missing on older Safari, where the steps above are the whole blur
      s.filter = `blur(${radius}px)`
      for (let i = 0; i < 3; i++) s.drawImage(room, 0, 0)
      s.filter = 'none'
    }
    return small
  }

  /** Faces in one square region of the camera picture, as 0..1 of the whole frame. */
  facesIn(x, y, side) {
    const { videoWidth: W, videoHeight: H } = this.video, N = this.face.width
    this.faceCtx.fillRect(0, 0, N, N) // a region may hang over the edge of the picture
    this.faceCtx.drawImage(this.video, x, y, side, side, 0, 0, N, N)
    const k = side / N
    return this.faces.detectForVideo(this.face, stamp()).detections.map(({ boundingBox: b }) => ({
      x: (x + b.originX * k) / W, y: (y + b.originY * k) / H, w: (b.width * k) / W, h: (b.height * k) / H }))
  }

  /** The detector works at 128x128, so someone sitting far back is too small to find in the whole picture.
   *  If that fails, look closely around the last known face, or sweep the picture one region at a time. */
  findFaces() {
    const { videoWidth: W, videoHeight: H } = this.video, long = Math.max(W, H), short = Math.min(W, H)
    let boxes = this.facesIn((W - long) / 2, (H - long) / 2, long)
    if (!boxes.length && this.lastBox) {
      const b = this.lastBox, side = Math.min(short, Math.max(b.w * W, b.h * H) * 3)
      boxes = this.facesIn((b.x + b.w / 2) * W - side / 2, (b.y + b.h / 2) * H - side / 2, side)
    }
    if (!boxes.length) {
      this.lastBox = null
      const side = short * 0.6, nx = Math.ceil(W / side * 1.3), ny = Math.ceil(H / side * 1.3), i = this.look++ % (nx * ny)
      boxes = this.facesIn((i % nx) * (W - side) / (nx - 1), Math.floor(i / nx) * (H - side) / (ny - 1), side)
    }
    if (boxes.length) this.lastBox = boxes.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a))
    return boxes
  }

  /** Glide the crop toward the face. Small movements are ignored so the picture doesn't drift about. */
  follow() {
    const t = performance.now(), dt = Math.min(200, t - this.drawnAt); this.drawnAt = t
    if (this.fx.center && t - this.faceAt > FACE_EVERY) {
      this.faceAt = t
      const boxes = this.findFaces()
      if (boxes.length) {
        this.seenFace = t
        const g = frameFaces(boxes), o = this.goal
        const mid = (v) => [v.x + 0.5 / v.z, v.y + 0.5 / v.z], [gx, gy] = mid(g), [ox, oy] = mid(o)
        if (Math.hypot(gx - ox, gy - oy) > 0.04 / o.z || Math.abs(g.z / o.z - 1) > 0.12) this.goal = g
      } else if (t - this.seenFace > 2000) this.goal = { x: 0, y: 0, z: 1 } // nobody there: back to the full picture
    }
    const e = 1 - Math.exp(-dt / 300), { view: a, goal: b } = this
    const z = a.z + (b.z - a.z) * e
    this.view = { z, x: clamp(a.x + (b.x - a.x) * e, 0, 1 - 1 / z), y: clamp(a.y + (b.y - a.y) * e, 0, 1 - 1 / z) }
  }
}
