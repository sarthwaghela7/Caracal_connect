import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, getToken } from '../api.js'
import { useAuth } from '../App.jsx'
import { useChat } from '../meet/chat.jsx'
import { PeopleSearch } from './Chats.jsx'
import { Avatar } from '../components/Tile.jsx'
import { ago, ROLE_LABEL } from './Trackers.jsx'
import { COLORS, fmtDate, optionOf, textOf } from './trackerUtil.js'
import Analytics from './TrackerAnalytics.jsx'
import {
  Analytics as AnalyticsIcon, ArrowDown, ArrowLeft, ArrowUp, Check, ChevronLeft, ChevronRight, Download, InsertLeft, InsertRight, Link2, LogOut, MoreVertical,
  Palette, Pencil, Plus, RowAbove, Table, RowBelow, Search, Share, Trash, TypeCheckbox, TypeDate, TypeDropdown, TypeNumber, TypeText, Visibility, X,
} from '../icons.jsx'

// ---------- column types ----------
const TYPES = {
  text: { label: 'Text', icon: TypeText },
  number: { label: 'Number', icon: TypeNumber },
  date: { label: 'Date', icon: TypeDate },
  dropdown: { label: 'Dropdown', icon: TypeDropdown },
  checkbox: { label: 'Checkbox', icon: TypeCheckbox },
  link: { label: 'Link', icon: Link2 },
}
const ROW_H = 44
const NUM_W = 56
const newId = () => Math.random().toString(16).slice(2, 10).padEnd(8, '0')

const TRUTHY = new Set(['yes', 'y', 'true', '1', 'x', 'done', '✓', 'checked'])
/** Value for `col` from a typed / pasted string; undefined if it doesn't fit the type. */
function parseFor(col, s) {
  s = String(s ?? '').trim()
  if (!s) return null
  switch (col.type) {
    case 'number': { const n = Number(s.replace(/,/g, '')); return isFinite(n) ? n : undefined }
    case 'checkbox': return TRUTHY.has(s.toLowerCase())
    case 'date': {
      if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
      const d = new Date(s)
      return isNaN(d) ? undefined : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    }
    case 'dropdown': return col.options?.find((o) => o.label.toLowerCase() === s.toLowerCase())?.id
    case 'link': return /^[a-z]+:\/\//i.test(s) ? s : `https://${s}`
    default: return s
  }
}

// ---------- small building blocks ----------
function Chip({ opt }) {
  return opt ? <span className={`tk-chip c-${opt.color}`} title={opt.label}><span className="tk-chip-t">{opt.label}</span></span> : null
}

function CellView({ col, v, canEdit, onToggle }) {
  if (v === undefined || v === null || v === '') {
    return col.type === 'checkbox' ? <button className="tk-check" disabled={!canEdit} onClick={onToggle} aria-label="Not checked" /> : null
  }
  switch (col.type) {
    case 'dropdown': return <Chip opt={optionOf(col, v)} />
    case 'checkbox': return <button className={`tk-check ${v ? 'on' : ''}`} disabled={!canEdit} onClick={onToggle} aria-label={v ? 'Checked' : 'Not checked'}>{v && <Check size={16} />}</button>
    case 'number': return <span className="tk-text">{typeof v === 'number' ? v.toLocaleString(undefined, { maximumFractionDigits: 6 }) : v}</span>
    case 'date': return <span className="tk-text">{fmtDate(v)}</span>
    case 'link': {
      let label = String(v)
      try { const u = new URL(label); label = u.hostname.replace(/^www\./, '') + (u.pathname.length > 1 ? u.pathname : '') } catch {}
      return <a className="tk-text tk-link" href={v} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()}>{label}</a>
    }
    default: return <span className="tk-text" title={String(v).length > 30 ? String(v) : undefined}>{String(v)}</span>
  }
}

/** Popover pinned to an element's rect, kept inside the viewport. Closes on outside click / Escape. */
function Pop({ rect, onClose, children, className = '', width = 240 }) {
  const ref = useRef()
  const [style, setStyle] = useState({ visibility: 'hidden', top: 0, left: 0 })
  useLayoutEffect(() => {
    const h = ref.current.offsetHeight
    const vw = window.innerWidth, vh = window.innerHeight
    const left = Math.max(8, Math.min(rect.left, vw - width - 8))
    const below = rect.bottom + 4
    const top = below + h > vh - 8 && rect.top - h - 4 > 8 ? rect.top - h - 4 : Math.min(below, vh - h - 8)
    setStyle({ top: Math.max(8, top), left, width })
  }, [rect, width])
  useEffect(() => {
    const down = (e) => ref.current && !ref.current.contains(e.target) && onClose()
    const key = (e) => e.key === 'Escape' && (e.stopPropagation(), onClose())
    document.addEventListener('mousedown', down); document.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key, true) }
  }, [onClose])
  return <div ref={ref} className={`tk-pop ${className}`} style={style} role="menu">{children}</div>
}

