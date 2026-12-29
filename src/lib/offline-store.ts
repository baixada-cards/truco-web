import { capture, choice, evaluateDeal, type DealRecord, type MatchAnalysis } from './vega/match.ts'
import { equityRelease } from './vega/equity.ts'
import { release } from './vega/assets.ts'
import { handEntry } from './hand-history.ts'
import type { PracticeHand } from './practice-review.ts'
import type { SessionAction, SessionPayload } from './session-api.ts'
import { readRecentLiveMatch } from './live-recent-match.ts'
import { SessionRequestError } from './session-error.ts'
import { localFrame, makeScorebookMatch, visibleFrame, type Frame, type ScorebookMatch } from './scorebook.ts'
export type { Frame } from './scorebook.ts'

export type LocalRecord = { vega?: import('./vega/table.ts').Deal; session: SessionPayload; streams: unknown }
type Pending = {
  score: [number,number]; choices: DealRecord['choices']; deals: (DealRecord|null)[]
}
export type Save = { pending?:Pending; record: LocalRecord; revision: number; updatedAt: number }

function storageFailure(error: unknown): never {
  if (error instanceof SessionRequestError || (error instanceof Error && error.name === 'AbortError')) throw error
  throw new SessionRequestError('Local storage unavailable', 'LOCAL_STORAGE_UNAVAILABLE')
}

let database: Promise<IDBDatabase> | undefined
function open() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('truco-local', 2)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains('matches')) db.createObjectStore('matches')
      if (!db.objectStoreNames.contains('frames')) db.createObjectStore('frames')
      if (!db.objectStoreNames.contains('scorebook')) db.createObjectStore('scorebook')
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

// Deal again starts another hosted match. Link those deals locally, even
// across a match point, without sending their IDs in the Lab URL.
export async function readHandFrames(id: string) {
  const groups = [await readFrames(id)]
  const seen = new Set([id])
  let row = await read<ScorebookMatch | undefined>('scorebook', store => store.get(id))
  while (row?.previousDeal && !seen.has(row.previousDeal)) {
    const previous = row.previousDeal
    seen.add(previous)
    row = await read<ScorebookMatch | undefined>('scorebook', store => store.get(previous))
    if (!row?.drill?.complete) break
    groups.push(await readFrames(previous))
  }
  return groups.reverse().flat()
}

// Version-one browsers only saved engine checkpoints. Keep their results and
// replays readable, while counting player decisions only when observed.
export async function listScorebook(): Promise<ScorebookMatch[]> {
  const db = await open()
  return new Promise<ScorebookMatch[]>((resolve, reject) => {
    const tx = db.transaction(['matches', 'scorebook'])
    const saved = tx.objectStore('matches').getAll()
    const history = tx.objectStore('scorebook').getAll()
    tx.oncomplete = () => {
      const entries = new Map<string, ScorebookMatch>((history.result as ScorebookMatch[]).map(match => [match.id, match]))
      // A Learn game saved before practice was tracked still has a mode in Resume.
      const recent = readRecentLiveMatch(true)
      const active = recent?.learn && entries.get(recent.matchId)
      if (active && !active.outcome && active.opponent === 'solver') active.practice = true
      for (const save of saved.result as Save[]) {
        const session = save.record.session
        if (!entries.has(session.matchId)) entries.set(session.matchId,
          makeScorebookMatch(session, 'local', save.updatedAt, save.revision))
      }
      resolve([...entries.values()].sort((a, b) => b.updatedAt - a.updatedAt))
    }
    tx.onabort = () => reject(tx.error)
  }).catch(storageFailure)
}

