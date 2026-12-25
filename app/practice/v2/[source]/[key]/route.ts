import { readPosition } from '../../../../../src/server/practice-grid'

export async function GET(_request: Request, context: { params: Promise<{ source: string; key: string }> }) {
  const { source, key } = await context.params
  try {
    const data = await readPosition('practice-grid', source, key)
    if (data) return new Response(new Uint8Array(data), { headers: {
      'Content-Type': 'application/octet-stream',
      'Cache-Control': 'public, max-age=31536000, immutable',
    } })
    return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }
}