function DropdownPicker({ col, value, canEdit, onPick, onCreate, onEditOptions }) {
  const [q, setQ] = useState('')
  const term = q.trim().toLowerCase()
  const opts = (col.options || []).filter((o) => o.label.toLowerCase().includes(term))
  const exact = (col.options || []).some((o) => o.label.toLowerCase() === term)
  return (
    <>
      <input className="tk-pop-search" autoFocus placeholder={canEdit ? 'Search or add an option' : 'Search'} value={q} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          e.preventDefault()
          if (opts[0]) onPick(opts[0].id)
          else if (term && canEdit) onCreate(q.trim())
        }} />
      <div className="tk-pop-list">
        {opts.map((o) => (
          <button key={o.id} className={o.id === value ? 'on' : ''} onClick={() => onPick(o.id)}><Chip opt={o} />{o.id === value && <Check size={18} />}</button>
        ))}
        {term && !exact && canEdit && <button onClick={() => onCreate(q.trim())}><Plus size={18} /> Add “{q.trim()}”</button>}
        {!opts.length && !(term && canEdit) && <p className="muted small tk-pop-empty">No options</p>}
      </div>
      <div className="tk-pop-foot">
        {value && <button onClick={() => onPick(null)}><X size={18} /> Clear</button>}
        {canEdit && <button onClick={onEditOptions}><Palette size={18} /> Edit options</button>}
      </div>
    </>
  )
}

function OptionsModal({ col, onClose, onSave }) {
  const [opts, setOpts] = useState(() => (col.options || []).map((o) => ({ ...o })))
  const [colorFor, setColorFor] = useState(null)
  const set = (i, patch) => setOpts((os) => os.map((o, j) => (j === i ? { ...o, ...patch } : o)))
  const move = (i, d) => setOpts((os) => { const n = [...os]; const [x] = n.splice(i, 1); n.splice(i + d, 0, x); return n })
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="card modal tk-opts" onClick={(e) => e.stopPropagation()}>
        <div className="row between"><h3>Options for “{col.name}”</h3><button className="icon-btn" aria-label="Close" onClick={onClose}><X size={22} /></button></div>
        <div className="tk-opts-list">
          {opts.map((o, i) => (
            <div key={o.id} className="tk-opt-row">
              <div className="tk-opt-move">
                <button className="icon-btn sm" disabled={i === 0} aria-label="Move up" onClick={() => move(i, -1)}><ArrowUp size={16} /></button>
                <button className="icon-btn sm" disabled={i === opts.length - 1} aria-label="Move down" onClick={() => move(i, 1)}><ArrowDown size={16} /></button>
              </div>
              <button className={`tk-swatch c-${o.color}`} aria-label="Colour" onClick={() => setColorFor(colorFor === i ? null : i)} />
              <input value={o.label} maxLength={60} onChange={(e) => set(i, { label: e.target.value })} aria-label="Option name" />
              <button className="icon-btn" aria-label="Delete option" onClick={() => setOpts((os) => os.filter((_, j) => j !== i))}><Trash size={18} /></button>
              {colorFor === i && (
                <div className="tk-swatches">
                  {COLORS.map((c) => <button key={c} className={`tk-swatch c-${c} ${o.color === c ? 'on' : ''}`} aria-label={c} onClick={() => { set(i, { color: c }); setColorFor(null) }} />)}
                </div>
              )}
            </div>
          ))}
          {!opts.length && <p className="muted small">No options yet.</p>}
        </div>
        <button className="btn ghost small tk-opts-add" onClick={() => setOpts((os) => [...os, { id: newId(), label: `Option ${os.length + 1}`, color: COLORS[(os.length + 1) % COLORS.length] }])}><Plus size={18} /> Add option</button>
        <p className="muted small">Deleting an option clears it from the cells that use it.</p>
        <div className="row end">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={() => onSave(opts.filter((o) => o.label.trim()))}>Save</button>
        </div>
      </div>
    </div>
  )
}

function ShareModal({ t, me, onClose, onLeave, setMembers }) {
  const owner = t.role === 'owner'
  const [selected, setSelected] = useState([])
  const [role, setRole] = useState('edit')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (f) => { setError(''); setBusy(true); try { setMembers(await f()) } catch (e) { setError(e.message) } setBusy(false) }
  const add = () => run(async () => { const m = await api(`/trackers/${t.id}/members`, { method: 'POST', body: { user_ids: selected.map((u) => u.id), role } }); setSelected([]); return m })
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="card modal tk-share" onClick={(e) => e.stopPropagation()}>
        <div className="row between"><h3>{owner ? `Share “${t.title}”` : 'People with access'}</h3><button className="icon-btn" aria-label="Close" onClick={onClose}><X size={22} /></button></div>
        {owner && (
          <div className="tk-share-add">
            <PeopleSearch multi exclude={t.members.map((m) => m.id)} selected={selected}
              onToggle={(u) => setSelected((s) => (s.some((x) => x.id === u.id) ? s.filter((x) => x.id !== u.id) : [...s, u]))} />
            {selected.length > 0 && (
              <div className="row end tk-share-actions">
                <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Access">
                  <option value="edit">Can edit</option><option value="view">View only</option>
                </select>
                <button className="btn primary small" disabled={busy} onClick={add}>Add {selected.length} {selected.length === 1 ? 'person' : 'people'}</button>
              </div>
            )}
          </div>
        )}
        <div className="tk-share-list">
          <div className="section-title">{t.members.length} with access</div>
          {t.members.map((m) => (
            <div key={m.id} className="tk-member">
              <Avatar id={m.id} name={m.name} size="md" />
              <div className="grow ellipsis"><b className="ellipsis">{m.name}{m.id === me ? ' (you)' : ''}</b><div className="muted small ellipsis">{m.email}</div></div>
              {owner && m.role !== 'owner' ? (
                <>
                  <select value={m.role} disabled={busy} aria-label={`Access for ${m.name}`}
                    onChange={(e) => run(() => api(`/trackers/${t.id}/members/${m.id}`, { method: 'PATCH', body: { role: e.target.value } }))}>
                    <option value="edit">Can edit</option><option value="view">View only</option>
                  </select>
                  <button className="icon-btn" aria-label={`Remove ${m.name}`} disabled={busy}
                    onClick={() => run(() => api(`/trackers/${t.id}/members/${m.id}`, { method: 'DELETE' }))}><X size={18} /></button>
                </>
              ) : <span className={`tk-role ${m.role}`}>{ROLE_LABEL[m.role]}</span>}
            </div>
          ))}
        </div>
        {error && <p className="error">{error}</p>}
        {!owner && <div className="row end"><button className="btn ghost danger" onClick={onLeave}><LogOut size={18} /> Leave tracker</button></div>}
      </div>
    </div>
  )
}

