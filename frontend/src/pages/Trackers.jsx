import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, upload } from '../api.js'
import { useAuth } from '../App.jsx'
import { useChat } from '../meet/chat.jsx'
import { FileText, Plus, Search, Tracker, UploadCloud, Users, X } from '../icons.jsx'

export const ROLE_LABEL = { owner: 'Owner', edit: 'Can edit', view: 'View only' }

export function ago(t) {
  const s = Date.now() / 1000 - t
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`
  return new Date(t * 1000).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })
}

/** New tracker: blank, or from an Excel / CSV file. */
function NewTracker({ onClose, onCreated }) {
  const [mode, setMode] = useState('blank')
  const [title, setTitle] = useState('')
  const [file, setFile] = useState(null)
  const [drag, setDrag] = useState(false)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const input = useRef()

  const pick = (f) => {
    if (!f) return
    setError('')
    if (!/\.(xlsx|xlsm|csv|tsv)$/i.test(f.name)) return setError('Choose an Excel (.xlsx) or CSV file.')
    setFile(f)
    if (!title) setTitle(f.name.replace(/\.[^.]+$/, ''))
  }
  const submit = async (e) => {
    e.preventDefault(); setError(''); setBusy(true)
    try {
      if (mode === 'blank') {
        onCreated((await api('/trackers', { method: 'POST', body: { title } })).id)
      } else {
        if (!file) throw new Error('Choose a file to import.')
        const form = new FormData(); form.append('file', file); form.append('title', title)
        onCreated((await upload('/trackers/import', form, setProgress)).id)
      }
    } catch (err) { setError(err.message); setBusy(false) }
  }

  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="card modal tk-new" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="row between"><h3>New tracker</h3><button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><X size={22} /></button></div>
        <div className="tk-seg" role="tablist">
          <button type="button" role="tab" aria-selected={mode === 'blank'} className={mode === 'blank' ? 'on' : ''} onClick={() => setMode('blank')}><Tracker size={18} /> Start blank</button>
          <button type="button" role="tab" aria-selected={mode === 'import'} className={mode === 'import' ? 'on' : ''} onClick={() => setMode('import')}><UploadCloud size={18} /> Import Excel / CSV</button>
        </div>
        <label>Name<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={mode === 'blank' ? 'e.g. Launch plan' : 'Uses the file name if empty'} autoFocus maxLength={120} /></label>
        {mode === 'blank' ? (
          <p className="muted small">Starts with Task, Status, Owner, Due date, Done and Notes columns. Rename, retype or delete any of them.</p>
        ) : (
          <div className={`tk-drop ${drag ? 'drag' : ''} ${file ? 'has' : ''}`} onClick={() => input.current.click()}
            onDragOver={(e) => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files[0]) }}>
            <input ref={input} type="file" hidden accept=".xlsx,.xlsm,.csv,.tsv" onChange={(e) => pick(e.target.files[0])} />
            {file ? <><FileText size={26} /><b className="ellipsis">{file.name}</b><span className="muted small">Click to choose another file</span></>
              : <><UploadCloud size={28} /><b>Drop a file here or click to browse</b><span className="muted small">.xlsx or .csv · the first row becomes the column names</span></>}
          </div>
        )}
        {busy && mode === 'import' && <div className="progress"><i style={{ width: `${Math.round(progress * 100)}%` }} /></div>}
        {error && <p className="error">{error}</p>}
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Creating…' : mode === 'blank' ? 'Create' : 'Import'}</button>
        </div>
      </form>
    </div>
  )
}

export default function Trackers() {
  const nav = useNavigate()
  const { user } = useAuth()
  const { subscribe } = useChat()
  const [list, setList] = useState(null)
  const [filter, setFilter] = useState('all')
  const [q, setQ] = useState('')
  const [creating, setCreating] = useState(false)

  const load = () => api('/trackers').then(setList).catch(() => setList([]))
  useEffect(() => { load() }, [])
  useEffect(() => subscribe((m) => { if (m.type?.startsWith('tracker')) load() }), [subscribe])

  const shown = (list || [])
    .filter((t) => filter === 'all' || (filter === 'mine' ? t.role === 'owner' : t.role !== 'owner'))
    .filter((t) => !q.trim() || t.title.toLowerCase().includes(q.trim().toLowerCase()))

  return (
    <div className="tk-home">
      <header className="tk-home-head">
        <div>
          <h1>Trackers</h1>
          <p className="muted">Shared tables for your team. Track tasks, leads, inventory, anything.</p>
        </div>
        <button className="btn primary" onClick={() => setCreating(true)}><Plus size={20} /> New tracker</button>
      </header>

      <div className="tk-home-bar">
        <div className="tk-seg small" role="tablist">
          {[['all', 'All'], ['mine', 'Created by me'], ['shared', 'Shared with me']].map(([k, l]) => (
            <button key={k} role="tab" aria-selected={filter === k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{l}</button>
          ))}
        </div>
        <label className="tk-search"><Search size={18} /><input placeholder="Search trackers" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search trackers" /></label>
      </div>

      {list === null ? <p className="muted">Loading…</p> : shown.length ? (
        <div className="tk-grid">
          {shown.map((t) => (
            <button key={t.id} className="tk-card" onClick={() => nav(`/trackers/${t.id}`)}>
              <span className="tk-card-ico"><Tracker size={22} /></span>
              <b className="ellipsis">{t.title}</b>
              <span className="muted small ellipsis">{t.owner_id === user.id ? 'Created by you' : `By ${t.owner_name}`} · {ago(t.updated_at)}</span>
              <span className="tk-card-foot">
                <span className={`tk-role ${t.role}`}>{ROLE_LABEL[t.role]}</span>
                <span className="muted small">{t.row_count} row{t.row_count === 1 ? '' : 's'}</span>
                <span className="muted small tk-card-people"><Users size={15} /> {t.member_count}</span>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="tk-empty">
          <span className="tk-card-ico big"><Tracker size={30} /></span>
          <b>{list.length ? 'No trackers match' : 'No trackers yet'}</b>
          <p className="muted">{list.length ? 'Try another search or filter.' : 'Create one from scratch or import an Excel sheet. Trackers people share with you show up here too.'}</p>
          {!list.length && <button className="btn primary" onClick={() => setCreating(true)}><Plus size={20} /> New tracker</button>}
        </div>
      )}

      {creating && <NewTracker onClose={() => setCreating(false)} onCreated={(id) => nav(`/trackers/${id}`)} />}
    </div>
  )
}
