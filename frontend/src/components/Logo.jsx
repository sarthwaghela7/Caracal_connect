/** Caracal brand logo. `text={false}` shows the emblem only. The wordmark swaps to a white version on dark themes. */
export function Emblem({ size = 32, className = '' }) {
  return <img className={`emblem ${className}`} src="/brand/emblem.png" alt="Caracal" height={size} style={{ height: size, width: 'auto' }} />
}

export default function Logo({ size = 30, text = true, product = true }) {
  if (!text) return <span className="logo"><Emblem size={size} /></span>
  return (
    <span className="logo" style={{ '--logo-h': `${size}px` }}>
      <img className="logo-img light" src="/brand/logo.png" alt="Caracal" />
      <img className="logo-img dark" src="/brand/logo-dark.png" alt="" aria-hidden="true" />
      {product && <span className="logo-product">Connect</span>}
    </span>
  )
}