// ---------- the page ----------
export default function Tracker() {
  const { id } = useParams()
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const view = params.get('view') === 'analytics' ? 'analytics' : 'track'
  const setView = (v) => { setPop(null); setEditing(null); setParams(v === 'analytics' ? { view: v } : {}, { replace: true }) }
  const { user } = useAuth()
  const { subscribe } = useChat()
  const [t, setT] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState(null) // { col, dir: 1 | -1 }
  const [sel, setSel] = useState(null) // { r: rowId, c: colId }
  const [editing, setEditing] = useState(null) // { r, c, init }
  const [pop, setPop] = useState(null) // { kind: 'col' | 'row' | 'dropdown' | 'more', ... , rect }
  const [renaming, setRenaming] = useState(null)
  const [optionsFor, setOptionsFor] = useState(null)
  const [sharing, setSharing] = useState(false)
  const [toast, setToast] = useState('')
  const [scroll, setScroll] = useState({ top: 0, h: 800 })
  const grid = useRef()
  const toastTimer = useRef()

  const say = useCallback((m) => { setToast(m); clearTimeout(toastTimer.current); toastTimer.current = setTimeout(() => setToast(''), 3500) }, [])
  const load = useCallback(() => api(`/trackers/${id}`).then((d) => { setT(d); setLoadError('') }).catch((e) => setLoadError(e.message)), [id])
  useEffect(() => { setT(null); load() }, [load])
  useEffect(() => { const v = () => document.visibilityState === 'visible' && load(); document.addEventListener('visibilitychange', v); return () => document.removeEventListener('visibilitychange', v) }, [load])
  useEffect(() => { if (t) document.title = `${t.title} · Trackers` }, [t?.title])

  const canEdit = t && t.role !== 'view'
  const fail = useCallback((e) => { say(e.message || 'Something went wrong'); load() }, [say, load])

  // live updates from other people (and this user's other tabs)
  useEffect(() => subscribe((m) => {
    if (m.tracker_id !== id) return
    if (/^tracker_(cells|cells_bulk|row|row_deleted|meta)$/.test(m.type)) setT((t) => t && { ...t, updated_at: Date.now() / 1000 })
    const mergeCells = (rows, rid, cells) => rows.map((r) => {
      if (r.id !== rid) return r
      const n = { ...r.cells }
      for (const [k, v] of Object.entries(cells)) { if (v === null || v === '') delete n[k]; else n[k] = v }
      return { ...r, cells: n }
    })
    if (m.type === 'tracker_cells') setT((t) => t && { ...t, rows: mergeCells(t.rows, m.row_id, m.cells) })
    else if (m.type === 'tracker_cells_bulk') setT((t) => t && { ...t, rows: m.updates.reduce((rows, u) => mergeCells(rows, u.row_id, u.cells), t.rows) })
    else if (m.type === 'tracker_row') setT((t) => t && (t.rows.some((r) => r.id === m.row.id) ? t : { ...t, rows: [...t.rows, m.row].sort((a, b) => a.pos - b.pos || a.id - b.id) }))
    else if (m.type === 'tracker_row_deleted') setT((t) => t && { ...t, rows: t.rows.filter((r) => r.id !== m.row_id) })
    else if (m.type === 'tracker_meta') setT((t) => t && { ...t, title: m.title, columns: m.columns })
    else if (m.type === 'tracker_members') {
      const mine = m.members.find((x) => x.id === user.id)
      setT((t) => t && { ...t, members: m.members, role: mine?.role || t.role })
    } else if (m.type === 'tracker_gone') {
      setLoadError(m.reason === 'deleted' ? 'This tracker was deleted by its owner.' : 'You no longer have access to this tracker.')
      setT(null)
    }
  }), [subscribe, id, user.id])

  // ----- derived rows: search + sort (view only, not saved) -----
  const cols = t?.columns || []
  const rows = useMemo(() => {
    if (!t) return []
    let rs = t.rows
    const term = q.trim().toLowerCase()
    if (term) rs = rs.filter((r) => cols.some((c) => textOf(c, r.cells[c.id]).toLowerCase().includes(term)))
    if (sort) {
      const c = cols.find((x) => x.id === sort.col)
      if (c) {
        const key = (r) => {
          const v = r.cells[c.id]
          if (c.type === 'number') return typeof v === 'number' ? v : null
          if (c.type === 'checkbox') return v ? 1 : 0
          if (c.type === 'dropdown') { const i = (c.options || []).findIndex((o) => o.id === v); return i < 0 ? null : i }
          return v === undefined || v === null || v === '' ? null : String(v).toLowerCase()
        }
        rs = [...rs].sort((a, b) => {
          const x = key(a), y = key(b)
          if (x === null && y === null) return 0
          if (x === null) return 1
          if (y === null) return -1
          return (x < y ? -1 : x > y ? 1 : 0) * sort.dir
        })
      }
    }
    return rs
  }, [t, q, sort, cols])

  // ----- mutations (optimistic, then saved) -----
  const patchLocalCells = (rid, cells) => setT((t) => ({
    ...t, rows: t.rows.map((r) => {
      if (r.id !== rid) return r
      const n = { ...r.cells }
      for (const [k, v] of Object.entries(cells)) { if (v === null || v === undefined || v === '') delete n[k]; else n[k] = v }
      return { ...r, cells: n }
    }),
  }))
  const setCell = (rid, cid, value) => {
    patchLocalCells(rid, { [cid]: value })
    api(`/trackers/${id}/rows/${rid}`, { method: 'PATCH', body: { cells: { [cid]: value ?? null } } }).catch(fail)
  }
  const bulk = (updates) => {
    if (!updates.length) return
    updates.forEach((u) => patchLocalCells(u.row_id, u.cells))
    api(`/trackers/${id}/cells`, { method: 'PATCH', body: { updates } }).catch(fail)
  }
  const saveColumns = (columns) => {
    setT((t) => ({ ...t, columns }))
    return api(`/trackers/${id}`, { method: 'PATCH', body: { columns } }).then((r) => setT((t) => ({ ...t, columns: r.columns }))).catch(fail)
  }
  const saveTitle = (title) => {
    if (!title.trim() || title === t.title) return
    setT((t) => ({ ...t, title }))
    api(`/trackers/${id}`, { method: 'PATCH', body: { title } }).catch(fail)
  }
  const addRow = async (where = {}, cells = {}) => {
    try {
      const row = await api(`/trackers/${id}/rows`, { method: 'POST', body: { ...where, cells } })
      setT((t) => (t.rows.some((r) => r.id === row.id) ? t : { ...t, rows: [...t.rows, row].sort((a, b) => a.pos - b.pos || a.id - b.id) }))
      return row
    } catch (e) { fail(e) }
  }
  const deleteRow = (rid) => {
    const r = t.rows.find((x) => x.id === rid)
    if (r && Object.keys(r.cells).length && !confirm('Delete this row?')) return
    setT((t) => ({ ...t, rows: t.rows.filter((x) => x.id !== rid) }))
    api(`/trackers/${id}/rows/${rid}`, { method: 'DELETE' }).catch(fail)
  }

  // ----- column operations -----
  const insertColumn = (at) => {
    const col = { id: newId(), name: 'New column', type: 'text', width: 180 }
    const n = [...cols]; n.splice(at, 0, col)
    saveColumns(n); setRenaming(col.id)
  }
  const moveColumn = (cid, d) => {
    const i = cols.findIndex((c) => c.id === cid)
    const n = [...cols]; const [x] = n.splice(i, 1); n.splice(i + d, 0, x)
    saveColumns(n)
  }
  const deleteColumn = (cid) => {
    const c = cols.find((x) => x.id === cid)
    if (!confirm(`Delete the column “${c.name}” and everything in it?`)) return
    saveColumns(cols.filter((x) => x.id !== cid))
    if (sort?.col === cid) setSort(null)
  }
  const changeType = async (cid, type) => {
    const old = cols.find((c) => c.id === cid)
    if (old.type === type) return
    const next = { ...old, type }
    delete next.options
    // dates convert from the stored yyyy-mm-dd value, everything else from what the cell shows
    const texts = t.rows.map((r) => [r.id, old.type === 'date' && type !== 'text' ? String(r.cells[cid] ?? '') : textOf(old, r.cells[cid])])
    if (type === 'dropdown') {
      const labels = [...new Set(texts.map(([, s]) => s.trim()).filter(Boolean))].slice(0, 60)
      next.options = labels.map((label, i) => ({ id: newId(), label: label.slice(0, 60), color: COLORS[(i + 1) % COLORS.length] }))
      if (!next.options.length) next.options = [{ id: newId(), label: 'Option 1', color: 'blue' }, { id: newId(), label: 'Option 2', color: 'green' }]
    }
    if (type === 'checkbox') next.width = Math.min(old.width, 120)
    const updates = []
    for (const [rid, s] of texts) {
      const before = t.rows.find((r) => r.id === rid).cells[cid]
      let v = s ? parseFor(next, s) : null
      if (v === undefined) v = null // doesn't fit the new type: cleared (after asking)
      if (v !== before && !(v === null && (before === undefined || before === null))) updates.push({ row_id: rid, cells: { [cid]: v } })
    }
    const lost = updates.filter((u, i) => u.cells[cid] === null && texts.find(([rid]) => rid === u.row_id)[1]).length
    if (lost && !confirm(`${lost} cell${lost === 1 ? '' : 's'} can't be shown as ${TYPES[type].label.toLowerCase()} and will be cleared. Continue?`)) return
    await saveColumns(cols.map((c) => (c.id === cid ? next : c)))
    bulk(updates)
  }
  const saveOptions = (cid, options) => {
    const keep = new Set(options.map((o) => o.id))
    saveColumns(cols.map((c) => (c.id === cid ? { ...c, options } : c)))
    bulk(t.rows.filter((r) => r.cells[cid] && !keep.has(r.cells[cid])).map((r) => ({ row_id: r.id, cells: { [cid]: null } })))
    setOptionsFor(null)
  }
  const addOption = async (cid, label, rid) => {
    const c = cols.find((x) => x.id === cid)
    const opt = { id: newId(), label: label.slice(0, 60), color: COLORS[((c.options || []).length + 1) % COLORS.length] }
    await saveColumns(cols.map((x) => (x.id === cid ? { ...x, options: [...(x.options || []), opt] } : x)))
    if (rid != null) setCell(rid, cid, opt.id)
  }

  // ----- column resize -----
  const startResize = (e, cid) => {
    e.preventDefault(); e.stopPropagation()
    const x0 = e.clientX, w0 = cols.find((c) => c.id === cid).width
    let w = w0
    const mv = (ev) => { w = Math.max(70, Math.min(800, w0 + ev.clientX - x0)); setT((t) => ({ ...t, columns: t.columns.map((c) => (c.id === cid ? { ...c, width: w } : c)) })) }
    const up = () => {
      document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up)
      if (canEdit && w !== w0) saveColumns(t.columns.map((c) => (c.id === cid ? { ...c, width: w } : c)))
    }
    document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up)
  }

  // ----- selection + keyboard -----
  const rowIdx = sel ? rows.findIndex((r) => r.id === sel.r) : -1
  const colIdx = sel ? cols.findIndex((c) => c.id === sel.c) : -1
  const moveSel = (dr, dc) => {
    if (!rows.length || !cols.length) return
    const r = Math.max(0, Math.min(rows.length - 1, (rowIdx < 0 ? 0 : rowIdx) + dr))
    const c = Math.max(0, Math.min(cols.length - 1, (colIdx < 0 ? 0 : colIdx) + dc))
    setSel({ r: rows[r].id, c: cols[c].id })
  }
  useEffect(() => {
    if (!sel || editing) return
    const el = grid.current?.querySelector(`[data-cell="${sel.r}:${sel.c}"]`)
    if (!el) return
    const g = grid.current, er = el.getBoundingClientRect(), gr = g.getBoundingClientRect()
    if (er.top < gr.top + ROW_H) g.scrollTop -= gr.top + ROW_H - er.top
    else if (er.bottom > gr.bottom) g.scrollTop += er.bottom - gr.bottom
    if (er.left < gr.left + NUM_W) g.scrollLeft -= gr.left + NUM_W - er.left
    else if (er.right > gr.right) g.scrollLeft += er.right - gr.right
  }, [sel, editing])

  const openDropdown = (rid, cid) => {
    const el = grid.current?.querySelector(`[data-cell="${rid}:${cid}"]`)
    if (el) setPop({ kind: 'dropdown', r: rid, c: cid, rect: el.getBoundingClientRect() })
  }
  const activate = (rid, cid, init) => {
    const c = cols.find((x) => x.id === cid)
    if (!canEdit || !c) return
    if (c.type === 'checkbox') return setCell(rid, cid, !t.rows.find((r) => r.id === rid).cells[cid])
    if (c.type === 'dropdown') return openDropdown(rid, cid)
    setEditing({ r: rid, c: cid, init })
  }

  const onKey = (e) => {
    if (editing || pop || e.target.closest?.('input, select, textarea') || !sel) return
    const k = e.key
    if (k === 'ArrowUp') { e.preventDefault(); moveSel(-1, 0) }
    else if (k === 'ArrowDown') { e.preventDefault(); moveSel(1, 0) }
    else if (k === 'ArrowLeft') { e.preventDefault(); moveSel(0, -1) }
    else if (k === 'ArrowRight' || k === 'Tab') { e.preventDefault(); moveSel(0, e.shiftKey && k === 'Tab' ? -1 : 1) }
    else if (k === 'Enter' || k === 'F2' || k === ' ') { e.preventDefault(); activate(sel.r, sel.c) }
    else if ((k === 'Backspace' || k === 'Delete') && canEdit) { e.preventDefault(); setCell(sel.r, sel.c, null) }
    else if (k === 'Escape') setSel(null)
    else if ((e.metaKey || e.ctrlKey) && k.toLowerCase() === 'c') {
      const c = cols.find((x) => x.id === sel.c), r = t.rows.find((x) => x.id === sel.r)
      if (c && r) navigator.clipboard?.writeText(textOf(c, r.cells[c.id]))
    } else if (k.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && canEdit) {
      const c = cols.find((x) => x.id === sel.c)
      if (['text', 'number', 'link'].includes(c?.type)) { e.preventDefault(); setEditing({ r: sel.r, c: sel.c, init: k }) }
      else if (c?.type === 'dropdown') openDropdown(sel.r, sel.c)
    }
  }

  // paste a block copied from Excel / Sheets, starting at the selected cell
  const onPaste = async (e) => {
    if (!canEdit || !sel || editing || e.target.closest?.('input, textarea')) return
    const text = e.clipboardData.getData('text/plain')
    if (!text) return
    e.preventDefault()
    const lines = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((l) => l.split('\t'))
    const r0 = Math.max(0, rowIdx), c0 = Math.max(0, colIdx)
    const updates = [], extra = []
    let skipped = 0
    lines.forEach((cellsIn, i) => {
      const cells = {}
      cellsIn.forEach((s, j) => {
        const c = cols[c0 + j]
        if (!c) return
        const v = parseFor(c, s)
        if (v === undefined) skipped++
        else cells[c.id] = v
      })
      if (rows[r0 + i]) updates.push({ row_id: rows[r0 + i].id, cells })
      else extra.push(cells)
    })
    bulk(updates)
    let last = rows[rows.length - 1]?.id
    for (const cells of extra) { const r = await addRow(last != null ? { after: last } : {}, cells); last = r?.id ?? last }
    say(`Pasted ${lines.length} row${lines.length === 1 ? '' : 's'}${skipped ? ` · ${skipped} value${skipped === 1 ? '' : 's'} didn't fit the column type` : ''}`)
  }

  // ----- virtual rows (only what's on screen is rendered) -----
  const onScroll = (e) => { setScroll({ top: e.currentTarget.scrollTop, h: e.currentTarget.clientHeight }); if (pop) setPop(null) }
  useEffect(() => {
    const g = grid.current
    if (!g) return
    const ro = new ResizeObserver(() => setScroll((s) => ({ ...s, h: g.clientHeight })))
    ro.observe(g); return () => ro.disconnect()
  }, [t != null, view])
  const first = Math.max(0, Math.floor(scroll.top / ROW_H) - 8)
  const last = Math.min(rows.length, first + Math.ceil(scroll.h / ROW_H) + 16)
  const visible = rows.slice(first, last)

  if (loadError) return (
    <div className="tk-page"><div className="tk-empty"><b>{loadError}</b><button className="btn" onClick={() => nav('/trackers')}><ArrowLeft size={18} /> All trackers</button></div></div>
  )
  if (!t) return <div className="tk-page"><p className="muted tk-loading">Loading…</p></div>

  const totalW = NUM_W + cols.reduce((n, c) => n + c.width, 0) + (canEdit ? 56 : 0)
  const popCol = pop?.c && cols.find((c) => c.id === pop.c)
  const exportUrl = `/api/trackers/${id}/export?token=${encodeURIComponent(getToken())}`

  return (
    <div className="tk-page">
      <header className="tk-bar">
        <button className="icon-btn" aria-label="All trackers" data-tip="All trackers" onClick={() => nav('/trackers')}><ArrowLeft size={22} /></button>
        <div className="tk-title">
          {canEdit
            ? <input key={t.title} defaultValue={t.title} maxLength={120} aria-label="Tracker name" onBlur={(e) => saveTitle(e.target.value.trim())} onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} />
            : <h1 className="ellipsis">{t.title}</h1>}
          <span className="muted small">{t.rows.length} row{t.rows.length === 1 ? '' : 's'} · edited {ago(t.updated_at)}{!canEdit && <> · <Visibility size={14} /> View only</>}</span>
        </div>
        <div className="tk-seg tk-view" role="tablist" aria-label="View">
          <button role="tab" aria-selected={view === 'track'} className={view === 'track' ? 'on' : ''} onClick={() => setView('track')}><Table size={18} /> Track</button>
          <button role="tab" aria-selected={view === 'analytics'} className={view === 'analytics' ? 'on' : ''} onClick={() => setView('analytics')}><AnalyticsIcon size={18} /> Analytics</button>
        </div>
        {view === 'track' && <label className="tk-search"><Search size={18} /><input placeholder="Search in tracker" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search in tracker" />{q && <button className="icon-btn sm" aria-label="Clear search" onClick={() => setQ('')}><X size={16} /></button>}</label>}
        <div className="tk-avatars" onClick={() => setSharing(true)} role="button" tabIndex={0} aria-label="People with access">
          {t.members.slice(0, 4).map((m) => <Avatar key={m.id} id={m.id} name={m.name} />)}
          {t.members.length > 4 && <span className="avatar sm tk-more">+{t.members.length - 4}</span>}
        </div>
        <button className="btn primary small tk-share-btn" onClick={() => setSharing(true)} aria-label={t.role === 'owner' ? 'Share' : 'People'}><Share size={18} /><span className="lbl">{t.role === 'owner' ? 'Share' : 'People'}</span></button>
        <button className="icon-btn" aria-label="More" onClick={(e) => setPop({ kind: 'more', rect: e.currentTarget.getBoundingClientRect() })}><MoreVertical size={22} /></button>
      </header>
      {view === 'track' && sort && (
        <div className="tk-sortbar">Sorted by <b>{cols.find((c) => c.id === sort.col)?.name}</b> ({sort.dir > 0 ? 'A → Z' : 'Z → A'}) for you only
          <button className="btn ghost small" onClick={() => setSort(null)}>Clear sort</button></div>
      )}

      {view === 'analytics' ? <Analytics t={t} /> : (
      <div className="tk-grid-wrap" ref={grid} tabIndex={0} onKeyDown={onKey} onPaste={onPaste} onScroll={onScroll}>
        <table className="tk-table" style={{ width: totalW }}>
          <colgroup>
            <col style={{ width: NUM_W }} />
            {cols.map((c) => <col key={c.id} style={{ width: c.width }} />)}
            {canEdit && <col style={{ width: 56 }} />}
          </colgroup>
          <thead>
            <tr>
              <th className="tk-num tk-corner">#</th>
              {cols.map((c, i) => {
                const Icon = TYPES[c.type].icon
                return (
                  <th key={c.id} className={pop?.kind === 'col' && pop.c === c.id ? 'open' : ''}>
                    {renaming === c.id ? (
                      <input className="tk-rename" autoFocus defaultValue={c.name} maxLength={80}
                        onFocus={(e) => e.target.select()}
                        onBlur={(e) => { const name = e.target.value.trim(); setRenaming(null); if (name && name !== c.name) saveColumns(cols.map((x) => (x.id === c.id ? { ...x, name } : x))) }}
                        onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { e.target.value = c.name; e.target.blur() } }} />
                    ) : (
                      <button className="tk-th" onClick={(e) => setPop({ kind: 'col', c: c.id, i, rect: e.currentTarget.getBoundingClientRect() })}
                        onDoubleClick={() => canEdit && setRenaming(c.id)}>
                        <Icon size={16} /><span className="ellipsis">{c.name}</span>
                        {sort?.col === c.id && (sort.dir > 0 ? <ArrowUp size={14} /> : <ArrowDown size={14} />)}
                      </button>
                    )}
                    <span className="tk-resize" onPointerDown={(e) => startResize(e, c.id)} aria-hidden="true" />
                  </th>
                )
              })}
              {canEdit && <th className="tk-addcol"><button className="icon-btn sm" aria-label="Add column" data-tip="Add column" onClick={() => insertColumn(cols.length)}><Plus size={18} /></button></th>}
            </tr>
          </thead>
          <tbody>
            {first > 0 && <tr style={{ height: first * ROW_H }} aria-hidden="true"><td colSpan={cols.length + 2} className="tk-spacer" /></tr>}
            {visible.map((r, k) => (
              <tr key={r.id} className={sel?.r === r.id ? 'sel-row' : ''}>
                <td className="tk-num">
                  <span className="tk-num-n">{first + k + 1}</span>
                  {canEdit && <button className="tk-num-btn" aria-label="Row options" onClick={(e) => setPop({ kind: 'row', r: r.id, rect: e.currentTarget.getBoundingClientRect() })}><MoreVertical size={18} /></button>}
                </td>
                {cols.map((c) => {
                  const isSel = sel?.r === r.id && sel?.c === c.id
                  const isEd = editing?.r === r.id && editing?.c === c.id
                  return (
                    <td key={c.id} data-cell={`${r.id}:${c.id}`} className={`tk-cell t-${c.type} ${isSel ? 'sel' : ''} ${isEd ? 'editing' : ''}`}
                      onMouseDown={() => setSel({ r: r.id, c: c.id })}
                      onClick={() => { if (isSel && c.type === 'dropdown') activate(r.id, c.id) }}
                      onDoubleClick={() => c.type !== 'checkbox' && activate(r.id, c.id)}>
                      {isEd ? (
                        <CellEditor col={c} value={r.cells[c.id]} init={editing.init}
                          onDone={(v, move) => {
                            setEditing(null)
                            if (v !== undefined) {
                              const parsed = v === '' ? null : c.type === 'date' ? v : parseFor(c, v)
                              if (parsed === undefined) say(`“${v}” isn't a ${c.type === 'number' ? 'number' : 'valid value'}`)
                              else if (parsed !== (r.cells[c.id] ?? null)) setCell(r.id, c.id, parsed)
                            }
                            if (move) moveSel(move[0], move[1])
                            grid.current?.focus({ preventScroll: true })
                          }} />
                      ) : <CellView col={c} v={r.cells[c.id]} canEdit={canEdit} onToggle={(e) => { e.stopPropagation(); setSel({ r: r.id, c: c.id }); activate(r.id, c.id) }} />}
                    </td>
                  )
                })}
                {canEdit && <td className="tk-pad" />}
              </tr>
            ))}
            {last < rows.length && <tr style={{ height: (rows.length - last) * ROW_H }} aria-hidden="true"><td colSpan={cols.length + 2} className="tk-spacer" /></tr>}
            {canEdit && !q && (
              <tr className="tk-addrow"><td colSpan={cols.length + 2}>
                <button onClick={async () => { const r = await addRow(); if (r) setSel({ r: r.id, c: cols[0]?.id }) }}><Plus size={18} /> New row</button>
              </td></tr>
            )}
          </tbody>
        </table>
        {!rows.length && <p className="muted tk-norows">{q ? `Nothing matches “${q}”.` : canEdit ? 'No rows yet. Add one below.' : 'No rows yet.'}</p>}
      </div>
      )}

      {pop?.kind === 'col' && popCol && (
        <Pop rect={pop.rect} onClose={() => setPop(null)}>
          {canEdit && <button onClick={() => { setPop(null); setRenaming(popCol.id) }}><Pencil size={18} /> Rename</button>}
          {canEdit && (
            <div className="tk-pop-types">
              <div className="tk-pop-label">Column type</div>
              {Object.entries(TYPES).map(([k, v]) => (
                <button key={k} className={popCol.type === k ? 'on' : ''} onClick={() => { setPop(null); changeType(popCol.id, k) }}><v.icon size={18} /> {v.label}{popCol.type === k && <Check size={18} />}</button>
              ))}
            </div>
          )}
          {canEdit && popCol.type === 'dropdown' && <button onClick={() => { setPop(null); setOptionsFor(popCol.id) }}><Palette size={18} /> Edit options</button>}
          <hr />
          <button onClick={() => { setPop(null); setSort({ col: popCol.id, dir: 1 }) }}><ArrowUp size={18} /> Sort A → Z</button>
          <button onClick={() => { setPop(null); setSort({ col: popCol.id, dir: -1 }) }}><ArrowDown size={18} /> Sort Z → A</button>
          {canEdit && <>
            <hr />
            <button onClick={() => { setPop(null); insertColumn(pop.i) }}><InsertLeft size={18} /> Insert left</button>
            <button onClick={() => { setPop(null); insertColumn(pop.i + 1) }}><InsertRight size={18} /> Insert right</button>
            {pop.i > 0 && <button onClick={() => { setPop(null); moveColumn(popCol.id, -1) }}><ChevronLeft size={18} /> Move left</button>}
            {pop.i < cols.length - 1 && <button onClick={() => { setPop(null); moveColumn(popCol.id, 1) }}><ChevronRight size={18} /> Move right</button>}
            {cols.length > 1 && <button className="danger" onClick={() => { setPop(null); deleteColumn(popCol.id) }}><Trash size={18} /> Delete column</button>}
          </>}
        </Pop>
      )}

      {pop?.kind === 'row' && (
        <Pop rect={pop.rect} onClose={() => setPop(null)} width={200}>
          <button onClick={() => { setPop(null); addRow({ before: pop.r }) }}><RowAbove size={18} /> Insert above</button>
          <button onClick={() => { setPop(null); addRow({ after: pop.r }) }}><RowBelow size={18} /> Insert below</button>
          <button className="danger" onClick={() => { setPop(null); deleteRow(pop.r) }}><Trash size={18} /> Delete row</button>
        </Pop>
      )}

      {pop?.kind === 'dropdown' && popCol && (
        <Pop rect={pop.rect} onClose={() => { setPop(null); grid.current?.focus({ preventScroll: true }) }} className="tk-picker" width={Math.max(220, Math.min(320, pop.rect.width))}>
          <DropdownPicker col={popCol} value={t.rows.find((r) => r.id === pop.r)?.cells[popCol.id]} canEdit={canEdit}
            onPick={(v) => { setCell(pop.r, popCol.id, v); setPop(null); grid.current?.focus({ preventScroll: true }) }}
            onCreate={(label) => { addOption(popCol.id, label, pop.r); setPop(null) }}
            onEditOptions={() => { setPop(null); setOptionsFor(popCol.id) }} />
        </Pop>
      )}

      {pop?.kind === 'more' && (
        <Pop rect={pop.rect} onClose={() => setPop(null)} width={220}>
          <a href={exportUrl} download onClick={() => setPop(null)}><Download size={18} /> Download as Excel</a>
          {canEdit && <button onClick={() => { setPop(null); insertColumn(cols.length) }}><Plus size={18} /> Add column</button>}
          <hr />
          {t.role === 'owner'
            ? <button className="danger" onClick={async () => {
                setPop(null)
                if (!confirm(`Delete “${t.title}” for everyone? This can't be undone.`)) return
                try { await api(`/trackers/${id}`, { method: 'DELETE' }); nav('/trackers') } catch (e) { say(e.message) }
              }}><Trash size={18} /> Delete tracker</button>
            : <button className="danger" onClick={async () => {
                setPop(null)
                if (!confirm('Leave this tracker? You will lose access until someone adds you again.')) return
                try { await api(`/trackers/${id}/members/${user.id}`, { method: 'DELETE' }); nav('/trackers') } catch (e) { say(e.message) }
              }}><LogOut size={18} /> Leave tracker</button>}
        </Pop>
      )}

      {optionsFor && <OptionsModal col={cols.find((c) => c.id === optionsFor)} onClose={() => setOptionsFor(null)} onSave={(o) => saveOptions(optionsFor, o)} />}
      {sharing && <ShareModal t={t} me={user.id} onClose={() => setSharing(false)}
        setMembers={(members) => setT((t) => ({ ...t, members }))}
        onLeave={async () => { try { await api(`/trackers/${id}/members/${user.id}`, { method: 'DELETE' }); nav('/trackers') } catch (e) { say(e.message) } }} />}
      {toast && <div className="tk-toast" role="status">{toast}</div>}
    </div>
  )
}

