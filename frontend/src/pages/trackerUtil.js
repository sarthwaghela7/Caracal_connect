/** Shared helpers for tracker cells (table view and analytics). */
export const COLORS = ['grey', 'yellow', 'orange', 'red', 'pink', 'purple', 'blue', 'teal', 'green']

export const optionOf = (col, v) => col.options?.find((o) => o.id === v)
export const fmtDate = (v) => {
  const d = new Date(`${v}T00:00:00`)
  return isNaN(d) ? String(v) : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })
}
/** Plain text of a cell, for search, sort, copy and type conversion. */
export function textOf(col, v) {
  if (v === undefined || v === null || v === '') return ''
  if (col.type === 'dropdown') return optionOf(col, v)?.label ?? ''
  if (col.type === 'checkbox') return v ? 'Yes' : ''
  if (col.type === 'date') return fmtDate(v)
  return String(v)
}
export const isEmpty = (v) => v === undefined || v === null || v === ''
