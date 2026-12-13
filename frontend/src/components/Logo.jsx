/** Caracal brand logo (company, unchanged) plus the Connect product mark. `text={false}` shows the Caracal emblem only. */
export function Emblem({ size = 32, className = '' }) {
  return <img className={`emblem ${className}`} src="/brand/emblem.png" alt="Caracal" height={size} style={{ height: size, width: 'auto' }} />
}

/** Connect product mark: a "C" opening toward a dot, someone joining the call. */
export function ConnectMark({ size = 20 }) {
  return (
    <svg className="connect-mark" width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <path d="M34.6 13.4A15 15 0 1 0 34.6 34.6" fill="none" stroke="var(--accent)" strokeWidth="8" strokeLinecap="round" />
      <circle cx="39" cy="24" r="4.6" fill="var(--text)" />
    </svg>
  )
}

export default function Logo({ size = 30, text = true, product = true }) {
  if (!text) return <span className="logo"><Emblem size={size} /></span>
  return (
    <span className="logo" style={{ '--logo-h': `${size}px` }}>
      <img className="logo-img light" src="/brand/logo.png" alt="Caracal" />
      <img className="logo-img dark" src="/brand/logo-dark.png" alt="" aria-hidden="true" />
      {product && <span className="logo-product"><ConnectMark size={Math.round(size * .66)} />Connect</span>}
    </span>
  )
}
