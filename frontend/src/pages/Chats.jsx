import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  ArrowDown, ArrowLeft, Check, CheckCheck, ChevronDown, ChevronRight, ChevronUp, Copy, Download, FileText,
  Image as ImageIcon, Info, LogOut, Paperclip, Pencil, Pin, PinOff, Search, SendHorizontal, UploadCloud,
  UserPlus, Users, Video, X, Star, SmilePlus, Photos, Reply, Mood, Block, Trash,
} from '../icons.jsx'
import { api, fileUrl, upload } from '../api.js'
import { useAuth } from '../App.jsx'
import { useChat } from '../meet/chat.jsx'
import { dayLabel, fileSize, shortDate, timeOf } from '../meet/format.js'
import { Avatar, GroupAvatar, colorFor } from '../components/Tile.jsx'
import { DoodleChat } from '../components/Doodles.jsx'
import FilePreview, { FileGlyph } from '../components/FilePreview.jsx'

const MAX_FILE = 25 * 1024 * 1024
const ROOM_LINK = /https?:\/\/[^\s]+\/room\/([a-z]{3}-[a-z]{4}-[a-z]{3})/

// ---------- helpers ----------
function useDebounced(value, ms = 250) {
  const [v, setV] = useState(value)
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t) }, [value, ms])
  return v
}

