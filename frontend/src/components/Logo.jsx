export default function Logo({ size = 30, text = true }) {
  return (
    <span className="logo">
      <img src="/emblem.svg" alt="" width={Math.round(size * 1.35)} height={Math.round(size * 1.35)} />
      {text && <span className="logo-text">Connect</span>}
    </span>
  )
}
