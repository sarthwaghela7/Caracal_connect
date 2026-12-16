/** The Caracal emblem: the app's only brand mark (the CARACAL wordmark is not used in the app). */
export function Emblem({ size = 32, className = '' }) {
  return <img className={`emblem ${className}`} src="/brand/emblem.png" alt="Caracal Connect" height={size} style={{ height: size }} draggable={false} />
}

export default function Logo({ size = 30 }) {
  return <span className="brand"><Emblem size={size} /></span>
}
