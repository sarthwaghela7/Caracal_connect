import { useLayoutEffect, useMemo, useState } from 'react'

/** Best tile size for n tiles of a given aspect ratio inside W x H. */
export function fit(W, H, n, aspect, gap) {
  let best = { cols: 1, w: 0, h: 0 }
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols)
    let w = (W - gap * (cols - 1)) / cols
    let h = w / aspect
    const maxH = (H - gap * (rows - 1)) / rows
    if (h > maxH) { h = maxH; w = h * aspect }
    if (w > best.w) best = { cols, w: Math.floor(w), h: Math.floor(h) }
  }
  return best
}

export function useSize() {
  const [el, setEl] = useState(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return [setEl, size]
}

/** Grid that fits as many tiles as possible above a minimum width; the rest collapse into "+N". */
export function useGrid(size, n, gap = 8) {
  return useMemo(() => {
    const { w: W, h: H } = size
    if (!W || !H || !n) return { cols: 1, w: 0, h: 0, visible: n }
    const aspect = W < H ? 4 / 5 : 16 / 9
    const minW = W < 600 ? 140 : 200
    let k = n
    let g = fit(W, H, k, aspect, gap)
    while (k > 2 && g.w < minW) { k--; g = fit(W, H, k, aspect, gap) }
    return { ...g, visible: k }
  }, [size.w, size.h, n, gap])
}
