/** Caracal brand logo (company, unchanged) with "Connect" set under the CARACAL wordmark. `text={false}` shows the Caracal emblem only. */
export function Emblem({ size = 32, className = '' }) {
  return <img className={`emblem ${className}`} src="/brand/emblem.png" alt="Caracal" height={size} style={{ height: size, width: 'auto' }} />
}

export default function Logo({ size = 30, text = true, product = true }) {
  if (!text) return <span className="logo"><Emblem size={size} /></span>
  return (
    <span className="logo" style={{ '--logo-h': `${size}px` }}>
      <span className="logo-stack">
        <img className="logo-img light" src="/brand/logo.png" alt="Caracal" />
        <img className="logo-img dark" src="/brand/logo-dark.png" alt="" aria-hidden="true" />
        {product && <span className="logo-product">Connect</span>}
      </span>
    </span>
  )
}
