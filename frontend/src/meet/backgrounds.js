/** Virtual backgrounds: the built-in templates, plus images people add themselves (kept in this browser only). */
import office from './backgrounds/office.jpg'
import library from './backgrounds/library.jpg'
import living from './backgrounds/living.jpg'
import beach from './backgrounds/beach.jpg'
import mountains from './backgrounds/mountains.jpg'
import studio from './backgrounds/studio.jpg'
import caracal from './backgrounds/caracal.jpg'

export const TEMPLATES = [
  { id: 'office', label: 'Office', url: office },
  { id: 'library', label: 'Library', url: library },
  { id: 'living', label: 'Living room', url: living },
  { id: 'mountains', label: 'Mountains', url: mountains },
  { id: 'beach', label: 'Beach', url: beach },
  { id: 'studio', label: 'Studio', url: studio },
  { id: 'caracal', label: 'Caracal', url: caracal },
]

/** bg: 'none' | 'blur-light' | 'blur' | a template id | 'custom:<id>';  center: keep the face in the middle */
export const NO_EFFECTS = { bg: 'none', center: false }
export const hasEffects = (fx) => fx.bg !== 'none' || fx.center

const MAX_SIDE = 1600

const idb = (mode, run) => new Promise((resolve, reject) => {
  const open = indexedDB.open('connect-backgrounds', 1)
  open.onupgradeneeded = () => open.result.createObjectStore('images', { keyPath: 'id' })
  open.onerror = () => reject(open.error)
  open.onsuccess = () => {
    const tx = open.result.transaction('images', mode)
    const req = run(tx.objectStore('images'))
    tx.oncomplete = () => { open.result.close(); resolve(req.result) }
    tx.onerror = tx.onabort = () => { open.result.close(); reject(tx.error) }
  }
})

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Couldn’t open that image. Try a JPG or PNG.'))
    img.src = url
  })
}

async function loadBlob(blob) {
  const url = URL.createObjectURL(blob)
  try { return await loadImage(url) } finally { URL.revokeObjectURL(url) }
}

export const listCustom = async () => (await idb('readonly', (s) => s.getAll())).sort((a, b) => a.added - b.added)
export const removeCustom = (id) => idb('readwrite', (s) => s.delete(id))

/** Shrink the picked image and remember it. Returns its background id. */
export async function addCustom(file) {
  const img = await loadBlob(file)
  const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k))
  const ctx = c.getContext('2d')
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height) // transparent PNGs
  ctx.drawImage(img, 0, 0, c.width, c.height)
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88))
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  await idb('readwrite', (s) => s.put({ id, blob, added: Date.now() }))
  return `custom:${id}`
}

/** The picture for a background, or null when it isn't an image (none / blur). */
export async function backgroundImage(bg) {
  if (bg === 'none' || bg.startsWith('blur')) return null
  if (bg.startsWith('custom:')) {
    const row = await idb('readonly', (s) => s.get(bg.slice(7)))
    if (!row) throw new Error('That background is no longer on this device.')
    return loadBlob(row.blob)
  }
  const t = TEMPLATES.find((x) => x.id === bg)
  if (!t) throw new Error('Unknown background')
  return loadImage(t.url)
}
