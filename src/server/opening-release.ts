import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { checkRelease } from '../lib/opening-locks.ts'
import { studyLabRouteEnabled } from './study-lab-config.ts'

type Env = Readonly<Record<string, string | undefined>>

export function openingEnabled(env: Env = process.env) {
  return studyLabRouteEnabled(env) && isAbsolute(env.STUDY_OPENING_LOCKS_DIR ?? '') &&
    /^[a-f0-9]{64}$/.test(env.STUDY_OPENING_LOCKS_SHA256 ?? '')
}

export async function openingAsset(file: string, env: Env = process.env) {
  if (!openingEnabled(env)) return new Response(null, { status: 404 })
  const root = env.STUDY_OPENING_LOCKS_DIR!
  const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex')
  try {
    const release = await readFile(/* turbopackIgnore: true */ join(root, 'release.json'))
    if (hash(release) !== env.STUDY_OPENING_LOCKS_SHA256) throw Error('Release mismatch')
    const m = checkRelease(JSON.parse(release.toString()))
    const index = file === 'release.json'
    const chunk = [...m.assets, m.index, m.warm].find(a => a.file === file)
    if (!index && !chunk && ![m.catalog, m.worker, m.module].includes(file)) {
      return new Response(null, { status: 404 })
    }
    const data = index ? release : await readFile(/* turbopackIgnore: true */ join(root, file))
    if ((!index && hash(data) !== file.split('.')[0]) || (chunk && data.length !== chunk.bytes)) {
      throw Error('Content mismatch')
    }
    const type = file === m.worker ? 'text/javascript' : file === m.module ? 'application/wasm'
      : chunk ? 'application/octet-stream' : 'application/json'
    const headers = new Headers({
      'Content-Type': type,
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Cache-Control': index ? 'no-store' : 'private, max-age=31536000, immutable, no-transform',
      'X-Content-Type-Options': 'nosniff',
    })
    return new Response(new Uint8Array(data), { headers })
  } catch {
    return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }
}
