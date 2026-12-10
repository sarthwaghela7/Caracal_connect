const LABEL = { good: 'Good connection', fair: 'Unstable connection', poor: 'Poor connection' }

export default function Quality({ q, className = '' }) {
  if (!q) return null
  const n = q === 'good' ? 3 : q === 'fair' ? 2 : 1
  return (
    <span className={`quality q-${q} ${className}`} title={LABEL[q]} aria-label={LABEL[q]}>
      {[1, 2, 3].map((i) => <i key={i} className={i <= n ? 'on' : ''} style={{ height: 3 + i * 3 }} />)}
    </span>
  )
}
