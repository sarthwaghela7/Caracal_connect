import { useEffect, useRef, useState } from 'react'
import { fileUrl } from '../api.js'
import { fileSize } from '../meet/format.js'
import { ChevronLeft, ChevronRight, Download, FileText, OpenInNew, X, Archive, Audio, Movie, Pdf, Table, Slides, Code } from '../icons.jsx'

const TEXT_EXT = /\.(txt|md|markdown|json|csv|tsv|log|xml|ya?ml|toml|ini|env|js|jsx|ts|tsx|py|rb|go|rs|java|c|h|cpp|cs|php|sh|sql|css|html?|svg)$/i
const ext = (n = '') => (n.includes('.') ? n.split('.').pop().toUpperCase() : 'FILE')

export function kindOf(f) {
  const m = (f.mime || '').toLowerCase()
  if (m.startsWith('image/')) return 'image'
  if (m.startsWith('video/')) return 'video'
  if (m.startsWith('audio/')) return 'audio'
  if (m === 'application/pdf') return 'pdf'
  if (m.startsWith('text/') || m === 'application/json' || m === 'application/xml' || TEXT_EXT.test(f.name || '')) return 'text'
  return 'other'
}

export function FileGlyph({ file, size = 20 }) {
  const n = (file.name || '').toLowerCase(), k = kindOf(file)
  const I = k === 'video' ? Movie : k === 'audio' ? Audio : k === 'pdf' ? Pdf : /\.(zip|rar|7z|tar|gz)$/.test(n) ? Archive
    : /\.(xlsx?|csv|tsv|numbers)$/.test(n) ? Table : /\.(pptx?|key)$/.test(n) ? Slides : k === 'text' && /\.(js|jsx|ts|tsx|py|json|html?|css|sh|sql|xml|ya?ml)$/.test(n) ? Code : FileText
  return <I size={size} />
}

function TextBody({ file }) {
  const [state, setState] = useState({ text: null, cut: false, err: false })
  useEffect(() => {
    let live = true
    fetch(fileUrl(file.id)).then((r) => { if (!r.ok) throw 0; return r.text() })
      .then((t) => live && setState({ text: t.slice(0, 200000), cut: t.length > 200000, err: false }))
      .catch(() => live && setState({ text: null, cut: false, err: true }))
    return () => { live = false }
  }, [file.id])
  if (state.err) return <Unavailable file={file} note="We couldn’t load a preview of this file." />
  if (state.text === null) return <div className="pv-loading"><span className="spinner" /></div>
  return <pre className="pv-text">{state.text}{state.cut && '\n\n… preview truncated. Download the file to see everything.'}</pre>
}

function Unavailable({ file, note }) {
  return (
    <div className="pv-card">
      <span className="pv-big"><FileGlyph file={file} size={44} /></span>
      <b className="pv-name">{file.name}</b>
      <span className="muted">{ext(file.name)} · {fileSize(file.size)}</span>
      <p className="muted small">{note || 'This file type can’t be previewed here.'}</p>
      <a className="btn primary" href={fileUrl(file.id, true)} download={file.name}><Download size={18} /> Download</a>
    </div>
  )
}

/** Full-screen overlay: preview first, then a clear Download action. `items` lets people step through a chat's attachments. */
export default function FilePreview({ items, index, onClose }) {
  const [i, setI] = useState(index)
  const file = items[i]
  const closeBtn = useRef(null)
  const [broken, setBroken] = useState(false)
  const kind = kindOf(file)
  const many = items.length > 1
  const go = (d) => { setBroken(false); setI((x) => (x + d + items.length) % items.length) }

  useEffect(() => {
    closeBtn.current?.focus()
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const k = (e) => {
      if (e.key === 'Escape') onClose()
      else if (many && e.key === 'ArrowLeft') go(-1)
      else if (many && e.key === 'ArrowRight') go(1)
    }
    addEventListener('keydown', k)
    return () => { removeEventListener('keydown', k); document.body.style.overflow = prevOverflow }
  }, [many, items.length])

  const safeToOpen = ['image', 'video', 'audio', 'pdf'].includes(kind)
  const body = broken ? <Unavailable file={file} note="We couldn’t display this file." /> : {
    image: <img className="pv-img" src={fileUrl(file.id)} alt={file.name} onError={() => setBroken(true)} draggable="false" />,
    video: <video className="pv-media" src={fileUrl(file.id)} controls autoPlay playsInline onError={() => setBroken(true)} />,
    audio: <div className="pv-card"><span className="pv-big"><FileGlyph file={file} size={44} /></span><b className="pv-name">{file.name}</b>
      <audio src={fileUrl(file.id)} controls autoPlay onError={() => setBroken(true)} /></div>,
    pdf: <iframe className="pv-pdf" src={fileUrl(file.id)} title={file.name} />,
    text: <TextBody file={file} />,
    other: <Unavailable file={file} />,
  }[kind]

  return (
    <div className="pv" role="dialog" aria-modal="true" aria-label={`Preview of ${file.name}`} onClick={onClose}>
      <header className="pv-bar" onClick={(e) => e.stopPropagation()}>
        <span className="pv-icon"><FileGlyph file={file} size={20} /></span>
        <div className="pv-title">
          <b className="ellipsis">{file.name}</b>
          <span className="small ellipsis">{ext(file.name)} · {fileSize(file.size)}{many ? ` · ${i + 1} of ${items.length}` : ''}</span>
        </div>
        {safeToOpen && <a className="pv-btn icon" href={fileUrl(file.id)} target="_blank" rel="noreferrer" title="Open in new tab" aria-label="Open in new tab"><OpenInNew size={20} /></a>}
        <a className="pv-btn dl" href={fileUrl(file.id, true)} download={file.name} title="Download"><Download size={19} /><span>Download</span></a>
        <button ref={closeBtn} className="pv-btn icon" onClick={onClose} title="Close (Esc)" aria-label="Close preview"><X size={22} /></button>
      </header>
      <div className="pv-stage" onClick={(e) => e.target === e.currentTarget && onClose()}>
        {many && <button className="pv-nav prev" onClick={(e) => { e.stopPropagation(); go(-1) }} aria-label="Previous attachment"><ChevronLeft size={28} /></button>}
        <div className="pv-body" key={file.id} onClick={(e) => (kind === 'image' ? e.stopPropagation() : null)}>{body}</div>
        {many && <button className="pv-nav next" onClick={(e) => { e.stopPropagation(); go(1) }} aria-label="Next attachment"><ChevronRight size={28} /></button>}
      </div>
    </div>
  )
}