// Never hold a transaction open across a worker call. Compare the version and
// commit the checkpoint, replay frame and scorebook summary atomically.
export async function commitSave(id: string, revision: number, record?: LocalRecord, signal?: AbortSignal, action?: SessionAction,
  start?: import('./session-api.ts').CreateBotSessionOptions) {
  const db = await open()
  signal?.throwIfAborted()
  let completed = -1
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['matches', 'frames', 'scorebook'], 'readwrite')
    const matches = tx.objectStore('matches')
    const frames = tx.objectStore('frames')
    const history = tx.objectStore('scorebook')
    const request = matches.get(id)
    request.onsuccess = () => {
      if (signal?.aborted || (request.result?.revision ?? 0) !== revision) {
        tx.abort()
      } else if (record) {
        const existing = history.get(id)
        existing.onsuccess = () => {
          if (signal?.aborted) { tx.abort(); return }
          const updatedAt = Date.now()
          const saved:Save = { record, revision: revision + 1, updatedAt }
          frames.put({ ...localFrame(record.session, action), study: handEntry(record.session) }, [id, revision + 1])
          const match = makeScorebookMatch(record.session, 'local', updatedAt, revision + 1, existing.result, action)
          if (record.vega?.version) match.opponentVersion = record.vega.version
          if (record.vega?.practice) {
            match.practice = true
            const recent = readRecentLiveMatch(true)
            const drill = start ? start.drill : recent?.matchId === id ? recent.drill : existing.result?.drill
            if (drill) {
              match.drill = { ...drill, complete: !record.session.publicView.hand_in_progress }
              match.previousDeal = start?.previousDeal ?? existing.result?.previousDeal
            } else delete match.drill
          }
          // Keep constrained starts excluded even after an unlock. Older
          // saves lack the opening deals, so never report a partial match.
          if (release === equityRelease && !match.drill && !start?.drill && (!revision || request.result?.pending)) {
            try {
              const prior:Save|undefined = request.result
              const opening=record.session.publicView
              const pending:Pending = prior?.pending ?? {
                score: opening.hand_in_progress ? [opening.score[0],opening.score[1]] : start?.learn ? (start.practiceOpening ?? '10x10').split('x').map(Number) as [number,number] : [0,0],
                choices: [], deals: [],
              }
              if (!prior && !opening.hand_in_progress && record.session.humanPlayer === 1) pending.score.reverse()
              if (action && prior) pending.choices.push(choice(prior.record.session,action,pending.choices.at(-1)))
              const report:MatchAnalysis = existing.result?.analysis ?? {release:equityRelease,hands:[]}
              if (report.release !== equityRelease) throw Error('Different reference release')
              const view=record.session.publicView
              if (!view.hand_in_progress) {
                const deal=capture(record.session,pending.score,pending.choices)
                pending.deals.push(deal)
                pending.score=[view.score[0],view.score[1]]
                pending.choices=[]
                completed=report.hands.push(null)-1
              }
              match.analysis=report
              saved.pending=pending
            } catch {
              // An incomplete record must never block the engine transaction.
              completed=-1
            }
          }
          matches.put(saved,id)
          history.put(match, id)
        }
      } else {
        matches.delete(id)
        frames.delete(range(id))
        history.delete(id)
      }
    }
    tx.oncomplete = () => {
      resolve()
      if (completed>=0) void processHand(id,completed).catch(()=>{})
    }
    tx.onabort = () => reject(signal?.reason ?? tx.error ?? changed())
  }).catch(storageFailure)
}

function snapshotKey(frame: Frame) {
  // Keep the same identity for pre-upgrade saves and resumed snapshots.
  return JSON.stringify({ ...frame, study: undefined, action: undefined, raiseTo: undefined, dealer: undefined, winners: undefined, raisedBy: undefined })
}

/** Hosted games store only the visible table and compact statistics. */
export async function recordHostedSnapshot(session: SessionPayload, action?: SessionAction, options?: { started?: boolean; practice?: boolean; previousDeal?: string; drill?: import('./practice-drill.ts').Drill }) {
  if (session.matchId.startsWith('local-')) return
  const db = await open()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['scorebook', 'frames'], 'readwrite')
    const history = tx.objectStore('scorebook')
    const frames = tx.objectStore('frames')
    const id = session.matchId
    const request = history.get(id)
    const next = { ...visibleFrame(session, action), study: handEntry(session) }
    request.onsuccess = () => {
      const previous: ScorebookMatch | undefined = request.result
      if (previous?.outcome || previous?.score.some((score, player) => score > session.publicView.score[player === 0 ? session.humanPlayer : session.botPlayer])) return
      const recent = previous ? readRecentLiveMatch(true) : null
      const practice = previous?.practice || options?.practice || (recent?.learn && recent.matchId === id)
      const write = () => {
        const frameCount = (previous?.frameCount ?? 0) + 1
        frames.put(next, [id, frameCount])
        const match = makeScorebookMatch(session, 'hosted', Date.now(), frameCount, previous, action)
        if (practice) match.practice = true
        const drill = options?.started ? options.drill : recent?.matchId === id ? recent.drill : previous?.drill
        if (practice && drill && options?.previousDeal) match.previousDeal = options.previousDeal
        if (practice && drill) match.drill = { ...drill, complete: !session.publicView.hand_in_progress }
        history.put(match, id)
      }
      if (!previous) {
        if (session.botKind === 'solver') {
          if (!options?.started) return
          if (!options.practice && (next.score[0] !== 10 || next.score[1] !== 10)) return
        }
        write()
        return
      }
      const last = frames.get([id, previous.frameCount])
      last.onsuccess = () => {
        if (!last.result || snapshotKey(last.result) !== snapshotKey(next)) write()
        else if (practice && !previous.practice) history.put({ ...previous, practice: true }, id)
      }
    }
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  }).catch(storageFailure)
}

