/**
 * Original hand-drawn style illustrations, animated with CSS (see doodles.css).
 * Line work uses currentColor; the backdrop blob follows the theme (--surface).
 * All motion stops when the user prefers reduced motion.
 */
const INK = { stroke: 'currentColor', strokeWidth: 3, strokeLinecap: 'round', strokeLinejoin: 'round' }
const C = { blue: '#a8c7fa', green: '#81c995', yellow: '#fcad70', red: '#f28b82', slate: '#3c4043', deep: '#202124', mid: '#5f6368', skin: '#f6c7a8', skin2: '#c98d6a' }

function Sparkle({ x, y, s = 1, d = 0 }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path className="dd-twinkle" style={{ animationDelay: `${d}s` }}
        d="M0 -9 C1 -2 2 -1 9 0 C2 1 1 2 0 9 C-1 2 -2 1 -9 0 C-2 -1 -1 -2 0 -9 Z" fill={C.yellow} />
    </g>
  )
}

/** Two people on a video call; one waves, the other blinks, a reply is being typed. */
export function DoodleCall({ className = '' }) {
  return (
    <svg className={`doodle ${className}`} viewBox="0 0 360 260" role="img" aria-label="Two people on a video call">
      <path d="M40 150 C30 90 90 30 170 36 C260 42 330 80 322 150 C316 212 250 238 176 236 C100 234 48 206 40 150 Z" fill="var(--surface)" />
      <path d="M22 236 C80 230 140 238 200 233 C250 229 300 236 340 232" {...INK} strokeWidth={2.5} fill="none" opacity=".6" />
      {/* plant */}
      <g className="dd-sway" style={{ transformOrigin: '36px 196px' }}>
        <path d="M36 196 C30 176 22 166 12 160 C24 160 34 170 36 184" fill={C.green} {...INK} strokeWidth={2.5} />
        <path d="M37 196 C40 172 50 160 62 156 C58 170 48 180 38 188" fill={C.green} {...INK} strokeWidth={2.5} />
      </g>
      <path d="M24 196 H50 L46 228 H28 Z" fill={C.red} {...INK} strokeWidth={2.5} />
      {/* laptop */}
      <g className="dd-bob">
        <rect x="70" y="48" width="220" height="144" rx="12" fill={C.deep} {...INK} />
        <rect x="82" y="60" width="96" height="120" rx="7" fill={C.slate} />
        <rect x="182" y="60" width="96" height="120" rx="7" fill={C.slate} />
        {/* person A, waving */}
        <path d="M100 180 C102 156 116 146 130 146 C144 146 158 156 160 180 Z" fill={C.blue} {...INK} strokeWidth={2.5} />
        <circle cx="130" cy="114" r="17" fill={C.skin} {...INK} strokeWidth={2.5} />
        <path d="M113 110 C112 96 124 90 134 92 C144 93 150 100 147 110 C140 102 128 100 113 110 Z" fill={C.deep} {...INK} strokeWidth={2.5} />
        <circle cx="124" cy="116" r="1.8" fill={C.deep} /><circle cx="136" cy="116" r="1.8" fill={C.deep} />
        <path d="M124 123 Q130 128 136 123" {...INK} strokeWidth={2} fill="none" />
        <g className="dd-wave" style={{ transformOrigin: '152px 158px' }}>
          <path d="M152 158 L166 130" {...INK} strokeWidth={2.5} />
          <circle cx="167" cy="126" r="6" fill={C.skin} {...INK} strokeWidth={2.5} />
        </g>
        {/* person B */}
        <path d="M200 180 C202 156 216 146 230 146 C244 146 258 156 260 180 Z" fill={C.green} {...INK} strokeWidth={2.5} />
        <circle cx="230" cy="114" r="17" fill={C.skin2} {...INK} strokeWidth={2.5} />
        <circle cx="230" cy="92" r="8" fill={C.deep} {...INK} strokeWidth={2.5} />
        <path d="M213 112 C214 100 222 96 230 96 C240 96 247 102 247 112 C240 106 222 106 213 112 Z" fill={C.deep} />
        <g className="dd-blink" style={{ transformOrigin: '230px 116px' }}>
          <circle cx="224" cy="116" r="1.8" fill={C.deep} /><circle cx="236" cy="116" r="1.8" fill={C.deep} />
        </g>
        <path d="M225 123 Q230 126 235 123" {...INK} strokeWidth={2} fill="none" />
        <path d="M50 192 H310 L296 210 H64 Z" fill={C.slate} {...INK} />
        <path d="M160 200 H200" {...INK} strokeWidth={2.5} />
      </g>
      {/* typing bubble */}
      <g className="dd-float" style={{ animationDelay: '-1s' }}>
        <path d="M262 16 H318 A16 16 0 0 1 318 48 H286 L274 58 L276 48 H262 A16 16 0 0 1 262 16 Z" fill={C.blue} {...INK} strokeWidth={2.5} />
        <circle className="dd-type" cx="276" cy="32" r="3.5" fill={C.deep} />
        <circle className="dd-type" style={{ animationDelay: '.18s' }} cx="290" cy="32" r="3.5" fill={C.deep} />
        <circle className="dd-type" style={{ animationDelay: '.36s' }} cx="304" cy="32" r="3.5" fill={C.deep} />
      </g>
      <Sparkle x={44} y={56} s={1.1} />
      <Sparkle x={330} y={118} s={.8} d={.9} />
      <Sparkle x={70} y={24} s={.6} d={1.6} />
    </svg>
  )
}

