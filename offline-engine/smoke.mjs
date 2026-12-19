// Run the shipped worker and WASM together. Supply only the browser APIs
// needed for its fetch and message boundary in this standalone Node process.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const bytes = await readFile(new URL('../public/offline/engine.wasm', import.meta.url))
globalThis.fetch = async path => {
  assert.equal(path, '/offline/engine.wasm')
  return new Response(bytes)
}
let response
globalThis.self = { postMessage: message => { response = message } }
await import('../public/offline/worker.js')

let id = 0
async function call(request) {
  await self.onmessage({ data: { id: ++id, request } })
  assert.equal(response.id, id)
  assert.equal(response.error, undefined)
  assert.equal(response.record.session.matchId, request.matchId)
  return response.record
}

for (const botKind of ['bento', 'zeca', 'lucia', 'helena', 'random', 'simple', 'heuristic']) {
  const matchId = 'local-' + botKind
  let record = await call({ op: 'create', matchId, seed: 42, options: { botKind, startingDealer: 1 } })
  assert.equal(record.session.botKind, botKind)
  assert.equal(record.session.state.current_hand.state.hands[0].length, 3)
  const legacy = ['random', 'simple', 'heuristic'].includes(botKind)
  if (legacy) {
    // Legacy saves have just the seed and RNG positions in their streams.
    delete record.streams.memory
  } else {
    assert.ok(record.streams.memory)
  }
  const memory = legacy ? null : structuredClone(record.streams.memory)
  const memoryFields = { raise: 'raises', fold: 'folds', accept_raise: 'accepts',
    play_face_up: 'face_up_plays', play_face_down: 'face_down_plays' }
  for (let i = 0; i < 250 && record.session.publicView.winner == null; i++) {
    const { publicView, legalActions } = record.session
    const op = !publicView.hand_in_progress ? 'deal' : publicView.current_player === 1 ? 'advance' : 'action'
    const action = op === 'action'
      ? (i % 4 === 0 && legalActions.find(action => action.type === 'raise')) || legalActions[0]
      : undefined
    record = await call({
      op, matchId, previous: record, seed: 0, options: { deferBotEleven: true }, action,
    })
    if (memory) {
      const field = memoryFields[action?.type]
      if (field) memory[field]++
      assert.deepEqual(record.streams.memory, memory)
    }
  }
  assert.notEqual(record.session.publicView.winner, null, botKind + ' did not finish')
}
console.log('Offline WASM full matches passed for all four personas and three legacy bots')
