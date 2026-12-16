import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, upload } from '../api.js'
import { useAuth } from '../App.jsx'
import { useChat } from '../meet/chat.jsx'
import { Check, Copy, FileText, Plus, Search, Sparkles, Tracker, UploadCloud, Users, X } from '../icons.jsx'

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


/** Connect Claude to trackers through the app's MCP endpoint. */
function UseWithClaude({ onClose }) {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState('')
  const [revoked, setRevoked] = useState(null)
  const url = `${location.origin}/mcp`
  const shown = key || '<your key>'
  const cli = `claude mcp add --transport http caracal-connect ${url} --header "Authorization: Bearer ${shown}"`
  const json = JSON.stringify({ mcpServers: { 'caracal-connect': { type: 'http', url, headers: { Authorization: `Bearer ${shown}` } } } }, null, 2)
  const make = async () => {
    setBusy(true); setError('')
    try { setKey((await api('/mcp/key', { method: 'POST' })).key); setRevoked(null) } catch (e) { setError(e.message) }
    setBusy(false)
  }
  const revoke = async () => {
    try { const r = await api('/mcp/keys', { method: 'DELETE' }); setRevoked(r.revoked); setKey('') } catch (e) { setError(e.message) }
  }
  const copy = async (what, text) => { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(''), 1500) }
  const Block = ({ id, text, always }) => (
    <div className="tk-code">
      <pre>{text}</pre>
      <button type="button" className="icon-btn" disabled={!key && !always} onClick={() => copy(id, text)} aria-label="Copy" title={key || always ? 'Copy' : 'Create a key first'}>
        {copied === id ? <Check size={18} /> : <Copy size={18} />}
      </button>
    </div>
  )
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="card modal tk-new tk-claude" onClick={(e) => e.stopPropagation()}>
        <div className="row between"><h3>Use trackers with Claude</h3><button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><X size={22} /></button></div>
        <p className="muted small">Claude can list, create, edit, share and delete your trackers, with the same access you have. Changes show up live in the app.</p>
        <h4 className="tk-sub">claude.ai and the Claude apps (Projects too)</h4>
        <ol className="tk-steps">
          <li>In Claude open <b>Settings → Connectors → Add custom connector</b>, name it Caracal Connect and paste:<Block id="url" text={url} always /></li>
          <li>Click <b>Connect</b>, sign in with your Connect email and password, then <b>Allow</b>. Turn it on in your project’s chats from the tools menu.</li>
        </ol>
        <h4 className="tk-sub">Claude Code, Claude Desktop config, Cursor (with a key)</h4>
        <ol className="tk-steps">
          <li>
            <b>Create a personal key</b>
            {key
              ? <p className="small warn-text">Copy it now. It isn’t shown again, and anyone with it can act as you.</p>
              : <button type="button" className="btn primary small" onClick={make} disabled={busy}>{busy ? 'Creating…' : 'Create key'}</button>}
          </li>
          <li><b>Claude Code</b>: run this in a terminal<Block id="cli" text={cli} /></li>
          <li><b>Other apps</b> (Claude Desktop, Cursor, …): add to the MCP config<Block id="json" text={json} /></li>
        </ol>
        <p className="muted small">Then ask, for example: “In Launch plan, mark every overdue task as Blocked and share it with priya@company.com as an editor.”</p>
        {error && <p className="error">{error}</p>}
        <div className="row between">
          <button type="button" className="btn ghost small" onClick={revoke}>Disconnect Claude everywhere</button>
          {revoked != null && <span className="small muted">{revoked} key{revoked === 1 ? '' : 's'} revoked</span>}
        </div>
      </div>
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
  const [claude, setClaude] = useState(false)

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
        <div className="row tk-head-actions">
          <button className="btn ghost" onClick={() => setClaude(true)}><Sparkles size={18} /> Use with Claude</button>
          <button className="btn primary" onClick={() => setCreating(true)}><Plus size={20} /> New tracker</button>
        </div>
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

      {claude && <UseWithClaude onClose={() => setClaude(false)} />}
      {creating && <NewTracker onClose={() => setCreating(false)} onCreated={(id) => nav(`/trackers/${id}`)} />}
    </div>
  )
}
