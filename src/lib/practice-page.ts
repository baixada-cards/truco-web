import { practiceRelease, sources } from './practice-source.ts'
import type { ChartRow } from './study-data.ts'
import type { position } from './learn.ts'

export type Position = NonNullable<ReturnType<typeof position>>
export type Evidence = {
  row: ChartRow
  threshold: number
  residue?: number
  release: string
}

// No hand, session identifier, or even the actor's own face-down card in the URL.
// Within this bucket the exact private observation is matched locally.
export function publicKey(dealer: boolean, history: number[]) {
  return [Number(dealer), ...history.map(c => c >= 13 && c <= 25 ? 26 : c)].join('-')
}

export function packetSource(point: Position) {
  if (point.band.score.some(s => s !== 10) || point.history.length > 3) return
  return sources[point.band.tc]?.[Number(point.history.length === 3)]
}

export function packetPath(tc: number, key: string) {
  return '/practice/v1/' + practiceRelease + '/' + tc + '/' + key + '.bin'
}

export type Packet = {
  source: string
  key: string
  threshold: number
  residue: number
  nodes: [number[], ChartRow[]][]
}

export function selectEvidence(page: Packet, point: Position): Evidence | null {
  const source = packetSource(point)
  if (!source || page.source !== source.sha256 || page.key !== publicKey(point.dealer, point.history)
    || !Number.isFinite(page.threshold) || !Number.isFinite(page.residue)) throw Error('Wrong Practice page')
  const nodes = page.nodes.filter(([history]) => history.join() === point.history.join())
  if (!nodes.length) return null
  const rows = nodes[0][1].filter(r => r.hand.length === 3 && r.hand.every((card, i) => card === point.hand[i]))
  if (!rows.length) return null
  if (nodes.length !== 1 || rows.length !== 1 || !Array.isArray(rows[0].actions)) throw Error('Invalid Practice page')
  return { row: rows[0], threshold: page.threshold, residue: page.residue, release: practiceRelease }
}

export async function readPacket(point: Position) {
  const path = packetPath(point.band.tc, publicKey(point.dealer, point.history))
  const response = await fetch(path, {
    credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(5000),
  })
  if (!response.ok) throw Error('Practice download failed')
  const stream = response.body?.pipeThrough(new DecompressionStream('gzip'))
  if (!stream) throw Error('Empty Practice page')
  return selectEvidence(await new Response(stream).json(), point)
}
