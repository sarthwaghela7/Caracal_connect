import { useEffect, useRef, useState } from 'react'
import { AddPhoto, Block, Blur, BlurLight, CenterFace, X } from '../icons.jsx'
import { TEMPLATES, addCustom, listCustom, removeCustom } from '../meet/backgrounds.js'

/** Settings tab: centre my face, blur, template backgrounds and your own images. */
export default function Effects({ media }) {
  const { effects, effectsBusy, setEffects } = media
  const [mine, setMine] = useState([]) // { id, url }
  const [error, setError] = useState('')
  const picker = useRef(null)
  const urls = useRef([])

  const refresh = async () => {
    const rows = await listCustom()
    urls.current.forEach(URL.revokeObjectURL)
    const list = rows.map((r) => ({ id: `custom:${r.id}`, url: URL.createObjectURL(r.blob) }))
    urls.current = list.map((r) => r.url)
    setMine(list)
  }
  useEffect(() => {
    refresh().catch(() => {}) // storage blocked (some private windows): templates still work
    return () => urls.current.forEach(URL.revokeObjectURL)
  }, [])

  const add = async (e) => {
    const file = e.target.files[0]; e.target.value = ''
    if (!file) return
    setError('')
    try { const id = await addCustom(file); await refresh(); setEffects({ bg: id }) }
    catch (err) { setError(err.message || 'Couldn’t save that image in this browser.') }
  }
  const remove = async (id) => {
    if (effects.bg === id) await setEffects({ bg: 'blur' }) // never uncover the room just because an image was deleted
    await removeCustom(id.slice(7)); refresh()
  }

  const tile = (bg, label, inner) => (
    <button key={bg} type="button" className={`fx-tile ${effects.bg === bg ? 'sel' : ''}`} aria-pressed={effects.bg === bg}
      aria-label={label} title={label} disabled={effectsBusy} onClick={() => setEffects({ bg })}>{inner}</button>
  )

  return (
    <>
      <label className="switch-row">
        <span className="fx-label"><CenterFace size={20} /><span>Centre my face<span className="muted small">Follows you and zooms to keep you in the middle</span></span></span>
        <input type="checkbox" className="switch" checked={effects.center} disabled={effectsBusy} onChange={(e) => setEffects({ center: e.target.checked })} />
      </label>
      <div className="fx-head"><b>Background</b>{effectsBusy && <span className="muted small" role="status">Loading…</span>}</div>
      <div className="fx-grid">
        {tile('none', 'No background', <><Block size={22} /><span>None</span></>)}
        {tile('blur-light', 'Slight blur', <><BlurLight size={22} /><span>Slight blur</span></>)}
        {tile('blur', 'Blur', <><Blur size={22} /><span>Blur</span></>)}
        <button type="button" className="fx-tile" disabled={effectsBusy} onClick={() => picker.current.click()}><AddPhoto size={22} /><span>Add image</span></button>
        {mine.map((m) => (
          <div key={m.id} className="fx-own">
            {tile(m.id, 'Your image', <img src={m.url} alt="" />)}
            <button type="button" className="fx-del" aria-label="Delete this image" title="Delete this image" disabled={effectsBusy} onClick={() => remove(m.id)}><X size={14} /></button>
          </div>
        ))}
        {TEMPLATES.map((t) => tile(t.id, t.label, <img src={t.url} alt="" />))}
      </div>
      <input ref={picker} type="file" accept="image/*" hidden onChange={add} />
      {error && <div className="error small">{error}</div>}
      <p className="muted small">Your video is processed on this device, and images you add stay in this browser.</p>
    </>
  )
}
