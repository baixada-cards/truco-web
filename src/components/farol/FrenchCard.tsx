import './FrenchCard.css'

import type { CardSize } from './SpanishCard'

export type FrenchSuit = 'ouros' | 'copas' | 'espadas' | 'paus'
export type FrenchRank = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 'J' | 'Q' | 'K'

const SUITS = {
  ouros: { ink: '#875007', path: 'M0 -11L7.7 0 0 11 -7.7 0Z' },
  espadas: { ink: '#161718', path: 'M0 -11C-3 -6 -10 -2 -10 3C-10 9 -3 10 -1 5Q-1 9 -4 11H4Q1 9 1 5C3 10 10 9 10 3C10 -2 3 -6 0 -11Z' },
  copas: { ink: '#962622', path: 'M0 10Q-10 1 -10 -4C-10 -11 -3 -11 0 -6C3 -11 10 -11 10 -4Q10 1 0 10Z' },
  paus: { ink: '#284b37', path: 'M-1 5C-6 11 -12 6 -10 1Q-9 -2 -5 -2C-10 -14 10 -14 5 -2Q9 -2 10 1C12 6 6 11 1 5Q1 9 4 11H-4Q-1 9 -1 5Z' },
}

const DIMS = {
  sm: { w: 52, h: 78 },
  md: { w: 84, h: 128 },
  lg: { w: 120, h: 180 },
}

const PIPS: Record<Extract<FrenchRank, number>, [number, number][]> = {
  1: [[50, 75]],
  2: [[50, 26], [50, 124]],
  3: [[50, 23], [50, 75], [50, 127]],
  4: [[38, 28], [62, 28], [38, 122], [62, 122]],
  5: [[38, 28], [62, 28], [50, 75], [38, 122], [62, 122]],
  6: [[38, 28], [62, 28], [38, 75], [62, 75], [38, 122], [62, 122]],
  7: [[38, 26], [62, 26], [50, 51], [38, 76], [62, 76], [38, 124], [62, 124]],
}

function FrenchFace({ rank, suit }: { rank: FrenchRank; suit: FrenchSuit }) {
  const { ink, path } = SUITS[suit]
  const label = rank === 1 ? 'A' : rank
  return (
    <svg viewBox="0 0 100 150" width="100%" height="100%" fill={ink} textAnchor="middle" aria-hidden="true">
      {[0, 180].map(turn => (
        <g key={turn} transform={`rotate(${turn} 50 75)`}>
          <path d="M29 5H95V94 M31 7H93V92" stroke="#ac8341" strokeWidth=".8" fill="none" />
          <text x="15" y="30.8" fontSize="30">{label}</text>
          <path d={path} transform="translate(15 42.8) scale(.74)" />
        </g>
      ))}
      {typeof rank === 'number' ? PIPS[rank].map(([x, y]) => (
        <path key={`${x}-${y}`} d={path}
          transform={`translate(${x} ${y}) rotate(${y > 78 ? 180 : 0}) scale(${rank === 1 ? 2.7 : .83})`} />
      )) : (
        <>
          <g transform="translate(50 42)">
            <path d="M-16 -9L-9 -3L-7 -10L-3 -5L0 -14L3 -5L7 -10L9 -3L16 -9L12 3H-12ZM-12 5H12V8H-12Z" />
            <path fill="#fbf3dd" d="M-2 0L0 -4L2 0L0 2Z" />
          </g>
          <text x="50" y="94" fontSize="54">{rank}</text>
          <path d={path} transform="translate(50 113)" />
        </>
      )}
    </svg>
  )
}

export function FrenchCard({
  rank,
  suit,
  size = 'md',
  faceDown = false,
  lost = false,
  isManilha = false,
  manilhaSuitStrength,
  className = '',
  style,
}: {
  rank: FrenchRank
  suit: FrenchSuit
  size?: CardSize
  faceDown?: boolean
  lost?: boolean
  isManilha?: boolean
  manilhaSuitStrength?: 0 | 1 | 2 | 3
  className?: string
  style?: React.CSSProperties
}) {
  const dims = DIMS[size]

  if (faceDown) {
    return (
      <div
        className={['fcard-back', className].filter(Boolean).join(' ')}
        style={{ width: dims.w, height: dims.h, ...style }}
        aria-hidden="true"
      >
        <div className="fcard-back-pattern">
          <svg viewBox="0 0 60 90" width="100%" height="100%" preserveAspectRatio="xMidYMid meet">
            <g fill="none" stroke="rgba(200,160,100,0.30)" strokeWidth="0.6">
              <circle cx="30" cy="45" r="18" />
              <circle cx="30" cy="45" r="13" />
              <circle cx="30" cy="45" r="8" />
            </g>
            <g fill="rgba(200,160,100,0.32)">
              {[0, 60, 120, 180, 240, 300].map((deg) => (
                <path
                  key={deg}
                  d="M 30 27 L 31.2 45 L 30 63 L 28.8 45 Z"
                  transform={`rotate(${deg} 30 45)`}
                />
              ))}
              <circle cx="30" cy="45" r="2.2" />
            </g>
          </svg>
        </div>
      </div>
    )
  }

  const manilhaClass = isManilha
    ? `fcard-manilha${manilhaSuitStrength != null ? ` fcard-manilha-s${manilhaSuitStrength}` : ''}`
    : ''

  return (
    <div
      className={['fcard', lost ? 'fcard-lost' : '', manilhaClass, className].filter(Boolean).join(' ')}
      style={{ width: dims.w, height: dims.h, ...style }}
    >
      <div className="fcard-inner fcard-print">
        <FrenchFace rank={rank} suit={suit} />
      </div>
    </div>
  )
}