/** In-cell editor for text, number, link and date. Enter saves and moves down, Tab moves right, Escape cancels. */
function CellEditor({ col, value, init, onDone }) {
  const start = init !== undefined ? init : col.type === 'number' && typeof value === 'number' ? String(value) : value ?? ''
  const [v, setV] = useState(start)
  const done = useRef(false)
  const finish = (val, move) => { if (done.current) return; done.current = true; onDone(val, move) }
  const ref = useRef()
  useEffect(() => {
    const el = ref.current
    el.focus()
    if (col.type === 'date') { try { el.showPicker?.() } catch {} }
    else if (init === undefined) el.select()
    else el.setSelectionRange(el.value.length, el.value.length)
  }, [])
  return (
    <input ref={ref} className="tk-editor" type={col.type === 'date' ? 'date' : 'text'} inputMode={col.type === 'number' ? 'decimal' : undefined}
      value={v} onChange={(e) => setV(e.target.value)}
      onBlur={() => finish(v)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); finish(v, [1, 0]) }
        else if (e.key === 'Tab') { e.preventDefault(); finish(v, [0, e.shiftKey ? -1 : 1]) }
        else if (e.key === 'Escape') { e.preventDefault(); finish(undefined) }
        e.stopPropagation()
      }} />
  )
}
