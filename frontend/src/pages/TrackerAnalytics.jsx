import { useEffect, useMemo, useState } from 'react'
import { Clock, Info } from '../icons.jsx'
import { isEmpty, optionOf } from './trackerUtil.js'

const DONE_RE = /^(done|complete|completed|closed|won|resolved|finished|shipped|delivered|paid|approved|yes)$/i
const DUE_RE = /due|deadline|target|end|close|delivery/i
const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
const plain = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
const num = (n) => (Math.abs(n) >= 10000 ? compact.format(n) : plain.format(n))
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0)
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Where "complete" comes from: a checkbox being ticked, or a dropdown showing a given option. */
function completionSources(cols) {
  const out = []
  for (const c of cols) {
    if (c.type === 'checkbox') out.push({ key: `c:${c.id}`, col: c.id, label: `${c.name} is ticked`, test: (r) => !!r.cells[c.id] })
    if (c.type === 'dropdown') {
      for (const o of c.options || []) out.push({ key: `d:${c.id}:${o.id}`, col: c.id, label: `${c.name} is “${o.label}”`, done: DONE_RE.test(o.label), status: /status|stage|state/i.test(c.name), test: (r) => r.cells[c.id] === o.id })
    }
  }
  return out
}
const defaultSource = (sources) =>
  (sources.find((s) => s.done && s.status) || sources.find((s) => s.done) || sources.find((s) => s.key.startsWith('c:')) || sources[0])?.key

/** Hover tooltip that follows the pointer. */
function useTip() {
  const [tip, setTip] = useState(null)
  const bind = (text) => ({
    onMouseMove: (e) => setTip({ text, x: e.clientX, y: e.clientY }),
    onMouseLeave: () => setTip(null),
  })
  const node = tip && <div className="an-tip" style={{ left: tip.x + 14, top: tip.y + 14 }}>{tip.text}</div>
  return [bind, node]
}

function Tile({ label, value, sub, children, tone }) {
  return (
    <div className={`an-tile ${tone || ''}`}>
      <span className="an-tile-label">{label}</span>
      <b className="an-tile-value">{value}</b>
      {sub && <span className="an-tile-sub">{sub}</span>}
      {children}
    </div>
  )
}

/** Horizontal bar list: name · bar · count and share. Every row is labelled, so colour is never the only cue. */
function Bars({ items, total, tip, single }) {
  const max = Math.max(1, ...items.map((i) => i.value))
  return (
    <div className="an-bars">
      {items.map((it) => (
        <div key={it.key} className="an-bar-row" {...tip(it.tip || `${it.label}: ${it.value} (${pct(it.value, total)}%)`)}>
          <span className="an-bar-name">
            {!single && <i className={`an-dot c-${it.color || 'grey'}`} />}
            {it.icon}<span className="ellipsis">{it.label}</span>
          </span>
          <span className="an-bar-track">
            <span className={`an-bar ${single ? 'single' : `c-${it.color || 'grey'}`} ${it.tone || ''}`} style={{ width: it.value > 0 ? `max(2px, ${(it.value / max) * 100}%)` : 0 }} />
          </span>
          <span className="an-bar-val">{it.display ?? it.value}<em>{it.share ?? `${pct(it.value, total)}%`}</em></span>
        </div>
      ))}
    </div>
  )
}

/** One whole split into parts (thin, no text); the bar list under it names every part. */
function Segmented({ items, total, tip }) {
  return (
    <div className="an-seg" role="img" aria-label={items.map((i) => `${i.label} ${i.value}`).join(', ')}>
      {items.filter((i) => i.value > 0).map((i) => (
        <span key={i.key} className={`c-${i.color || 'grey'}`} style={{ flexGrow: i.value }} {...tip(`${i.label}: ${i.value} (${pct(i.value, total)}%)`)} />
      ))}
    </div>
  )
}

function Card({ title, children, action, wide }) {
  return (
    <section className={`an-card ${wide ? 'wide' : ''}`}>
      <header><h3>{title}</h3>{action}</header>
      {children}
    </section>
  )
}

