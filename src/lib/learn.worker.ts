import { matchesBand, type Band } from './learn.ts'
import type { ChartDoc, ChartNode } from './study-data.ts'

// Keep the multi-megabyte chart off the render thread. Only rows for the
// player's three cards are returned. No hand or action is sent to the host.
async function load(url: string, band: Band, hand: number[], dealer: boolean) {
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) })
  if (!res.ok) throw Error()
  const buf = await res.arrayBuffer()
  const bytes = new Uint8Array(buf)
  const text = bytes[0] === 31 && bytes[1] === 139
    ? await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
    : new TextDecoder().decode(bytes)
  // The compact v1 deep window exceeds 70 MB decoded. Parse one node at
  // a time to avoid retaining the entire object graph on mobile.
  const start = text.indexOf('"nodes":[')
  const end = text.lastIndexOf('],"score":')
  const key = hand.join()
  const rows: ChartNode[] = []
  function keep(node: ChartNode) {
    if (node.is_dealer !== dealer) return
    const row = node.rows.find(r => r.hand.join() === key)
    if (row) rows.push({ ...node, rows: [row] })
  }
  let doc: ChartDoc
  if (start >= 0 && end > start && text.startsWith('{"history":', start + 9)) {
    doc = JSON.parse(text.slice(0, start + 9) + text.slice(end))
    let cursor = start + 9
    while (cursor < end) {
      const next = text.indexOf(',{"history":', cursor)
      const stop = next < 0 ? end : next
      keep(JSON.parse(text.slice(cursor, stop)))
      cursor = stop + 1
    }
  } else {
    doc = JSON.parse(text)
    doc.nodes.forEach(keep)
  }
  if (doc.format !== 'study-chart/v1' || !matchesBand(doc, band)) throw Error()
  return { nodes: rows, threshold: doc.certificate?.assert_qgap_pp ?? 1, residue: doc.certificate?.purify_max_prob }
}

self.onmessage = ({ data }) => {
  void load(data.url, data.band, data.hand, data.dealer)
    .then(result => self.postMessage(result))
    .catch(() => self.postMessage(null))
}