/** A calendar page with a date being circled, and a clock that keeps turning. */
export function DoodleCalendar({ className = '' }) {
  return (
    <svg className={`doodle ${className}`} viewBox="0 0 360 260" role="img" aria-label="A calendar with a date circled">
      <path d="M58 136 C50 70 120 28 196 34 C280 40 330 96 318 156 C306 214 240 238 168 234 C100 230 64 196 58 136 Z" fill="var(--surface)" />
      <path d="M22 236 C80 231 140 238 200 233 C250 229 300 236 340 232" {...INK} strokeWidth={2.5} fill="none" opacity=".6" />
      <g className="dd-bob" style={{ animationDuration: '5s' }}>
        <rect x="70" y="52" width="180" height="168" rx="14" fill={C.deep} {...INK} />
        <path d="M70 92 V66 A14 14 0 0 1 84 52 H236 A14 14 0 0 1 250 66 V92 Z" fill={C.blue} {...INK} />
        <rect x="104" y="38" width="10" height="26" rx="5" fill={C.slate} {...INK} strokeWidth={2.5} />
        <rect x="206" y="38" width="10" height="26" rx="5" fill={C.slate} {...INK} strokeWidth={2.5} />
        {[0, 1, 2, 3, 4].map((c) => [0, 1, 2].map((r) => (
          <rect key={`${c}${r}`} x={92 + c * 30} y={108 + r * 32} width="18" height="14" rx="4" fill={c === 2 && r === 1 ? C.yellow : C.slate} />
        )))}
        <path className="dd-draw" d="M146 132 C138 146 152 160 168 158 C186 156 192 140 180 132 C168 124 146 126 140 138" fill="none" stroke={C.red} strokeWidth="3.5" strokeLinecap="round" />
      </g>
      {/* pencil */}
      <g className="dd-scribble" style={{ transformOrigin: '196px 170px' }}>
        <path d="M196 170 L226 130 L238 139 L208 179 L194 184 Z" fill={C.yellow} {...INK} strokeWidth={2.5} />
        <path d="M226 130 L231 123 A4 4 0 0 1 238 123 L243 127 A4 4 0 0 1 244 133 L238 139" fill={C.red} {...INK} strokeWidth={2.5} />
        <path d="M197 174 L194 184 L204 180" fill={C.deep} />
      </g>
      {/* clock */}
      <g className="dd-float">
        <circle cx="290" cy="86" r="32" fill={C.green} {...INK} />
        <circle cx="290" cy="86" r="24" fill={C.deep} />
        <path d="M290 86 L290 72" {...INK} strokeWidth={3} />
        <g className="dd-spin" style={{ transformOrigin: '290px 86px' }}><path d="M290 86 L304 92" {...INK} strokeWidth={2.5} /></g>
        <circle cx="290" cy="86" r="3" fill="currentColor" />
      </g>
      <Sparkle x={52} y={60} s={.9} d={.4} />
      <Sparkle x={330} y={170} s={.7} d={1.2} />
    </svg>
  )
}

/** A paper plane carrying a link along a dashed trail to three people. */
export function DoodleLink({ className = '' }) {
  return (
    <svg className={`doodle ${className}`} viewBox="0 0 360 260" role="img" aria-label="A meeting link being shared">
      <path d="M44 142 C40 78 110 34 188 38 C270 42 328 92 320 150 C312 210 246 236 172 234 C96 232 48 200 44 142 Z" fill="var(--surface)" />
      <path className="dd-dash" d="M40 214 C90 214 110 150 160 156 C214 162 220 92 286 70" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeDasharray="2 10" opacity=".75" />
      <g className="dd-fly" style={{ transformOrigin: '290px 66px' }}>
        <path d="M262 78 L326 42 L300 96 L288 80 Z" fill={C.blue} {...INK} strokeWidth={2.5} />
        <path d="M288 80 L326 42 L280 86 Z" fill="#6c97dc" {...INK} strokeWidth={2.5} />
      </g>
      {/* chain link */}
      <g className="dd-wiggle" style={{ transformOrigin: '136px 118px' }}>
        <rect x="88" y="98" width="62" height="34" rx="17" transform="rotate(-28 119 115)" fill="none" stroke={C.yellow} strokeWidth="9" />
        <rect x="88" y="98" width="62" height="34" rx="17" transform="rotate(-28 119 115)" fill="none" stroke="currentColor" strokeWidth="2.5" />
        <rect x="124" y="104" width="62" height="34" rx="17" transform="rotate(-28 155 121)" fill="none" stroke={C.green} strokeWidth="9" />
        <rect x="124" y="104" width="62" height="34" rx="17" transform="rotate(-28 155 121)" fill="none" stroke="currentColor" strokeWidth="2.5" />
      </g>
      {/* people receiving it */}
      {[[250, 182, C.red, 0], [292, 196, C.blue, .25], [334, 178, C.yellow, .5]].map(([x, y, f, d]) => (
        <g key={x} className="dd-pop" style={{ animationDelay: `${d}s`, transformOrigin: `${x}px ${y + 14}px` }}>
          <path d={`M${x - 16} ${y + 34} C${x - 15} ${y + 20} ${x - 8} ${y + 14} ${x} ${y + 14} C${x + 8} ${y + 14} ${x + 15} ${y + 20} ${x + 16} ${y + 34} Z`} fill={f} {...INK} strokeWidth={2.5} />
          <circle cx={x} cy={y} r="10" fill={C.skin} {...INK} strokeWidth={2.5} />
        </g>
      ))}
      <path d="M200 236 C250 231 300 236 344 232" {...INK} strokeWidth={2.5} fill="none" opacity=".6" />
      <Sparkle x={60} y={70} s={.9} d={.2} />
      <Sparkle x={226} y={40} s={.6} d={1} />
    </svg>
  )
}

