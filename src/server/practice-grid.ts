import { open, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { elevenPins } from '../lib/practice-pins.ts'

const sources = new Set(Object.values(elevenPins).flat())

async function read(file: FileHandle, start: number, length: number) {
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(length) ||
    length <= 0 || length > 131072) throw Error('Invalid Practice extent')
  const data = Buffer.alloc(length)
  for (let offset = 0; offset < length;) {
    const { bytesRead } = await file.read(data, offset, length - offset, start + offset)
    if (!bytesRead) throw Error('Truncated Practice data')
    offset += bytesRead
  }
  return data
}

// The URL can only identify a pinned chart and a public line. No player,
// session, or private holding participates in the lookup.
export async function readPosition(root: string, source: string, key: string) {
  if (!sources.has(source) || !/^[01](?:-(?:[0-9]|1[0-2]|26|33)){0,4}\.bin$/.test(key)) return null
  const file = await open(join(root, source + '.pack'), 'r')
  try {
    const size = (await read(file, 0, 4)).readUInt32LE()
    const offsets = JSON.parse((await read(file, 4, size)).toString('utf8'))
    const entry = offsets[key.slice(0, -4)]
    if (!entry) return null
    return await read(file, 4 + size + entry[0], entry[1])
  } finally {
    await file.close()
  }
}