export async function removeScorebookMatch(id: string) {
  if (id.startsWith('local-')) {
    const save = await readSave(id)
    if (save) await commitSave(id, save.revision)
    return
  }
  const db = await open()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['scorebook', 'frames'], 'readwrite')
    tx.objectStore('scorebook').delete(id)
    tx.objectStore('frames').delete(range(id))
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  }).catch(storageFailure)
}

// Only completed Practice hands can add comparisons. Use the same transaction
// and lifetime as the match so late downloads cannot resurrect deleted games.
export async function savePracticeHand(matchId: string, hand: PracticeHand) {
  const db = await open()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('scorebook', 'readwrite')
    const store = tx.objectStore('scorebook')
    const request = store.get(matchId)
    request.onsuccess = () => {
      const match: ScorebookMatch | undefined = request.result
      if (!match?.practice || match.opponent !== 'solver') return
      // A future browser session cannot be waiting on this page's promise.
      const archived: PracticeHand = { ...hand, decisions: hand.decisions.map(d =>
        d.analysis === 'pending' ? { ...d, analysis: 'unavailable' } : d) }
      const reviews = match.reviews ?? []
      const index = reviews.findIndex(h => h.id === hand.id)
      if (index < 0) reviews.push(archived)
      else reviews[index] = archived
      store.put({ ...match, reviews }, matchId)
    }
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })
}


// The background evaluator never holds a transaction during a fetch or
// changes a save revision. Read both latest objects before patching one hand.
const running = new Map<string,Promise<void>>()
export const analysisEvent = 'truco-match-analysis'
function processHand(id:string,index:number) {
  const key=id+'/'+index
  const task=running.get(key)
  if(task) return task
  const job=(async()=>{
    const deal=(await readSave(id))?.pending?.deals[index]
    if(!deal || release!==equityRelease) return
    const result=await evaluateDeal(deal)
    const db=await open()
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction(['matches','scorebook'],'readwrite')
      const matches=tx.objectStore('matches'), book=tx.objectStore('scorebook')
      const slot=matches.get(id), row=book.get(id)
      row.onsuccess=()=>{
        const save:Save|undefined=slot.result
        const match:ScorebookMatch|undefined=row.result
        if(!save?.pending?.deals[index] || match?.analysis?.release!==equityRelease ||
            match.analysis.hands[index]!==null) return
        match.analysis.hands[index]=result
        save.pending.deals[index]=null
        matches.put(save,id)
        book.put(match,id)
      }
      tx.oncomplete=()=>resolve()
      tx.onabort=()=>reject(tx.error)
    })
    window.dispatchEvent(new CustomEvent(analysisEvent,{detail:id}))
  })().finally(()=>running.delete(key))
  running.set(key,job)
  return job
}

export async function finishAnalysis(id:string) {
  const lookup=()=>read<ScorebookMatch|undefined>('scorebook',s=>s.get(id))
  const match=await lookup()
  const report=match?.analysis
  if(!match?.outcome || !report || match.drill) return
  if(report.hands.includes(null)) {
    if(report.release!==release || release!==equityRelease) throw Error('Unavailable reference release')
    for(const [index,hand] of report.hands.entries()) if(!hand) await processHand(id,index)
    return (await lookup())?.analysis
  }
  return report
}

export const readScorebookMatch = (id: string) => read<ScorebookMatch | undefined>('scorebook', s => s.get(id))

// Do not resurrect a deleted match or overwrite newly saved analysis.
export async function saveMatchReport(original: ScorebookMatch, report: NonNullable<ScorebookMatch['report']>) {
  const db = await open()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('scorebook', 'readwrite')
    const book = tx.objectStore('scorebook')
    const request = book.get(original.id)
    request.onsuccess = () => {
      const row: ScorebookMatch | undefined = request.result
      if (!row?.outcome || row.updatedAt !== original.updatedAt || row.frameCount !== original.frameCount) return
      row.report = report
      book.put(row, row.id)
    }
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })
}
