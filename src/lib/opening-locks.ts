// Column 0 is the opening mix. Column 1 answers a raise, then columns
// 2–14 answer each possible lead in ascending strength order.
export type Hand = {
  hand: number[]
  offsets: number[]
  base: (number[] | null)[]
}
export type Plans = (number[] | null)[][]
export type Lock = { id: number; mix: number[] }
export type Result = { gap: number; ms: number; plans: Plans }
export type Release = {
  format: 'opening-0-0-six-v1'
  worker: string
  module: string
  catalog: string
  bytes: number
  total: number
  assets: { file: string; size: number; offset: number; kind: number; bytes: number }[]
}

export function checkRelease(m: Release): Release {
  if (m.format !== 'opening-0-0-six-v1' || m.bytes !== 413992008 ||
      !/^[a-f0-9]{64}\.wasm$/.test(m.module) || !/^[a-f0-9]{64}\.js$/.test(m.worker) ||
      !/^[a-f0-9]{64}\.json$/.test(m.catalog)) throw Error('Unsupported opening release')
  let next = 0
  let total = 0
  for (const a of m.assets) {
    const width = a.kind === 4 ? 12 : 4
    if (a.offset !== next || ![0, 2, 4].includes(a.kind) ||
        !Number.isSafeInteger(a.size) || a.size <= 0 || a.size > 8388608 || a.size % width ||
        !Number.isSafeInteger(a.bytes) || a.bytes <= 0 || !/^[a-f0-9]{64}\.br$/.test(a.file)) {
      throw Error('Invalid opening chunk')
    }
    next += a.size
    total += a.bytes
  }
  if (next !== m.bytes || total !== m.total) throw Error('Incomplete opening release')
  return m
}

export function validMix(mix: number[]) {
  return mix.every(p => Number.isFinite(p) && p >= 0 && p <= 1) &&
    Math.abs(mix.reduce((a, b) => a + b, 0) - 1) < 1e-12
}

export function lockRows(hands: Hand[], locks: Lock[]) {
  const seen = new Set<number>()
  if (!locks.length || locks.length > 403) throw Error('Invalid width')
  return locks.map(({ id, mix }) => {
    if (!Number.isInteger(id) || seen.has(id) || mix.length !== hands[id]?.base[0]?.length || !validMix(mix)) {
      throw Error('Invalid opening mix')
    }
    seen.add(id)
    return [id, ...mix]
  })
}

export function readPlans(hands: Hand[], memory: ArrayBufferLike, offsets: number[]): Plans {
  // Copy only observable opening menus, never both multi-million-entry plans.
  const plans = [2055391, 2157281].map((length, i) => new Float64Array(memory, offsets[i], length))
  return hands.map(({ base, offsets: starts }) => base.map((mix, column) => {
    if (!mix) return null
    const start = starts[column]
    const values = Array.from(plans[column ? 1 : 0].slice(start, start + mix.length))
    if (!start || values.length !== mix.length || !validMix(values)) throw Error('Invalid response')
    return values
  }))
}
