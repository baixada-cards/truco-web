import type { Persona } from '../../lib/session-api'
import './OpponentPortrait.css'

export type PortraitResult = 'cracked' | 'glint'

// The fracture starts at the left side of the glass. Smaller engravings omit
// the fine branches so the face survives even on a narrow phone.
const cracks = [
  'M22 54 17.5 46 18.8 44 12 33 12.8 27 7 13',
  'M22 54 24.6 47 24 41 29 34 28 30 34.7 19 33.2 14 40 -2',
  'M22 54 33 49 39 48 44 50 51 49.6 56 51.6 65 49.6 69 46 74 45 80 40 84 40.5 104 31',
  'M22 54 28 54 34 58 49 59 55 63 70 66 78 71 85 71 98 78',
  'M22 54 25 59 29 62 30 68 38 78 40 86 44 89 46 95 53 103',
  'M22 54 19 59 18 66 14 72 14 76 9 87',
  'M22 54 16 54 10 57 7 56 0 58 -3 57',
]
const branches = [
  'M29 34 35 34 38 33 46 32 M34.7 19 44 14 48 8 53 -2 M12 33 7 31 5 27',
  'M33 49 32 45 33 40 29 34 M39 48 42 43 46 38 M80 40 81 32 76 29 74 24 81 14',
  'M34 58 39 55 39 48 M49 59 62 55 71 55 76 51 80 52 88 47 M55 63 57 74 67 88',
  'M29 62 40 69 43 68 50 72 M38 78 34 78 30 83 24 85 21 94 M30 68 24 67 18 66',
]

function Fracture() {
  return (
    <svg className="op-fracture" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <path fill="#fffbd5" opacity=".22" d={cracks[1] + ' L60 -3 103 31 84 40 74 45 65 50 51 50 39 48 22 54Z'} />
      <path fill="#fff2c6" opacity=".17" d={cracks[3] + ' L100 100 53 103 40 86 38 78 30 68 22 54Z'} />
      {[...cracks, ...branches].map((d, i) => (
        <g key={d} className={i < cracks.length ? 'op-ray' : 'op-branch'}>
          <path d={d} pathLength="1" transform="translate(.28 .36)" stroke="#280f06" strokeOpacity=".74" />
          <path d={d} pathLength="1" stroke="#fffbe5" />
        </g>
      ))}
      <path fill="#fff8de" stroke="#6c451f" strokeWidth=".24" d="M19.5 54l1.2-1.4 1.1-1 1.6 1.2 1.4 2.1 -2.2.9 -.9 1.4-1.2-2.3Z" />
    </svg>
  )
}

export function OpponentPortrait({ opponent, result, animate = false, reaction, className }: {
  opponent: Persona | 'solver'
  result?: PortraitResult
  animate?: boolean
  reaction?: string
  className: string
}) {
  return (
    <span className={`op-portrait ${className}`} aria-hidden="true" data-persona={opponent}
      data-reaction={result ? undefined : reaction} data-result={result} data-animate={animate}>
      <span className="op-mount">
        <span className="op-glass">
          <img src={`/portraits/${opponent}.png`} alt="" width="96" height="96" />
          {result === 'cracked' && <Fracture />}
          {result === 'glint' && <span className="op-sweep" />}
        </span>
        {result === 'glint' && <span className="op-glint" />}
      </span>
    </span>
  )
}