/** Two chat bubbles bobbing; used for empty chat views. */
export function DoodleChat({ className = '' }) {
  return (
    <svg className={`doodle ${className}`} viewBox="0 0 320 220" role="img" aria-label="Chat bubbles">
      <path d="M36 118 C30 62 90 22 160 26 C236 30 290 70 284 124 C278 180 222 204 156 202 C92 200 42 172 36 118 Z" fill="var(--surface)" />
      <g className="dd-float">
        <path d="M54 52 H178 A18 18 0 0 1 196 70 V114 A18 18 0 0 1 178 132 H96 L74 150 L78 132 H54 A18 18 0 0 1 36 114 V70 A18 18 0 0 1 54 52 Z" fill={C.slate} {...INK} />
        <path d="M60 78 H172 M60 96 H150 M60 114 H120" {...INK} strokeWidth={4} opacity=".55" />
      </g>
      <g className="dd-float" style={{ animationDelay: '-2s' }}>
        <path d="M150 112 H262 A18 18 0 0 1 280 130 V160 A18 18 0 0 1 262 178 H250 L254 196 L232 178 H150 A18 18 0 0 1 132 160 V130 A18 18 0 0 1 150 112 Z" fill={C.blue} {...INK} />
        <circle className="dd-type" cx="186" cy="145" r="5" fill={C.deep} />
        <circle className="dd-type" style={{ animationDelay: '.18s' }} cx="206" cy="145" r="5" fill={C.deep} />
        <circle className="dd-type" style={{ animationDelay: '.36s' }} cx="226" cy="145" r="5" fill={C.deep} />
      </g>
      <Sparkle x={250} y={56} s={1} d={.5} />
      <Sparkle x={34} y={176} s={.7} d={1.3} />
    </svg>
  )
}

/** A steaming mug next to a small plant: a free day. */
export function DoodleFree({ className = '' }) {
  return (
    <svg className={`doodle ${className}`} viewBox="0 0 320 220" role="img" aria-label="A free day with a cup of coffee">
      <path d="M40 120 C34 66 92 26 160 30 C232 34 286 74 280 126 C274 180 218 204 156 202 C94 200 46 172 40 120 Z" fill="var(--surface)" />
      <path d="M20 200 C80 195 140 202 200 197 C240 194 280 199 304 196" {...INK} strokeWidth={2.5} fill="none" opacity=".6" />
      {[0, 1, 2].map((i) => (
        <path key={i} className="dd-steam" style={{ animationDelay: `${i * .7}s` }} d={`M${136 + i * 18} 96 C${128 + i * 18} 84 ${144 + i * 18} 76 ${136 + i * 18} 62`} {...INK} strokeWidth={2.5} fill="none" />
      ))}
      <path d="M108 108 H200 V160 A30 30 0 0 1 170 190 H138 A30 30 0 0 1 108 160 Z" fill={C.blue} {...INK} />
      <path d="M200 122 H212 A16 16 0 0 1 212 154 H200" fill="none" {...INK} />
      <path d="M126 136 H182" {...INK} strokeWidth={2.5} opacity=".5" />
      <g className="dd-sway" style={{ transformOrigin: '250px 172px' }}>
        <path d="M250 172 C244 150 234 140 222 136 C236 134 248 146 250 160" fill={C.green} {...INK} strokeWidth={2.5} />
        <path d="M251 172 C254 146 266 134 280 130 C274 146 264 156 252 164" fill={C.green} {...INK} strokeWidth={2.5} />
      </g>
      <path d="M236 172 H266 L262 198 H240 Z" fill={C.yellow} {...INK} strokeWidth={2.5} />
      <Sparkle x={60} y={70} s={.9} d={.3} />
      <Sparkle x={262} y={60} s={.7} d={1.1} />
    </svg>
  )
}
