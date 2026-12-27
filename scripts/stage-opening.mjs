// Build input only. The browser receives the verified files from this origin.
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { checkRelease } from '../src/lib/opening-locks.ts'

const [source, pin, directory] = process.argv.slice(2)
if (!/^[a-f0-9]{64}$/.test(pin) || new URL(source).protocol !== 'https:') {
  throw Error('Expected an HTTPS release directory and manifest SHA-256')
}

async function download(name, digest, size) {
  const res = await fetch(source + '/' + name, { redirect: 'error', signal: AbortSignal.timeout(60_000) })
  if (!res.ok) throw Error('Failed to fetch ' + name + ' (HTTP ' + res.status + ')')
  const bytes = Buffer.from(await res.arrayBuffer())
  if ((size !== undefined && bytes.length !== size) ||
      createHash('sha256').update(bytes).digest('hex') !== digest) {
    throw Error('Invalid browser release asset ' + name)
  }
  return bytes
}

const manifest = await download('release.json', pin)
const release = checkRelease(JSON.parse(manifest.toString()))
const files = new Map([release.worker, release.module, release.catalog].map(file => [file, undefined]))
for (const chunk of [...release.assets, release.index, release.warm]) files.set(chunk.file, chunk.bytes)
await mkdir(directory, { recursive: true })
const pending = files.entries()
async function stage() {
  for (const [file, size] of pending) {
    const data = await download(file, file.split('.')[0], size)
    await writeFile(join(directory, file), data, { flag: 'wx' })
  }
}
await Promise.all(Array.from({ length: 6 }, stage))
await writeFile(join(directory, 'release.json'), manifest, { flag: 'wx' })
console.log('Verified ' + files.size + ' node locking assets at ' + pin)
