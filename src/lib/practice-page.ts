import { practiceRelease, sources } from './practice-source.ts'
import { elevenPins } from './practice-pins.ts'
import type { ChartRow } from './study-data.ts'
import { inChartWindow, type position } from './learn.ts'

export type Position = NonNullable<ReturnType<typeof position>>
export type Evidence = {
  row: ChartRow
  threshold: number
  residue?: number
  release: string
  file?: string
}

// No hand, session identifier, or even the actor's own face-down card in the URL.
// Within this bucket the exact private observation is matched locally.
export function publicKey(dealer: boolean, history: number[]) {
  return [Number(dealer), ...history.map(c => c >= 13 && c <= 25 ? 26 : c)].join('-')
}

export function packetSource(point: Position) {
  const { score: [a, b], dealer, tc } = point.band
  if (!inChartWindow(point) || (dealer !== 0 && dealer !== 1)) return
  const deep = point.history.length >= 3
  if (a === 10 && b === 10) return sources[tc]?.[Number(deep)]
  if (a !== 11 && b !== 11) return
  // The charts put the player at eleven in seat zero. Mirror seats and
  // dealer together. At 11–11 both dealer-specific solves are published.
  const name = '11x' + (a === 11 ? b : a) + '-tc' + tc + '-d' + (a === 11 ? dealer : 1 - dealer)
  const hashes = elevenPins[name]
  if (!hashes) return
  return { file: name + (deep ? '-deep.json.gz' : '.json'), sha256: hashes[Number(deep)] }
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
  return { row: rows[0], threshold: page.threshold, residue: page.residue, release: practiceRelease,
    file: source.file.replace('-deep.json.gz', '.json') }
}

export async function readPacket(point: Position) {
  const source = packetSource(point)
  if (!source) throw Error('Unsupported Practice position')
  const key = publicKey(point.dealer, point.history)
  const path = point.band.score.includes(11)
    ? '/practice/v2/' + source.sha256 + '/' + key + '.bin'
    : packetPath(point.band.tc, key)
  const response = await fetch(path, {
    credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(5000),
  })
  if (!response.ok) throw Error('Practice download failed')
  const stream = response.body?.pipeThrough(new DecompressionStream('gzip'))
  if (!stream) throw Error('Empty Practice page')
  return selectEvidence(await new Response(stream).json(), point)
}
