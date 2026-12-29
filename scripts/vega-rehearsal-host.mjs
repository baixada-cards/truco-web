// Keep the browser origin constant across a rollout. Two independently
// started loopback builds and their pinned packs remain available throughout.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream, readFileSync, statSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { connect } from 'node:net'
import { dirname, join } from 'node:path'

export const origin = 'http://127.0.0.1:3310'

function catalog(path, digest, format, port) {
  const bytes = readFileSync(path)
  assert.match(digest, /^[a-f0-9]{64}$/)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), digest)
  const root = JSON.parse(bytes)
  assert.equal(root.format, format)
  const packs = new Map([['eleven.bin', root.eleven.length], ['openings.bin', root.openings.length]])
  for (const key of ['0-0-0', '10-10-0']) packs.set(key + '.bin', root.ordinary[key].length)
  const dir = dirname(path)
  const filePath = file => join(dir, file === 'openings.bin' && !root.complete ? 'sample.bin' : file)
  for (const [file, length] of packs) assert.equal(statSync(filePath(file)).size, length, file)
  return { bytes, packs, filePath, port, digest, complete: root.complete }
}

export async function serve(oldPath, oldPin, candidatePath, candidatePin) {
  const versions = {
    old: catalog(oldPath, oldPin, 2, 3311),
    candidate: catalog(candidatePath, candidatePin, 3, 3312),
  }
  const state = { active: 'old', versions, reads: [], blocked: false, dropNext: false }
  const server = createServer((req, res) => {
    if (req.headers.host !== '127.0.0.1:3310' || !req.url.startsWith('/')) return res.writeHead(403).end()
    const match = /^\/(old|candidate)\/([^/]+)$/.exec(req.url)
    if (!match) {
      const port = versions[state.active].port
      const upstream = request({ host: '127.0.0.1', port, path: req.url, method: req.method,
        headers: { ...req.headers, host: '127.0.0.1:' + port } }, response => {
        res.writeHead(response.statusCode, response.headers)
        response.pipe(res)
      })
      upstream.on('error', () => res.writeHead(502).end())
      req.pipe(upstream)
      return
    }
    const [, version, file] = match
    const { bytes, packs, filePath } = versions[version]
    const range = req.headers.range
    state.reads.push({ version, file, range })
    if (req.headers.cookie || req.headers.authorization) {
      state.credentials = true
      return res.writeHead(403).end()
    }
    res.setHeader('Cache-Control', 'no-store')
    if (state.blocked) return res.writeHead(503).end()
    if (file === 'release.json') return res.writeHead(200, { 'Content-Length': bytes.length }).end(bytes)
    const size = packs.get(file)
    if (!size) return res.writeHead(404).end()
    const span = /^bytes=(\d+)-(\d+)$/.exec(range)
    if (!span) return res.writeHead(416).end()
    const start = Number(span[1])
    const end = Number(span[2])
    const length = end - start + 1
    if (start > end || end >= size || length > 2 ** 21) return res.writeHead(416).end()
    if (state.dropNext && file === '0-0-0.bin') {
      state.dropNext = false
      return res.destroy()
    }
    res.writeHead(206, { 'Content-Length': length, 'Content-Range': 'bytes ' + start + '-' + end + '/' + size })
    const stream = createReadStream(filePath(file), { start, end })
    stream.on('error', () => res.destroy())
    stream.pipe(res)
  })
  // Next dev waits for its hot-reload socket before it hydrates the UI.
  server.on('upgrade', (req, client, head) => {
    if (req.headers.host !== '127.0.0.1:3310' || !req.url.startsWith('/_next/')) return client.destroy()
    const port = versions[state.active].port
    const upstream = connect(port, '127.0.0.1', () => {
      upstream.write('GET ' + req.url + ' HTTP/1.1\r\n' +
        req.rawHeaders.reduce((lines, value, i, all) => i % 2 ? lines : lines + value + ': ' + all[i+1] + '\r\n', '') + '\r\n')
      upstream.write(head)
      client.pipe(upstream).pipe(client)
    })
    client.on('error', () => upstream.destroy())
    upstream.on('error', () => client.destroy())
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(3310, '127.0.0.1', resolve)
  })
  return { state, close: () => server.close() }
}
