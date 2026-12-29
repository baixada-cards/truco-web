// A menu is a private decision, identified by seat and seat-local ordinal.
// Locations group them by public history. The release owns all game semantics.
export type Seat = 0 | 1
export type Hand = { hand: number[]; offsets: number[] }
export type Step = { id: number; seat: Seat; kind: number; edge: string }
export type Menu = {
  menu: number
  hand: number
  hidden: number
  parent: number
  first: number
  actions: string[]
  base: number[] | null
}
export type View = { id: number; seat: Seat; path: Step[]; children: Step[]; menus: Menu[] }
export type Lock = { seat: Seat; location: number; decision: Menu; mix: number[]; path: Step[] }
export type Spot = { id: number; reach: number; gap: number | null }
export type Quality = { global: number; local: number; missing: number; spots: Spot[] }
export type Result = Quality & { ms: number; round: number; plans: Float64Array[] }
export const target = 0.1
export const maxRounds = 6

type Chunk = { file: string; size: number; bytes: number }
export type Release = {
  format: 'locks-0-0-six-v2'
  worker: string
  module: string
  catalog: string
  bytes: number
  total: number
  assets: (Chunk & { offset: number; kind: number })[]
  index: Chunk
  warm: Chunk
}

function validChunk(a: Chunk) {
  return Number.isSafeInteger(a.bytes) && a.bytes > 0 && /^[a-f0-9]{64}\.br$/.test(a.file)
}

export function checkRelease(m: Release): Release {
  if (m.format !== 'locks-0-0-six-v2' || m.bytes !== 413992008 ||
      !/^[a-f0-9]{64}\.wasm$/.test(m.module) || !/^[a-f0-9]{64}\.js$/.test(m.worker) ||
      !/^[a-f0-9]{64}\.json$/.test(m.catalog) || !validChunk(m.index) || !validChunk(m.warm) ||
      m.index.size !== 49231696 || m.warm.size !== 8616876) throw Error('Unsupported lock release')
  let next = 0
  let total = m.index.bytes + m.warm.bytes
  for (const a of m.assets) {
    const width = a.kind === 4 ? 12 : 4
    if (a.offset !== next || ![0, 2, 4].includes(a.kind) ||
        !Number.isSafeInteger(a.size) || a.size <= 0 || a.size > 8388608 || a.size % width ||
        !validChunk(a)) throw Error('Invalid lock chunk')
    next += a.size
    total += a.bytes
  }
  if (next !== m.bytes || total !== m.total) throw Error('Incomplete lock release')
  return m
}

export function validMix(mix: number[]) {
  return mix.every(p => Number.isFinite(p) && p >= 0 && p <= 1) &&
    Math.abs(mix.reduce((a, b) => a + b, 0) - 1) < 1e-12
}

export function lockRows(locks: Lock[]) {
  const seen = new Set<string>()
  if (!locks.length || locks.length > 2004252) throw Error('Invalid width')
  return locks.map(({ seat, decision: { menu, actions }, mix }) => {
    const key = seat + '/' + menu
    if ((seat !== 0 && seat !== 1) || !Number.isInteger(menu) || menu < 0 ||
        menu >= [978237, 1026015][seat] || seen.has(key) || actions.length !== mix.length ||
        mix.length < 2 || mix.length > 5 || !validMix(mix)) throw Error('Invalid lock')
    seen.add(key)
    return [seat, menu, ...mix]
  })
}

export function checkQuality(q: Quality, locks: Lock[]) {
  const expected = new Set(locks.map(l => l.location))
  let worst = 0
  let missing = 0
  for (const { id, reach, gap } of q.spots) {
    if (!expected.delete(id) || !Number.isFinite(reach) || reach < 0 || reach > 1 + 1e-10 ||
        (reach === 0) !== (gap === null)) throw Error('Invalid reach')
    if (gap === null) missing++
    else {
      if (!Number.isFinite(gap) || gap < 0) throw Error('Invalid gap')
      worst = Math.max(worst, gap)
    }
  }
  if (expected.size || q.missing !== missing || q.local !== worst ||
      !Number.isFinite(q.global) || q.global < -1e-9) throw Error('Incomplete quality checks')
}

export function meetsTarget(q: Quality) {
  return !q.missing && Math.max(q.global, q.local) <= target
}

export function snapshot(memory: ArrayBufferLike, offsets: number[]) {
  // The worker is idle between passes. Keep a consistent pair for all views,
  // including positions opened while the worker is refining a later strategy.
  return [2055391, 2157281].map((length, i) => {
    if (!Number.isInteger(offsets[i]) || offsets[i] <= 0) throw Error('Missing strategy')
    return new Float64Array(memory, offsets[i], length).slice()
  })
}

export function frequencies(plan: Float64Array | undefined, menu: Menu) {
  if (!plan || !plan[menu.parent]) return null
  return Array.from(plan.subarray(menu.first, menu.first + menu.actions.length), v => v / plan[menu.parent])
}