function Highlight({ text, term }) {
  if (!term || term.length < 2 || !text) return text || null
  const parts = text.split(new RegExp(`(${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig'))
  return parts.map((p, i) => (p.toLowerCase() === term.toLowerCase() ? <mark key={i}>{p}</mark> : p))
}

function RichText({ text, term }) {
  return text.split(/(https?:\/\/\S+)/g).map((part, i) =>
    /^https?:\/\//.test(part)
      ? <a key={i} href={part} target="_blank" rel="noreferrer">{part}</a>
      : <Fragment key={i}><Highlight text={part} term={term} /></Fragment>)
}

const isGroup = (c) => c?.kind === 'group'
const titleOf = (c) => (isGroup(c) ? c.title : c.other.name)

function ConvAvatar({ c, size = 'md' }) {
  if (isGroup(c)) return <span className="person-avatar"><GroupAvatar id={c.id} title={c.title} size={size} /></span>
  return <span className="person-avatar"><Avatar id={c.other.id} name={c.other.name} size={size} />{c.online && <i className="online-dot" />}</span>
}

function MemberAvatar({ m, size = 'md' }) {
  return <span className="person-avatar"><Avatar id={m.id} name={m.name} size={size} />{m.online && <i className="online-dot" />}</span>
}

function snippet(m) {
  if (!m) return ''
  if (m.deleted) return 'This message was deleted'
  if (m.kind === 'image') return m.text || 'Photo'
  if (m.kind === 'file') return m.file?.name || 'File'
  if (ROOM_LINK.test(m.text)) return 'Video meeting invite'
  return m.text
}

function Preview({ c, me }) {
  const m = c.last
  if (!m) return <span className="muted">{isGroup(c) ? 'No messages yet' : 'Say hello'}</span>
  if (m.kind === 'system') return <span className="preview">{m.text}</span>
  const mine = m.sender_id === me
  const who = mine ? '' : isGroup(c) ? `${(m.sender_name || '').split(' ')[0]}: ` : ''
  if (m.deleted) return <span className="preview deleted-text"><Block size={14} />{mine ? 'You deleted this message' : 'This message was deleted'}</span>
  const icon = m.kind === 'image' ? <ImageIcon size={14} /> : m.kind === 'file' ? <Paperclip size={14} /> : null
  return <span className="preview">{mine && (m.seen ? <CheckCheck size={16} className="tick read" /> : <Check size={16} className="tick" />)}{who}{icon}{icon && ' '}{snippet(m)}</span>
}

// ---------- people search (single pick or multi-select) ----------
export function PeopleSearch({ multi, exclude = [], selected = [], onToggle, onPick, autoFocus = true }) {
  const [q, setQ] = useState('')
  const dq = useDebounced(q.trim(), 200)
  const [results, setResults] = useState([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!dq) return setResults([])
    setLoading(true)
    api(`/users/search?q=${encodeURIComponent(dq)}`).then(setResults).catch(() => {}).finally(() => setLoading(false))
  }, [dq])

  const shown = results.filter((u) => !exclude.includes(u.id))
  const isSel = (u) => selected.some((s) => s.id === u.id)
  return (
    <>
      <div className="search-box"><Search size={18} />
        <input autoFocus={autoFocus} placeholder="Search by name or email" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {multi && selected.length > 0 && (
        <div className="chips">
          {selected.map((u) => (
            <span key={u.id} className="chip-person"><Avatar id={u.id} name={u.name} />{u.name.split(' ')[0]}
              <button onClick={() => onToggle(u)} aria-label={`Remove ${u.name}`}><X size={12} /></button></span>
          ))}
        </div>
      )}
      <div className="people-results">
        {!dq && <p className="muted small center-text">Find anyone with a Connect account by their name or email address.</p>}
        {dq && !loading && shown.length === 0 && <p className="muted small center-text">No one found for “{dq}”.</p>}
        {shown.map((u) => (
          <button key={u.id} className={`person-row ${multi && isSel(u) ? 'selected' : ''}`} onClick={() => (multi ? onToggle(u) : onPick(u))}>
            <Avatar id={u.id} name={u.name} size="md" />
            <div className="grow ellipsis"><div className="ellipsis person-name"><Highlight text={u.name} term={dq} /></div>
              <div className="muted small ellipsis"><Highlight text={u.email} term={dq} /></div></div>
            {multi ? <span className={`check ${isSel(u) ? 'on' : ''}`}>{isSel(u) && <Check size={14} />}</span> : <span className="btn small">Message</span>}
          </button>
        ))}
      </div>
    </>
  )
}

function Modal({ title, onClose, children, className = '' }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose()
    addEventListener('keydown', k); return () => removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className={`card modal ${className}`} onClick={(e) => e.stopPropagation()}>
        <div className="row between"><h2>{title}</h2><button className="icon-btn" onClick={onClose}><X size={20} /></button></div>
        {children}
      </div>
    </div>
  )
}

function NewGroup({ onClose, onCreated }) {
  const [title, setTitle] = useState('')
  const [selected, setSelected] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const toggle = (u) => setSelected((s) => (s.some((x) => x.id === u.id) ? s.filter((x) => x.id !== u.id) : [...s, u]))
  const create = async () => {
    setBusy(true); setError('')
    try { onCreated(await api('/groups', { method: 'POST', body: { title, member_ids: selected.map((u) => u.id) } })) }
    catch (e) { setError(e.message); setBusy(false) }
  }
  return (
    <Modal title="New group" onClose={onClose} className="add-people">
      <div className="group-name-row">
        <GroupAvatar id={title || 'new'} title={title || '?'} size="md" />
        <input autoFocus placeholder="Group name" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="section-title">Add people {selected.length > 0 && `(${selected.length})`}</div>
      <PeopleSearch multi selected={selected} onToggle={toggle} autoFocus={false} />
      {error && <p className="error small">{error}</p>}
      <div className="row end">
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!title.trim() || busy} onClick={create}>{busy ? 'Creating…' : 'Create group'}</button>
      </div>
    </Modal>
  )
}

function AddMembers({ conv, onClose }) {
  const [selected, setSelected] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const toggle = (u) => setSelected((s) => (s.some((x) => x.id === u.id) ? s.filter((x) => x.id !== u.id) : [...s, u]))
  const add = async () => {
    setBusy(true); setError('')
    try { await api(`/groups/${conv.id}/members`, { method: 'POST', body: { user_ids: selected.map((u) => u.id) } }); onClose() }
    catch (e) { setError(e.message); setBusy(false) }
  }
  return (
    <Modal title={`Add people to ${conv.title}`} onClose={onClose} className="add-people">
      <PeopleSearch multi exclude={conv.members.map((m) => m.id)} selected={selected} onToggle={toggle} />
      {error && <p className="error small">{error}</p>}
      <div className="row end">
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!selected.length || busy} onClick={add}>{busy ? 'Adding…' : `Add ${selected.length || ''}`}</button>
      </div>
    </Modal>
  )
}

// ---------- one message ----------
const EMOJI = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🎉', '👀']
// composer picker: the everyday set
const PICKER = ['😀', '😂', '🤣', '😊', '😍', '😘', '😎', '🤔', '😅', '😉', '🙂', '🙃', '😇', '🥳', '😴', '😢', '😭', '😡', '😱', '🤯',
  '👍', '👎', '👏', '🙌', '🙏', '💪', '👌', '✌️', '🤝', '👋', '❤️', '🧡', '💛', '💚', '💙', '💜', '🔥', '✨', '🎉', '✅',
  '☕', '🍕', '🎂', '⚽', '🚀', '💡', '📅', '📎', '📞', '💬']
const EDIT_WINDOW = 15 * 60

function quoteText(q) {
  if (!q) return ''
  if (q.deleted) return 'This message was deleted'
  if (q.kind === 'image') return q.text || 'Photo'
  if (q.kind === 'file') return q.file_name || 'File'
  if (ROOM_LINK.test(q.text)) return 'Video meeting invite'
  return q.text
}

function Quote({ q, uid, onClick, onClose }) {
  const name = q.sender_id === uid ? 'You' : q.sender_name
  return (
    <div className="quote" style={{ '--q': q.sender_id === uid ? 'var(--accent)' : colorFor(q.sender_id) }} onClick={onClick} role={onClick ? 'button' : undefined}>
      <b className="ellipsis">{name}</b>
      <span className="quote-text">{(q.kind === 'image' || q.kind === 'file') && !q.deleted && <Paperclip size={13} />}{quoteText(q)}</span>
      {onClose && <button className="icon-btn sm quote-x" onClick={onClose} aria-label="Cancel"><X size={16} /></button>}
    </div>
  )
}

function Message({ m, mine, uid, group, first, last, read, term, flash, onPreview, onJoin, onPin, onCopy, onReact, onStar, onReply, onEdit, onDelete, onJump }) {
  const [menu, setMenu] = useState(false)
  const [menuUp, setMenuUp] = useState(false)
  const row = useRef(null)
  const openMenu = () => {
    // open upwards when the bubble sits low in the chat, so the menu is never cut off
    const box = row.current?.closest('.messages-scroll')?.getBoundingClientRect()
    const b = row.current?.querySelector('.bubble')?.getBoundingClientRect()
    setMenuUp(!!(box && b && box.bottom - b.top < 360 && b.top - box.top > box.bottom - b.top))
    setMenu(true)
  }
  const touch = useRef(null)
  useEffect(() => {
    if (!menu) return
    const close = (e) => { if (!e.target.closest?.('.bubble-menu, .bubble-menu-btn')) setMenu(false) }
    const esc = (e) => e.key === 'Escape' && setMenu(false)
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc) }
  }, [menu])

  if (m.kind === 'system') {
    return <div data-mid={m.id} className="system-msg"><span>{m.text}</span></div>
  }
  const deleted = m.deleted
  const room = !deleted && m.kind === 'text' && m.text.match(ROOM_LINK)
  const canEdit = mine && !deleted && m.kind === 'text' && !room && Date.now() / 1000 - m.created_at < EDIT_WINDOW

  // touch: swipe right to reply, long-press for the menu
  const onTouchStart = (e) => {
    const t = e.touches[0]
    touch.current = { x: t.clientX, y: t.clientY, dx: 0, lock: null, timer: setTimeout(() => { touch.current && !touch.current.dx && openMenu() }, 480) }
  }
  const onTouchMove = (e) => {
    const s = touch.current; if (!s) return
    const t = e.touches[0]; const dx = t.clientX - s.x; const dy = t.clientY - s.y
    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) clearTimeout(s.timer)
    if (s.lock == null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) s.lock = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
    if (s.lock !== 'x' || deleted) return
    s.dx = Math.max(0, Math.min(dx, 80))
    row.current.style.setProperty('--swipe', `${s.dx}px`)
    row.current.classList.toggle('swipe-ready', s.dx > 56)
  }
  const onTouchEnd = () => {
    const s = touch.current; if (!s) return
    clearTimeout(s.timer)
    if (s.dx > 56) onReply(m)
    row.current.style.setProperty('--swipe', '0px'); row.current.classList.remove('swipe-ready')
    touch.current = null
  }

  const act = (fn) => () => { setMenu(false); fn() }
  return (
    <div ref={row} data-mid={m.id} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={onTouchEnd}
      onContextMenu={(e) => { if (matchMedia('(hover: none)').matches) e.preventDefault() }}
      className={`msg-row ${menu ? 'menu-open' : ''} ${mine ? 'mine' : ''} ${first ? 'first' : ''} ${last ? 'last' : ''} ${flash ? 'flash' : ''} ${group ? 'in-group' : ''}`}>
      <span className="swipe-reply" aria-hidden="true"><Reply size={18} /></span>
      {group && !mine && <span className="msg-avatar">{first && <Avatar id={m.sender_id} name={m.sender_name} />}</span>}
      <div className={`bubble kind-${deleted ? 'deleted' : m.kind} ${room ? 'kind-invite' : ''} ${first ? 'tail' : ''} ${m.reply ? 'has-quote' : ''}`}>
        {group && !mine && first && <div className="sender" style={{ color: colorFor(m.sender_id) }}>{m.sender_name}</div>}
        {m.reply && !deleted && <Quote q={m.reply} uid={uid} onClick={() => onJump(m.reply.id)} />}
        {deleted ? (
          <div className="text deleted-text"><Block size={15} />{mine ? 'You deleted this message' : 'This message was deleted'}</div>
        ) : <>
          {m.kind === 'image' && (
            <button className="img-btn" onClick={() => onPreview(m)} aria-label={`Preview ${m.file.name}`}><img src={fileUrl(m.file.id)} alt={m.file.name} loading="lazy" /></button>
          )}
          {m.kind === 'file' && (
            <div className="file-card">
              <button className="file-open" onClick={() => onPreview(m)} aria-label={`Preview ${m.file.name}`}>
                <span className="file-icon"><FileGlyph file={m.file} size={20} /></span>
                <span className="grow ellipsis"><span className="ellipsis file-name"><Highlight text={m.file.name} term={term} /></span>
                  <span className="small file-meta">{fileSize(m.file.size)} · {m.file.name.split('.').pop()?.toUpperCase()}</span></span>
              </button>
              <a className="icon-btn file-dl" href={fileUrl(m.file.id, true)} download={m.file.name} title="Download" aria-label={`Download ${m.file.name}`}><Download size={18} /></a>
            </div>
          )}
          {room ? (
            <div className="invite">
              <span className="file-icon"><Video size={20} /></span>
              <div className="grow"><b>Video meeting</b><div className="small file-meta">{room[1]}</div></div>
              <button className="btn small primary" onClick={() => onJoin(room[1])}>Join</button>
            </div>
          ) : m.text && <div className="text"><RichText text={m.text} term={term} /></div>}
        </>}
        <span className="meta">
          {m.starred && <Star size={11} className="star-mark" />}{m.pinned_at && <Pin size={11} className="pin-mark" />}
          {m.edited_at && !deleted && <span className="edited">Edited</span>}
          {timeOf(m.created_at)}{mine && !deleted && (read ? <CheckCheck size={15} className="read" /> : <Check size={15} />)}
        </span>
        {m.reactions?.length > 0 && (
          <div className="reacts">
            {m.reactions.map((r) => (
              <button key={r.emoji} className={`react ${r.user_ids.includes(uid) ? 'me' : ''}`} onClick={() => onReact(m, r.emoji)}
                title={r.user_ids.includes(uid) ? 'Tap to remove your reaction' : 'React'}>
                <span>{r.emoji}</span>{r.user_ids.length > 1 && <b>{r.user_ids.length}</b>}
              </button>
            ))}
          </div>
        )}
        <button className="bubble-menu-btn" onClick={() => (menu ? setMenu(false) : openMenu())} aria-label="Message options" aria-expanded={menu}><ChevronDown size={18} /></button>
        {menu && (
          <div className={`bubble-menu ${menuUp ? 'up' : ''}`} role="menu">
            {!deleted && (
              <div className="bm-react">
                {EMOJI.slice(0, 6).map((e) => {
                  const on = m.reactions?.some((r) => r.emoji === e && r.user_ids.includes(uid))
                  return <button key={e} className={on ? 'on' : ''} onClick={act(() => onReact(m, e))}>{e}</button>
                })}
              </div>
            )}
            {!deleted && <button role="menuitem" onClick={act(() => onReply(m))}><Reply size={18} />Reply</button>}
            {!deleted && m.text && <button role="menuitem" onClick={act(() => onCopy(m))}><Copy size={18} />Copy</button>}
            {canEdit && <button role="menuitem" onClick={act(() => onEdit(m))}><Pencil size={18} />Edit</button>}
            {!deleted && <button role="menuitem" onClick={act(() => onStar(m))}><Star size={18} />{m.starred ? 'Unstar' : 'Star'}</button>}
            {!deleted && <button role="menuitem" onClick={act(() => onPin(m))}>{m.pinned_at ? <PinOff size={18} /> : <Pin size={18} />}{m.pinned_at ? 'Unpin' : 'Pin'}</button>}
            <button role="menuitem" className="danger" onClick={act(() => onDelete(m))}><Trash size={18} />Delete</button>
          </div>
        )}
      </div>
      {!deleted && (
        <div className="msg-actions">
          <button onClick={openMenu} title="React" aria-label="React"><Mood size={18} /></button>
          <button onClick={() => onReply(m)} title="Reply" aria-label="Reply"><Reply size={18} /></button>
        </div>
      )}
    </div>
  )
}

// ---------- side drawer: info + pins ----------
function Drawer({ conv, mode, setMode, pins, stars, media, onPreview, onUnstar, onJump, onUnpin, onAdd }) {
  const [mtab, setMtab] = useState('media')
  const { user } = useAuth()
  const chat = useChat()
  const nav = useNavigate()
  const group = isGroup(conv)
  const me = group ? conv.members.find((m) => m.id === user.id) : null
  const admin = me?.role === 'admin'
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(group ? conv.title : '')
  const [error, setError] = useState('')

  const rename = async (e) => {
    e.preventDefault()
    try { await api(`/groups/${conv.id}`, { method: 'PATCH', body: { title: name } }); setEditing(false) } catch (err) { setError(err.message) }
  }
  const remove = async (m) => {
    if (!confirm(`Remove ${m.name} from ${conv.title}?`)) return
    try { await api(`/groups/${conv.id}/members/${m.id}`, { method: 'DELETE' }) } catch (err) { setError(err.message) }
  }
  const leave = async () => {
    if (!confirm(`Leave ${conv.title}? You won’t see new messages.`)) return
    try {
      await api(`/groups/${conv.id}/members/${user.id}`, { method: 'DELETE' })
      chat.setConvs((cs) => cs.filter((c) => c.id !== conv.id)); nav('/groups')
    } catch (err) { setError(err.message) }
  }

  return (
    <aside className="drawer">
      <div className="drawer-head">
        {mode !== 'info' && <button className="icon-btn" onClick={() => setMode('info')}><ArrowLeft size={18} /></button>}
        <b className="grow">{mode === 'pins' ? `Pinned messages (${pins.length})` : mode === 'starred' ? `Starred messages (${stars.length})` : mode === 'media' ? 'Media and files' : group ? 'Group info' : 'Contact info'}</b>
        <button className="icon-btn" onClick={() => setMode(null)}><X size={18} /></button>
      </div>

      {mode === 'starred' ? (
        <div className="drawer-scroll">
          {stars.length === 0 && <p className="muted small center-text">No starred messages yet. Tap the star on a message to save it here. Only you can see your stars.</p>}
          {stars.map((p) => (
            <div key={p.id} className="pin-card" onClick={() => onJump(p.id)}>
              <div className="row between"><b className="small" style={{ color: colorFor(p.sender_id) }}>{p.sender_name}</b>
                <span className="small muted">{shortDate(p.created_at)}</span></div>
              <div className="pin-text">{p.kind !== 'text' && <Paperclip size={13} />} {snippet(p)}</div>
              <button className="link small" onClick={(e) => { e.stopPropagation(); onUnstar(p) }}><Star size={13} /> Unstar</button>
            </div>
          ))}
        </div>
      ) : mode === 'media' ? (
        <div className="drawer-scroll">
          <div className="media-tabs" role="tablist">
            <button role="tab" aria-selected={mtab === 'media'} className={mtab === 'media' ? 'on' : ''} onClick={() => setMtab('media')}>Photos ({media.filter((m) => m.kind === 'image').length})</button>
            <button role="tab" aria-selected={mtab === 'files'} className={mtab === 'files' ? 'on' : ''} onClick={() => setMtab('files')}>Files ({media.filter((m) => m.kind !== 'image').length})</button>
          </div>
          {mtab === 'media' ? (
            media.some((m) => m.kind === 'image') ? (
              <div className="media-grid">
                {media.filter((m) => m.kind === 'image').map((m) => (
                  <button key={m.id} onClick={() => onPreview(m)} title={m.file.name}><img src={fileUrl(m.file.id)} alt={m.file.name} loading="lazy" /></button>
                ))}
              </div>
            ) : <p className="muted small center-text">No photos shared yet.</p>
          ) : (
            media.some((m) => m.kind !== 'image') ? media.filter((m) => m.kind !== 'image').map((m) => (
              <div key={m.id} className="drawer-row media-file" role="button" tabIndex={0} onClick={() => onPreview(m)}>
                <span className="file-icon"><FileGlyph file={m.file} size={18} /></span>
                <span className="grow ellipsis"><span className="ellipsis file-name">{m.file.name}</span>
                  <span className="small muted">{fileSize(m.file.size)} · {shortDate(m.created_at)}</span></span>
              </div>
            )) : <p className="muted small center-text">No files shared yet.</p>
          )}
        </div>
      ) : mode === 'pins' ? (
        <div className="drawer-scroll">
          {pins.length === 0 && <p className="muted small center-text">No pinned messages yet. Hover a message and click the pin to keep it here.</p>}
          {pins.map((p) => (
            <div key={p.id} className="pin-card" onClick={() => onJump(p.id)}>
              <div className="row between"><b className="small" style={{ color: colorFor(p.sender_id) }}>{p.sender_name}</b>
                <span className="small muted">{shortDate(p.created_at)}</span></div>
              <div className="pin-text">{p.kind !== 'text' && <Paperclip size={13} />} {snippet(p)}</div>
              <button className="link small" onClick={(e) => { e.stopPropagation(); onUnpin(p) }}><PinOff size={13} /> Unpin</button>
            </div>
          ))}
        </div>
      ) : (
        <div className="drawer-scroll">
          <div className="info-hero">
            <ConvAvatar c={conv} size="lg" />
            {group && editing ? (
              <form className="rename" onSubmit={rename}>
                <input autoFocus maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
                <button className="btn small primary" disabled={!name.trim()}>Save</button>
              </form>
            ) : (
              <h3 className="row" style={{ gap: 6 }}>{titleOf(conv)}
                {group && admin && <button className="icon-btn sm" onClick={() => { setName(conv.title); setEditing(true) }} title="Rename"><Pencil size={14} /></button>}
              </h3>
            )}
            <p className="muted small">{group ? `Group · ${conv.members.length} members` : conv.other.email}</p>
          </div>
          {error && <p className="error small">{error}</p>}

          <button className="drawer-row" onClick={() => setMode('media')}>
            <span className="file-icon"><Photos size={18} /></span><span className="grow">Media and files</span>
            <span className="muted small">{media.length}</span><ChevronRight size={16} className="muted" />
          </button>
          <button className="drawer-row" onClick={() => setMode('starred')}>
            <span className="file-icon"><Star size={18} /></span><span className="grow">Starred messages</span>
            <span className="muted small">{stars.length}</span><ChevronRight size={16} className="muted" />
          </button>
          <button className="drawer-row" onClick={() => setMode('pins')}>
            <span className="file-icon"><Pin size={18} /></span><span className="grow">Pinned messages</span>
            <span className="muted small">{pins.length}</span><ChevronRight size={16} className="muted" />
          </button>

          {group && (
            <>
              <div className="section-title row between">
                <span>{conv.members.length} members</span>
                {admin && <button className="link small" onClick={onAdd}><UserPlus size={14} /> Add</button>}
              </div>
              <ul className="people">
                {conv.members.map((m) => (
                  <li key={m.id}>
                    <MemberAvatar m={m} />
                    <div className="grow ellipsis"><div className="ellipsis">{m.name}{m.id === user.id && ' (You)'}</div>
                      <div className="muted small ellipsis">{m.email}</div></div>
                    {m.role === 'admin' && <span className="tag">Admin</span>}
                    {admin && m.id !== user.id && <button className="icon-btn sm" title="Remove" onClick={() => remove(m)}><X size={15} /></button>}
                  </li>
                ))}
              </ul>
              <button className="btn full danger-btn" onClick={leave}><LogOut size={16} /> Leave group</button>
            </>
          )}
        </div>
      )}
    </aside>
  )
}

// ---------- conversation ----------
function ChatView({ conv, jump, onBack, base }) {
  const { user } = useAuth()
  const chat = useChat()
  const nav = useNavigate()
  const group = isGroup(conv)
  const [messages, setMessages] = useState([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [reads, setReads] = useState({})
  const [typing, setTyping] = useState({}) // id -> name
  const [flash, setFlash] = useState(null)
  const [atBottom, setAtBottom] = useState(true)
  const [newBelow, setNewBelow] = useState(0)
  const [preview, setPreview] = useState(null) // id of the attachment being previewed
  const [drawer, setDrawer] = useState(null) // info | pins | null
  const [pins, setPins] = useState([])
  const [stars, setStars] = useState([])
  const [media, setMedia] = useState([])
  const [pinIdx, setPinIdx] = useState(0)
  const [adding, setAdding] = useState(false)
  const [notice, setNotice] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [sq, setSq] = useState('')
  const dsq = useDebounced(sq.trim(), 250)
  const [hits, setHits] = useState([])
  const [hitIdx, setHitIdx] = useState(0)
  const [text, setText] = useState('')
  const [files, setFiles] = useState([])
  const [uploads, setUploads] = useState([])
  const [drag, setDrag] = useState(false)
  const [error, setError] = useState('')
  const [replyTo, setReplyTo] = useState(null)
  const [editing, setEditing] = useState(null)
  const [delTarget, setDelTarget] = useState(null)
  const [emojiOpen, setEmojiOpen] = useState(false)
  // unread marker: remembered when the chat opens, so it stays put while you read
  const unreadAtOpen = useRef(conv.unread || 0)
  const [unreadFrom, setUnreadFrom] = useState(null)

  const scroller = useRef(null)
  const inputRef = useRef(null)
  const fileInput = useRef(null)
  const msgsRef = useRef(messages); msgsRef.current = messages
  const moreRef = useRef(hasMore); moreRef.current = hasMore
  const readSent = useRef(0)
  const typingSent = useRef(0)
  const typingTimers = useRef({})
  const keepOffset = useRef(null)
  const stickBottom = useRef(true)
  const loadingOlder = useRef(false)

  const scrollToBottom = (smooth) => scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
  const addMessage = useCallback((m) => setMessages((ms) => (ms.some((x) => x.id === m.id) ? ms : [...ms, m])), [])
  const flashNotice = (t) => { setNotice(t); setTimeout(() => setNotice(''), 2200) }

  const jumpTo = useCallback(async (id) => {
    let list = msgsRef.current; let more = moreRef.current; let guard = 0
    while (!list.some((m) => m.id === id) && more && guard++ < 30) {
      const r = await api(`/conversations/${conv.id}/messages?before=${list[0]?.id ?? ''}&limit=100`)
      list = [...r.messages, ...list]; more = r.has_more
    }
    stickBottom.current = false
    setMessages(list); setHasMore(more); setFlash(id)
    setTimeout(() => setFlash(null), 2000)
    requestAnimationFrame(() => requestAnimationFrame(() =>
      scroller.current?.querySelector(`[data-mid="${id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })))
  }, [conv.id])

  useEffect(() => {
    let alive = true
    setLoading(true)
    Promise.all([
      api(`/conversations/${conv.id}/messages?limit=50`),
      api(`/conversations/${conv.id}/read-state`),
      api(`/conversations/${conv.id}/pins`),
    ]).then(([r, rs, p]) => {
      if (!alive) return
      setMessages(r.messages); setHasMore(r.has_more); setReads(rs.reads); setPins(p); setLoading(false)
      const theirs = r.messages.filter((m) => m.sender_id !== user.id && m.kind !== 'system')
      const n = unreadAtOpen.current
      if (n > 0 && theirs.length) {
        const first = theirs[Math.max(0, theirs.length - n)]
        setUnreadFrom({ id: first.id, n: Math.min(n, theirs.length) })
        stickBottom.current = false
        requestAnimationFrame(() => requestAnimationFrame(() =>
          scroller.current?.querySelector('.unread-sep')?.scrollIntoView({ block: 'start' })))
      }
    }).catch((e) => { setError(e.message); setLoading(false) })
    chat.activeRef.current = conv.id
    setTimeout(() => inputRef.current?.focus(), 0)
    return () => { alive = false; if (chat.activeRef.current === conv.id) chat.activeRef.current = null }
  }, [conv.id])

  useEffect(() => { if (!loading && jump?.conv === conv.id) jumpTo(jump.id) }, [loading, jump])
  useEffect(() => {
    if (!drawer) return
    api(`/conversations/${conv.id}/starred`).then(setStars).catch(() => {})
    api(`/conversations/${conv.id}/media`).then(setMedia).catch(() => {})
  }, [drawer, conv.id, messages.length])

  // Ctrl/Cmd+F searches inside the chat instead of the browser page
  useEffect(() => {
    const h = (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault(); setSearchOpen(true)
        setTimeout(() => document.querySelector('.chat-search input')?.select(), 0)
      }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])

  useEffect(() => chat.subscribe((m) => {
    if (m.type === 'message' && m.message.conv_id === conv.id) {
      addMessage(m.message)
      if (m.message.sender_id === user.id) stickBottom.current = true
      else setTyping((t) => { const n = { ...t }; delete n[m.message.sender_id]; return n })
    } else if (m.type === 'typing' && m.conv_id === conv.id) {
      setTyping((t) => ({ ...t, [m.id]: m.name }))
      clearTimeout(typingTimers.current[m.id])
      typingTimers.current[m.id] = setTimeout(() => setTyping((t) => { const n = { ...t }; delete n[m.id]; return n }), 3500)
    } else if (m.type === 'read' && m.conv_id === conv.id) {
      setReads((r) => ({ ...r, [m.id]: Math.max(r[m.id] || 0, m.message_id) }))
    } else if (m.type === 'message_update' && m.message.conv_id === conv.id) {
      const u = m.message
      setMessages((ms) => ms.map((x) => (x.id === u.id ? { ...u, starred: u.deleted ? false : x.starred }
        : x.reply_to === u.id ? { ...x, reply: x.reply && { ...x.reply, text: u.text, deleted: u.deleted } } : x)))
      if (u.deleted) setPins((ps) => ps.filter((p) => p.id !== u.id))
    } else if (m.type === 'reaction' && m.conv_id === conv.id) {
      setMessages((ms) => ms.map((x) => (x.id === m.message_id ? { ...x, reactions: m.reactions } : x)))
    } else if (m.type === 'pin' && m.message.conv_id === conv.id) {
      const pm = m.message
      setMessages((ms) => ms.map((x) => (x.id === pm.id ? { ...x, pinned_at: pm.pinned_at, pinned_by: pm.pinned_by } : x)))
      setPins((ps) => (pm.pinned_at ? [pm, ...ps.filter((p) => p.id !== pm.id)] : ps.filter((p) => p.id !== pm.id)))
      setPinIdx(0)
      if (pm.pinned_by !== user.id && pm.pinned_at) flashNotice(`${m.by} pinned a message`)
    }
  }), [conv.id, chat.subscribe, addMessage])

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    if (keepOffset.current != null) { el.scrollTop = el.scrollHeight - keepOffset.current; keepOffset.current = null; return }
    if (stickBottom.current) scrollToBottom(false)
    else if (messages.length && messages[messages.length - 1].sender_id !== user.id) setNewBelow((n) => n + 1)
  }, [messages, Object.keys(typing).length])

  const onScroll = async () => {
    const el = scroller.current
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    stickBottom.current = bottom; setAtBottom(bottom)
    if (bottom) setNewBelow(0)
    if (el.scrollTop < 120 && moreRef.current && !loadingOlder.current) {
      loadingOlder.current = true
      try {
        const r = await api(`/conversations/${conv.id}/messages?before=${msgsRef.current[0]?.id}&limit=50`)
        keepOffset.current = el.scrollHeight - el.scrollTop
        setMessages((ms) => [...r.messages, ...ms]); setHasMore(r.has_more)
      } finally { loadingOlder.current = false }
    }
  }

  useEffect(() => {
    const mark = () => {
      const last = [...messages].reverse().find((m) => m.sender_id !== user.id || m.kind === 'system')
      if (last && last.id > readSent.current && document.visibilityState === 'visible') {
        readSent.current = last.id; chat.markRead(conv.id, last.id)
      }
    }
    mark()
    document.addEventListener('visibilitychange', mark)
    return () => document.removeEventListener('visibilitychange', mark)
  }, [messages, conv.id])

  useEffect(() => {
    if (dsq.length < 2) { setHits([]); return }
    api(`/messages/search?q=${encodeURIComponent(dsq)}&conv_id=${conv.id}`).then((r) => {
      setHits(r); setHitIdx(0); if (r[0]) jumpTo(r[0].id)
    }).catch(() => {})
  }, [dsq, conv.id])
  const stepHit = (d) => {
    if (!hits.length) return
    const i = (hitIdx + d + hits.length) % hits.length
    setHitIdx(i); jumpTo(hits[i].id)
  }

  const togglePin = async (m) => {
    try { await api(`/conversations/${conv.id}/messages/${m.id}/pin`, { method: 'POST', body: { pinned: !m.pinned_at } }) }
    catch (e) { setError(e.message) }
  }
  const patchMsg = (id, patch) => setMessages((ms) => ms.map((x) => (x.id === id ? { ...x, ...patch } : x)))
  const toggleStar = async (m) => {
    const starred = !m.starred
    patchMsg(m.id, { starred })
    try {
      await api(`/conversations/${conv.id}/messages/${m.id}/star`, { method: 'POST', body: { starred } })
      setStars((ss) => (starred ? [{ ...m, starred: true }, ...ss.filter((x) => x.id !== m.id)] : ss.filter((x) => x.id !== m.id)))
    } catch (e) { patchMsg(m.id, { starred: !starred }); setError(e.message) }
  }
  const react = async (m, emoji) => {
    try { await api(`/conversations/${conv.id}/messages/${m.id}/react`, { method: 'POST', body: { emoji } }) }
    catch (e) { setError(e.message) }
  }
  const startReply = (m) => { setEditing(null); setReplyTo(m); setTimeout(() => inputRef.current?.focus(), 0) }
  const startEdit = (m) => {
    setReplyTo(null); setFiles([]); setEditing(m); setText(m.text)
    setTimeout(() => { const el = inputRef.current; if (!el) return; el.focus(); el.setSelectionRange(el.value.length, el.value.length); el.style.height = ''; el.style.height = `${Math.min(el.scrollHeight, 160)}px` }, 0)
  }
  const cancelCompose = () => { if (editing) setText(''); setEditing(null); setReplyTo(null) }
  const deleteMsg = async (m, scope) => {
    setDelTarget(null)
    try {
      await api(`/conversations/${conv.id}/messages/${m.id}?scope=${scope}`, { method: 'DELETE' })
      if (scope === 'me') setMessages((ms) => ms.filter((x) => x.id !== m.id))
    } catch (e) { setError(e.message) }
  }
  const insertEmoji = (e) => {
    const el = inputRef.current
    const a = el ? el.selectionStart : text.length; const b = el ? el.selectionEnd : text.length
    const next = text.slice(0, a) + e + text.slice(b)
    setText(next)
    requestAnimationFrame(() => { if (el) { el.focus(); el.setSelectionRange(a + e.length, a + e.length) } })
  }
  const copyText = async (m) => { await navigator.clipboard.writeText(m.text); flashNotice('Copied to clipboard') }
  const cyclePin = () => {
    if (!pins.length) return
    const p = pins[pinIdx % pins.length]
    jumpTo(p.id); setPinIdx((i) => (i + 1) % pins.length)
  }

  // composer
  const addFiles = (list) => {
    const arr = [...list]
    const big = arr.find((f) => f.size > MAX_FILE)
    if (big) setError(`“${big.name}” is larger than 25 MB.`)
    setFiles((fs) => [...fs, ...arr.filter((f) => f.size <= MAX_FILE).map((file) => ({
      key: Math.random(), file, url: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
    }))].slice(0, 10))
    inputRef.current?.focus()
  }
  const removeFile = (key) => setFiles((fs) => {
    const f = fs.find((x) => x.key === key); if (f?.url) URL.revokeObjectURL(f.url)
    return fs.filter((x) => x.key !== key)
  })
  const sendAll = async () => {
    const t = text.trim(); const fs = files
    if (editing) {
      const m = editing
      if (!t) return
      setEditing(null); setText(''); setError('')
      if (inputRef.current) inputRef.current.style.height = ''
      if (t === m.text) return
      patchMsg(m.id, { text: t, edited_at: Date.now() / 1000 })
      try { await api(`/conversations/${conv.id}/messages/${m.id}`, { method: 'PATCH', body: { text: t } }) }
      catch (e) { patchMsg(m.id, { text: m.text, edited_at: m.edited_at }); setError(e.message) }
      return
    }
    if (!t && !fs.length) return
    const reply = replyTo
    setText(''); setFiles([]); setError(''); setReplyTo(null); setEmojiOpen(false); stickBottom.current = true
    if (inputRef.current) inputRef.current.style.height = ''
    const path = `/conversations/${conv.id}/messages`
    if (t) {
      const form = new FormData(); form.append('text', t)
      if (reply) form.append('reply_to', reply.id)
      try { addMessage(await upload(path, form)) } catch (e) { setError(e.message); setText(t); setReplyTo(reply) }
    }
    for (const [i, f] of fs.entries()) {
      const key = f.key
      setUploads((u) => [...u, { key, name: f.file.name, progress: 0 }])
      const form = new FormData(); form.append('file', f.file)
      if (reply && !t && i === 0) form.append('reply_to', reply.id)
      upload(path, form, (p) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, progress: p } : x))))
        .then((m) => { addMessage(m); setUploads((u) => u.filter((x) => x.key !== key)) })
        .catch((e) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, error: e.message } : x))))
        .finally(() => f.url && URL.revokeObjectURL(f.url))
    }
  }
  const onKey = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); sendAll() }
    else if (e.key === 'Escape' && (replyTo || editing || emojiOpen)) { e.preventDefault(); setEmojiOpen(false); cancelCompose() }
    else if (e.key === 'ArrowUp' && !text && !editing) {
      // like WhatsApp desktop: Up edits your last message
      const lastMine = [...messages].reverse().find((m) => m.sender_id === user.id && m.kind === 'text' && !m.deleted)
      if (lastMine && Date.now() / 1000 - lastMine.created_at < EDIT_WINDOW && !ROOM_LINK.test(lastMine.text)) { e.preventDefault(); startEdit(lastMine) }
    }
  }
  const onType = (e) => {
    setText(e.target.value)
    e.target.style.height = ''; e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`
    if (Date.now() - typingSent.current > 2000) { typingSent.current = Date.now(); chat.send({ type: 'typing', conv_id: conv.id }) }
  }
  const onPaste = (e) => { const imgs = [...e.clipboardData.files]; if (imgs.length) { e.preventDefault(); addFiles(imgs) } }

  const startCall = async () => {
    try {
      const r = await api('/rooms', { method: 'POST', body: { title: group ? conv.title : `${user.name} & ${conv.other.name}` } })
      const form = new FormData(); form.append('text', `Join my video call: ${location.origin}/room/${r.code}`)
      await upload(`/conversations/${conv.id}/messages`, form)
      nav(`/room/${r.code}`)
    } catch (e) { setError(e.message) }
  }

  // read receipts: dm → the other person; group → everyone
  const readers = Object.values(reads)
  const readUpTo = readers.length ? Math.min(...readers) : 0

  const typers = Object.values(typing)
  const typingLabel = typers.length === 0 ? '' : !group ? 'typing…'
    : typers.length === 1 ? `${typers[0].split(' ')[0]} is typing…` : `${typers.length} people are typing…`
  const online = group ? conv.members.filter((m) => m.online && m.id !== user.id).length : 0
  const subtitle = typingLabel
    ? <span className="typing-text">{typingLabel}</span>
    : group ? <span className="ellipsis">{conv.members.map((m) => (m.id === user.id ? 'You' : m.name.split(' ')[0])).join(', ')}{online ? ` · ${online} online` : ''}</span>
      : conv.online ? <span className="online-text">Online</span> : conv.other.email

  const loadedFiles = messages.filter((m) => m.file && m.kind !== 'system').map((m) => m.file)
  const mediaFiles = [...media].reverse().map((m) => m.file)
  const attachments = mediaFiles.some((f) => f.id === preview) ? mediaFiles : loadedFiles
  const rows = []
  messages.forEach((m, i) => {
    const prev = messages[i - 1]; const next = messages[i + 1]
    if (!prev || dayLabel(prev.created_at) !== dayLabel(m.created_at)) rows.push({ day: dayLabel(m.created_at), key: `d${m.id}` })
    if (unreadFrom && m.id === unreadFrom.id) rows.push({ unread: unreadFrom.n, key: 'unread' })
    const same = (a, b) => a && b && a.kind !== 'system' && b.kind !== 'system' && a.sender_id === b.sender_id
      && Math.abs(b.created_at - a.created_at) < 300 && dayLabel(a.created_at) === dayLabel(b.created_at)
    rows.push({ m, first: !same(prev, m), last: !same(m, next), key: m.id })
  })
  const currentPin = pins.length ? pins[pinIdx % pins.length] : null

  return (
    <section className="chat-view"
      onDragEnter={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDrag(true) } }}
      onDragOver={(e) => e.preventDefault()}>
      <div className="chat-main">
        <header className="chat-head">
          <button className="icon-btn only-mobile" onClick={onBack} aria-label="Back"><ArrowLeft size={20} /></button>
          <button className="chat-head-id" onClick={() => setDrawer(drawer === 'info' ? null : 'info')}>
            <ConvAvatar c={conv} />
            <div className="grow ellipsis">
              <div className="chat-name ellipsis">{titleOf(conv)}</div>
              <div className="small muted ellipsis">{subtitle}</div>
            </div>
          </button>
          <button className={`icon-btn ${searchOpen ? 'active' : ''}`} onClick={() => { setSearchOpen(!searchOpen); setSq('') }} title="Search in chat (Ctrl+F)"><Search size={19} /></button>
          <button className="icon-btn" onClick={startCall} title="Start a video call"><Video size={20} /></button>
          <button className={`icon-btn ${drawer ? 'active' : ''}`} onClick={() => setDrawer(drawer ? null : 'info')} title={group ? 'Group info' : 'Contact info'}>
            {group ? <Users size={19} /> : <Info size={19} />}
          </button>
        </header>

        {currentPin && (
          <div className="pin-bar">
            <button className="pin-bar-main" onClick={cyclePin} title="Go to pinned message">
              <span className="pin-rail">{pins.slice(0, 4).map((p, i) => <i key={p.id} className={i === pinIdx % Math.min(pins.length, 4) ? 'on' : ''} />)}</span>
              <Pin size={16} className="accent" />
              <span className="grow ellipsis">
                <span className="small pin-label">Pinned message{pins.length > 1 ? ` ${(pinIdx % pins.length) + 1} of ${pins.length}` : ''}</span>
                <span className="ellipsis pin-snippet">{currentPin.sender_name?.split(' ')[0]}: {snippet(currentPin)}</span>
              </span>
            </button>
            <button className="icon-btn" onClick={() => setDrawer('pins')} title="All pinned messages"><ChevronRight size={18} /></button>
          </div>
        )}

        {searchOpen && (
          <div className="chat-search">
            <Search size={16} className="muted" />
            <input autoFocus placeholder={`Search in ${titleOf(conv)}`} value={sq} onChange={(e) => setSq(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') stepHit(e.shiftKey ? -1 : 1); if (e.key === 'Escape') setSearchOpen(false) }} />
            <span className="small muted nowrap">{dsq.length >= 2 ? (hits.length ? `${hitIdx + 1} of ${hits.length}` : 'No results') : ''}</span>
            <button className="icon-btn" disabled={!hits.length} onClick={() => stepHit(1)} title="Older"><ChevronUp size={18} /></button>
            <button className="icon-btn" disabled={!hits.length} onClick={() => stepHit(-1)} title="Newer"><ChevronDown size={18} /></button>
            <button className="icon-btn" onClick={() => setSearchOpen(false)}><X size={18} /></button>
          </div>
        )}

        <div className="messages-scroll" ref={scroller} onScroll={onScroll}>
          {loading && <div className="chat-empty"><div className="spinner" /></div>}
          {!loading && messages.length === 0 && (
            <div className="chat-empty">
              <DoodleChat className="chat-doodle small" />
              <h3>{titleOf(conv)}</h3>
              <p className="muted small">{group ? `${conv.members.length} members` : conv.other.email}</p>
              <p className="muted">This is the start of your conversation. Say hello!</p>
            </div>
          )}
          {hasMore && !loading && <div className="load-more small muted">Scroll up for older messages</div>}
          {rows.map((r) => r.day
            ? <div key={r.key} className="day-sep"><span>{r.day}</span></div>
            : r.unread ? <div key={r.key} className="unread-sep"><span>{r.unread} unread message{r.unread > 1 ? 's' : ''}</span></div>
            : <Message key={r.key} uid={user.id} onReact={react} onStar={toggleStar} m={r.m}
                onReply={startReply} onEdit={startEdit} onDelete={setDelTarget} onJump={jumpTo} mine={r.m.sender_id === user.id && r.m.kind !== 'system'} group={group}
                first={r.first} last={r.last} read={r.m.id <= readUpTo} term={searchOpen ? dsq : ''} flash={flash === r.m.id}
                onPreview={(m) => setPreview(m.file.id)} onJoin={(code) => nav(`/room/${code}`)} onPin={togglePin} onCopy={copyText} />)}
          {uploads.map((u) => (
            <div key={u.key} className="msg-row mine first last">
              <div className="bubble kind-file uploading">
                <div className="file-card"><span className="file-icon"><UploadCloud size={20} /></span>
                  <span className="grow ellipsis"><span className="ellipsis file-name">{u.name}</span>
                    {u.error ? <span className="small error">{u.error}</span> : <span className="progress"><i style={{ width: `${Math.round(u.progress * 100)}%` }} /></span>}</span>
                  {u.error && <button className="icon-btn" onClick={() => setUploads((x) => x.filter((y) => y.key !== u.key))}><X size={16} /></button>}
                </div>
              </div>
            </div>
          ))}
          {typers.length > 0 && <div className={`msg-row first last ${group ? 'in-group' : ''}`}>{group && <span className="msg-avatar" />}<div className="bubble typing-bubble"><i /><i /><i /></div></div>}
        </div>

        {!atBottom && (
          <button className="to-bottom" onClick={() => scrollToBottom(true)}><ArrowDown size={18} />{newBelow > 0 && <span>{newBelow} new</span>}</button>
        )}
        {notice && <div className="chat-notice">{notice}</div>}

        <footer className="composer">
          {error && <div className="composer-error small">{error} <button className="link" onClick={() => setError('')}><X size={14} /></button></div>}
          {files.length > 0 && (
            <div className="attachments">
              {files.map((f) => (
                <div key={f.key} className="attachment">
                  {f.url ? <img src={f.url} alt="" /> : <span className="att-file"><FileText size={18} /><span className="ellipsis">{f.file.name}</span></span>}
                  <button onClick={() => removeFile(f.key)} aria-label="Remove"><X size={12} /></button>
                </div>
              ))}
            </div>
          )}
          {(replyTo || editing) && (
            <div className="compose-ctx">
              {editing
                ? <div className="quote edit-quote"><b><Pencil size={13} /> Edit message</b><span className="quote-text">{editing.text}</span>
                    <button className="icon-btn sm quote-x" onClick={cancelCompose} aria-label="Cancel editing"><X size={16} /></button></div>
                : <Quote q={{ ...replyTo, file_name: replyTo.file?.name }} uid={user.id} onClose={cancelCompose} />}
            </div>
          )}
          {emojiOpen && (
            <div className="emoji-panel" role="dialog" aria-label="Emoji">
              {PICKER.map((e) => <button key={e} onClick={() => insertEmoji(e)}>{e}</button>)}
            </div>
          )}
          <div className="composer-row">
            <button className={`icon-btn ${emojiOpen ? 'active' : ''}`} onClick={() => setEmojiOpen((v) => !v)} title="Emoji" aria-label="Emoji"><Mood size={22} /></button>
            {!editing && <button className="icon-btn" onClick={() => fileInput.current?.click()} title="Attach images or files" aria-label="Attach"><Paperclip size={21} /></button>}
            <input ref={fileInput} type="file" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} />
            <textarea ref={inputRef} rows={1} placeholder={editing ? 'Edit message' : 'Type a message'} value={text} onChange={onType} onKeyDown={onKey} onPaste={onPaste} />
            <button className="send-btn" onClick={sendAll} disabled={!text.trim() && !files.length} title={editing ? 'Save (Enter)' : 'Send (Enter)'} aria-label={editing ? 'Save' : 'Send'}>
              {editing ? <Check size={22} /> : <SendHorizontal size={20} />}
            </button>
          </div>
        </footer>

        {drag && (
          <div className="drop-zone" onDragLeave={(e) => e.currentTarget === e.target && setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files) }}>
            <UploadCloud size={36} /><b>Drop files to send to {titleOf(conv)}</b><span className="small muted">Images and files up to 25 MB</span>
          </div>
        )}
      </div>

      {drawer && <Drawer conv={conv} mode={drawer} setMode={setDrawer} pins={pins} stars={stars} media={media} onPreview={(m) => setPreview(m.file.id)}
        onUnstar={toggleStar}
        onJump={(id) => { jumpTo(id); if (matchMedia('(max-width: 1100px)').matches) setDrawer(null) }}
        onUnpin={togglePin} onAdd={() => setAdding(true)} />}
      {adding && <AddMembers conv={conv} onClose={() => setAdding(false)} />}
      {delTarget && (
        <Modal title="Delete message?" onClose={() => setDelTarget(null)} className="del-modal">
          <div className="del-actions">
            {delTarget.sender_id === user.id && !delTarget.deleted && <button className="btn ghost" onClick={() => deleteMsg(delTarget, 'everyone')}>Delete for everyone</button>}
            <button className="btn ghost" onClick={() => deleteMsg(delTarget, 'me')}>Delete for me</button>
            <button className="btn ghost" onClick={() => setDelTarget(null)}>Cancel</button>
          </div>
        </Modal>
      )}

      {preview && attachments.length > 0 && (
        <FilePreview items={attachments} index={Math.max(0, attachments.findIndex((f) => f.id === preview))} onClose={() => setPreview(null)} />
      )}
    </section>
  )
}

// ---------- page (Chats or Groups) ----------
export default function Chats({ kind = 'dm' }) {
  const { id } = useParams()
  const nav = useNavigate()
  const { user } = useAuth()
  const chat = useChat()
  const groups = kind === 'group'
  const base = groups ? '/groups' : '/chats'
  const [q, setQ] = useState('')
  const dq = useDebounced(q.trim(), 250)
  const [msgHits, setMsgHits] = useState([])
  const [modal, setModal] = useState(false)
  const [jump, setJump] = useState(null)
  const [only, setOnly] = useState('all') // all | unread

  const mine = useMemo(() => chat.convs.filter((c) => (groups ? c.kind === 'group' : c.kind !== 'group')), [chat.convs, groups])
  const convById = Object.fromEntries(mine.map((c) => [c.id, c]))
  const active = id ? convById[id] : null

  useEffect(() => {
    if (dq.length < 2) return setMsgHits([])
    api(`/messages/search?q=${encodeURIComponent(dq)}`).then(setMsgHits).catch(() => {})
  }, [dq])
  // chat disappeared (left / removed from group) → back to the list
  useEffect(() => { if (id && chat.loaded && !active) nav(base, { replace: true }) }, [id, chat.loaded, active])

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return only === 'unread' ? mine.filter((c) => c.unread > 0 || c.id === id) : mine
    return mine.filter((c) => (groups
      ? c.title.toLowerCase().includes(s) || c.members.some((m) => m.name.toLowerCase().includes(s) || m.email.includes(s))
      : c.other.name.toLowerCase().includes(s) || c.other.email.includes(s)))
  }, [q, mine, groups, only, id])
  const hits = msgHits.filter((m) => convById[m.conv_id])

  const pick = async (u) => { const c = await chat.openWith(u.id); setModal(false); setQ(''); nav(`/chats/${c.id}`) }
  const created = (g) => { chat.setConvs((cs) => (cs.some((c) => c.id === g.id) ? cs : [g, ...cs])); setModal(false); nav(`/groups/${g.id}`) }

  return (
    <div className={`chats ${id ? 'has-active' : ''}`}>
      <aside className="chat-list">
        <div className="chat-list-head">
          <h2>{groups ? 'Groups' : 'Chats'}</h2>
          <button className="add-btn" onClick={() => setModal(true)} data-tip={groups ? 'New group' : 'Add people'} aria-label={groups ? 'New group' : 'Add people'}>
            {groups ? <Users size={18} /> : <UserPlus size={19} />}
          </button>
        </div>
        <div className="search-box">
          <Search size={17} />
          <input placeholder={groups ? 'Search groups and messages' : 'Search chats and messages'} value={q} onChange={(e) => setQ(e.target.value)} />
          {q && <button className="icon-btn sm" onClick={() => setQ('')}><X size={15} /></button>}
        </div>
        {!q && (
          <div className="list-chips" role="tablist">
            {['all', 'unread'].map((k) => (
              <button key={k} role="tab" aria-selected={only === k} className={only === k ? 'on' : ''} onClick={() => setOnly(k)}>
                {k === 'all' ? 'All' : 'Unread'}{k === 'unread' && mine.some((c) => c.unread) ? ` ${mine.filter((c) => c.unread).length}` : ''}
              </button>
            ))}
          </div>
        )}
        {!chat.connected && <div className="conn-warn small">Reconnecting… new messages will appear shortly.</div>}

        <div className="chat-list-scroll">
          {q && <div className="list-label">{groups ? 'Groups' : 'Chats'}</div>}
          {filtered.map((c) => (
            <button key={c.id} className={`conv ${c.id === id ? 'active' : ''} ${c.unread ? 'unread' : ''}`} onClick={() => nav(`${base}/${c.id}`)}>
              <ConvAvatar c={c} />
              <div className="grow ellipsis">
                <div className="row between conv-top">
                  <span className="conv-name ellipsis">
                    <Highlight text={titleOf(c)} term={q.trim()} />
                  </span>
                  <span className={`conv-time small ${c.unread ? 'accent' : ''}`}>{c.last ? shortDate(c.last.created_at) : ''}</span>
                </div>
                <div className="row between">
                  <span className="conv-sub small ellipsis">
                    {q && !groups ? <Highlight text={c.other.email} term={q.trim()} />
                      : q && groups ? `${c.members.length} members` : <Preview c={c} me={user.id} />}
                  </span>
                  <span className="row" style={{ gap: 6 }}>
                    {c.pinned > 0 && <Pin size={13} className="muted" />}
                    {c.unread > 0 && <i className="unread-badge">{c.unread}</i>}
                  </span>
                </div>
              </div>
            </button>
          ))}
          {!q && only === 'unread' && filtered.length === 0 && <p className="muted small list-empty">No unread {groups ? 'groups' : 'chats'}.</p>}
          {q && filtered.length === 0 && <p className="muted small list-empty">No {groups ? 'groups' : 'chats'} match “{q}”.</p>}

          {dq.length >= 2 && (
            <>
              <div className="list-label">Messages</div>
              {hits.length === 0 && <p className="muted small list-empty">No messages match “{dq}”.</p>}
              {hits.map((m) => {
                const c = convById[m.conv_id]
                return (
                  <button key={m.id} className="conv hit" onClick={() => { setJump({ conv: c.id, id: m.id, n: Math.random() }); nav(`${base}/${c.id}`) }}>
                    <ConvAvatar c={c} />
                    <div className="grow ellipsis">
                      <div className="row between conv-top"><span className="conv-name ellipsis">{titleOf(c)}</span><span className="conv-time small">{shortDate(m.created_at)}</span></div>
                      <div className="conv-sub small ellipsis">
                        {m.sender_id === user.id ? 'You: ' : groups ? `${m.sender_name.split(' ')[0]}: ` : ''}
                        {m.kind === 'text' ? <Highlight text={m.text} term={dq} /> : <><Paperclip size={12} /> <Highlight text={m.file?.name || ''} term={dq} /></>}
                      </div>
                    </div>
                  </button>
                )
              })}
            </>
          )}

          {!q && chat.loaded && mine.length === 0 && (
            <div className="list-empty-state">
              <DoodleChat className="chat-doodle tiny" />
              <b>{groups ? 'No groups yet' : 'No chats yet'}</b>
              <p className="muted small">{groups ? 'Create a group above and add people to talk together.' : 'Use the button above to find people by name or email.'}</p>
            </div>
          )}
        </div>
      </aside>

      {active ? (
        <ChatView key={active.id} conv={active} jump={jump} base={base} onBack={() => nav(base)} />
      ) : (
        <section className="chat-view placeholder">
          <div className="chat-empty">
            <DoodleChat className="chat-doodle" />
            <h2>{groups ? 'Your groups' : 'Your messages'}</h2>
            <p className="muted">{groups
              ? 'Pick a group to catch up, or create one to bring people together. Pin important messages so nobody misses them.'
              : 'Pick a chat to start talking. Send photos and files, search everything, and jump into a video call anytime.'}</p>
          </div>
        </section>
      )}

      {modal && (groups
        ? <NewGroup onClose={() => setModal(false)} onCreated={created} />
        : <Modal title="Add people" onClose={() => setModal(false)} className="add-people"><PeopleSearch onPick={pick} /></Modal>)}
    </div>
  )
}
