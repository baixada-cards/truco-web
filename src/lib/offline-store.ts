import type { SessionPayload, StatePlay } from './session-api.ts'
import { SessionRequestError } from './session-error.ts'

export type LocalRecord = { session: SessionPayload; streams: unknown }
export type Save = { record: LocalRecord; revision: number; updatedAt: number }
export type Frame = {
  score: SessionPayload['publicView']['score']
  rounds: StatePlay[][]
  stake?: number
  turnup?: { rank: string; suit: string }
}

function frame({ state, publicView }: SessionPayload): Frame {
  const hand = state.current_hand?.state
  const rounds = hand ? [...hand.completed_rounds, hand.current_round] : []
  return {
    score: publicView.score, stake: hand?.hand_value, turnup: hand?.turnup,
    rounds: rounds.map(round => round.plays).filter(plays => plays.length),
  }
}

function storageFailure(error: unknown): never {
  if (error instanceof SessionRequestError || (error instanceof Error && error.name === 'AbortError')) throw error
  throw new SessionRequestError('Local storage unavailable', 'LOCAL_STORAGE_UNAVAILABLE')
}

let database: Promise<IDBDatabase> | undefined
function open() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('truco-local', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('matches')
      request.result.createObjectStore('frames')
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => { db.close(); database = undefined }
      db.onclose = () => { database = undefined }
      resolve(db)
    }
  }).catch(error => { database = undefined; storageFailure(error) })
}

async function read<T>(store: string, query: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await open()
  return new Promise<T>((resolve, reject) => {
    const request = query(db.transaction(store).objectStore(store))
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  }).catch(storageFailure)
}

const range = (id: string) => IDBKeyRange.bound([id, 0], [id, Infinity])
export const readSave = (id: string) => read<Save | undefined>('matches', store => store.get(id))
export const listSaves = () => read<Save[]>('matches', store => store.getAll())
export const readFrames = (id: string) => read<Frame[]>('frames', store => store.getAll(range(id)))
export const changed = () => new SessionRequestError('Match changed in another tab', 'MATCH_CHANGED', 409)

// Never hold a transaction open across a worker call. Compare the version and
// commit both the checkpoint and replay frame in one read/write transaction.
export async function commitSave(id: string, revision: number, record?: LocalRecord, signal?: AbortSignal) {
  const db = await open()
  signal?.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['matches', 'frames'], 'readwrite')
    const matches = tx.objectStore('matches')
    const frames = tx.objectStore('frames')
    const request = matches.get(id)
    request.onsuccess = () => {
      if (signal?.aborted || (request.result?.revision ?? 0) !== revision) {
        tx.abort()
      } else if (record) {
        matches.put({ record, revision: revision + 1, updatedAt: Date.now() }, id)
        frames.put(frame(record.session), [id, revision + 1])
      } else {
        matches.delete(id)
        frames.delete(range(id))
      }
    }
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(signal?.reason ?? tx.error ?? changed())
  }).catch(storageFailure)
}