export default function Analytics({ t }) {
  const cols = t.columns
  const rows = useMemo(() => t.rows.filter((r) => Object.values(r.cells).some((v) => !isEmpty(v) && v !== false)), [t.rows])
  const emptyRows = t.rows.length - rows.length
  const [tip, tipNode] = useTip()

  // ----- completion source (saved per tracker on this device) -----
  const sources = useMemo(() => completionSources(cols), [cols])
  const storeKey = `tk-done:${t.id}`
  const [srcKey, setSrcKey] = useState(() => localStorage.getItem(storeKey))
  const src = sources.find((s) => s.key === srcKey) || sources.find((s) => s.key === defaultSource(sources))
  useEffect(() => { if (srcKey) localStorage.setItem(storeKey, srcKey) }, [srcKey, storeKey])
  const isDone = src ? src.test : () => false
  const done = rows.filter(isDone).length
  const open = rows.length - done

  // ----- due dates -----
  const dateCols = cols.filter((c) => c.type === 'date')
  const dueCol = dateCols.find((c) => DUE_RE.test(c.name)) || dateCols[0]
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const todayIso = iso(today)
  const weekIso = iso(new Date(today.getTime() + 7 * 864e5))
  const openRows = rows.filter((r) => !isDone(r))
  const due = dueCol ? {
    overdue: openRows.filter((r) => r.cells[dueCol.id] && r.cells[dueCol.id] < todayIso).length,
    today: openRows.filter((r) => r.cells[dueCol.id] === todayIso).length,
    week: openRows.filter((r) => r.cells[dueCol.id] > todayIso && r.cells[dueCol.id] <= weekIso).length,
    later: openRows.filter((r) => r.cells[dueCol.id] > weekIso).length,
    none: openRows.filter((r) => !r.cells[dueCol.id]).length,
  } : null

  // ----- group-by candidates for "completion by …" -----
  const groupCols = useMemo(() => cols.filter((c) => {
    if (c.id === src?.col) return false
    if (c.type === 'dropdown') return true
    if (c.type !== 'text') return false
    const vals = rows.map((r) => r.cells[c.id]).filter((v) => !isEmpty(v)).map((v) => String(v).trim())
    const uniq = new Set(vals)
    return uniq.size >= 2 && uniq.size <= 25 && uniq.size < vals.length
  }), [cols, rows, src?.col])
  const [groupId, setGroupId] = useState(null)
  const group = groupCols.find((c) => c.id === groupId) || groupCols.find((c) => /owner|assignee|person|who|team/i.test(c.name)) || groupCols[0]

  const byGroup = useMemo(() => {
    if (!group) return []
    const m = new Map()
    for (const r of rows) {
      const v = r.cells[group.id]
      const key = isEmpty(v) ? '' : group.type === 'dropdown' ? v : String(v).trim()
      const label = key === '' ? 'Not set' : group.type === 'dropdown' ? optionOf(group, v)?.label ?? 'Not set' : key
      const e = m.get(key) || { key: key || '_none', label, total: 0, done: 0 }
      e.total++; if (isDone(r)) e.done++
      m.set(key, e)
    }
    return [...m.values()].sort((a, b) => b.total - a.total || a.label.localeCompare(b.label))
  }, [rows, group, src])

  const numCols = cols.filter((c) => c.type === 'number')
  const dropCols = cols.filter((c) => c.type === 'dropdown')
  const checkCols = cols.filter((c) => c.type === 'checkbox' && c.id !== src?.col)

  if (!rows.length) {
    return <div className="an"><div className="tk-empty"><b>Nothing to analyse yet</b><p className="muted">Add some rows in Track and the numbers show up here.</p></div></div>
  }

  const breakdown = (c) => {
    const counts = (c.options || []).map((o) => ({ key: o.id, label: o.label, color: o.color, value: rows.filter((r) => r.cells[c.id] === o.id).length }))
    const unset = rows.filter((r) => isEmpty(r.cells[c.id]) || !optionOf(c, r.cells[c.id])).length
    if (unset) counts.push({ key: '_none', label: 'Not set', color: 'grey', value: unset })
    return counts
  }

  return (
    <div className="an">
      <div className="an-controls">
        {sources.length > 0 ? (
          <label className="an-select"><span>Count as complete when</span>
            <select value={src?.key || ''} onChange={(e) => setSrcKey(e.target.value)}>
              {sources.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </label>
        ) : <span className="muted small an-hint"><Info size={16} /> Add a Checkbox or Dropdown column (e.g. Status) to track completion.</span>}
        {emptyRows > 0 && <span className="muted small">{emptyRows} empty row{emptyRows === 1 ? '' : 's'} not counted</span>}
      </div>

      <div className="an-tiles">
        <Tile label="Items" value={rows.length.toLocaleString()} sub={`${open} open · ${done} complete`} />
        {src && (
          <Tile label="Completion rate" value={`${pct(done, rows.length)}%`} sub={`${done} of ${rows.length} complete`}>
            <span className="an-progress" {...tip(`${done} of ${rows.length} complete`)}><i style={{ width: `${pct(done, rows.length)}%` }} /></span>
          </Tile>
        )}
        {due && <Tile label="Overdue" value={due.overdue} sub={due.overdue ? `open, past ${dueCol.name.toLowerCase()}` : 'nothing past due'} tone={due.overdue ? 'warn' : ''} />}
        {due && <Tile label="Due in the next 7 days" value={due.today + due.week} sub={due.today ? `${due.today} due today` : 'still open'} />}
        {numCols.slice(0, 2).map((c) => {
          const vals = rows.map((r) => r.cells[c.id]).filter((v) => typeof v === 'number')
          const sum = vals.reduce((a, b) => a + b, 0)
          return <Tile key={c.id} label={`Total ${c.name.toLowerCase()}`} value={num(sum)} sub={vals.length ? `average ${num(sum / vals.length)}` : 'no values'} />
        })}
      </div>

      <div className="an-cards">
        {dropCols.map((c) => {
          const items = breakdown(c)
          return (
            <Card key={c.id} title={`${c.name} breakdown`}>
              <Segmented items={items} total={rows.length} tip={tip} />
              <Bars items={items} total={rows.length} tip={tip} />
            </Card>
          )
        })}

        {src && group && (
          <Card title={`Completion by ${group.name.toLowerCase()}`}
            action={groupCols.length > 1 && (
              <select className="an-mini-select" value={group.id} onChange={(e) => setGroupId(e.target.value)} aria-label="Group by">
                {groupCols.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            )}>
            <Bars single tip={tip} total={rows.length} items={byGroup.map((g) => ({
              key: g.key, label: g.label, value: pct(g.done, g.total), display: `${g.done}/${g.total}`, share: `${pct(g.done, g.total)}%`,
              tip: `${g.label}: ${g.done} of ${g.total} complete (${pct(g.done, g.total)}%)`,
            }))} />
            <p className="an-foot">Bar length is the share of that group’s items that are complete.</p>
          </Card>
        )}

        {due && (
          <Card title={`Open items by ${dueCol.name.toLowerCase()}`}>
            <Bars single tip={tip} total={open} items={[
              { key: 'o', label: 'Overdue', value: due.overdue, tone: 'warn', icon: <Clock size={15} /> },
              { key: 't', label: 'Due today', value: due.today },
              { key: 'w', label: 'Next 7 days', value: due.week },
              { key: 'l', label: 'Later', value: due.later },
              { key: 'n', label: 'No date', value: due.none },
            ]} />
          </Card>
        )}

        {numCols.map((c) => {
          const vals = rows.map((r) => r.cells[c.id]).filter((v) => typeof v === 'number')
          if (!vals.length) return null
          const sum = vals.reduce((a, b) => a + b, 0)
          const by = dropCols[0]
          return (
            <Card key={c.id} title={c.name}>
              <div className="an-stats">
                {[['Total', sum], ['Average', sum / vals.length], ['Lowest', Math.min(...vals)], ['Highest', Math.max(...vals)]].map(([l, v]) => (
                  <div key={l}><span>{l}</span><b>{num(v)}</b></div>
                ))}
              </div>
              {by && (
                <>
                  <h4 className="an-sub">{c.name} by {by.name.toLowerCase()}</h4>
                  <Bars tip={tip} total={sum} items={(by.options || []).map((o) => {
                    const s = rows.filter((r) => r.cells[by.id] === o.id && typeof r.cells[c.id] === 'number').reduce((a, r) => a + r.cells[c.id], 0)
                    return { key: o.id, label: o.label, color: o.color, value: s, display: num(s), tip: `${o.label}: ${num(s)} (${pct(s, sum)}% of total)` }
                  }).filter((x) => x.value > 0)} />
                </>
              )}
            </Card>
          )
        })}

        {checkCols.map((c) => {
          const n = rows.filter((r) => r.cells[c.id]).length
          return (
            <Card key={c.id} title={c.name}>
              <Bars single tip={tip} total={rows.length} items={[
                { key: 'y', label: 'Ticked', value: n }, { key: 'n', label: 'Not ticked', value: rows.length - n },
              ]} />
            </Card>
          )
        })}

        <Card title="How complete is the data" wide>
          <Bars single tip={tip} total={rows.length} items={cols.map((c) => {
            const filled = rows.filter((r) => (c.type === 'checkbox' ? r.cells[c.id] !== undefined : !isEmpty(r.cells[c.id]))).length
            return c.type === 'checkbox' ? null : {
              key: c.id, label: c.name, value: filled, display: `${filled}/${rows.length}`, share: `${pct(filled, rows.length)}%`,
              tip: `${c.name}: filled in ${filled} of ${rows.length} rows`,
            }
          }).filter(Boolean)} />
        </Card>
      </div>
      {tipNode}
    </div>
  )
}
