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

for (const botKind of ['random', 'simple', 'heuristic']) {
  const matchId = 'local-' + botKind
  let record = await call({ op: 'create', matchId, seed: 42, options: { botKind, startingDealer: 1 } })
  assert.equal(record.session.state.current_hand.state.hands[0].length, 3)
  for (let i = 0; i < 250 && record.session.publicView.winner == null; i++) {
    const { publicView, legalActions } = record.session
    const op = !publicView.hand_in_progress ? 'deal' : publicView.current_player === 1 ? 'advance' : 'action'
    record = await call({
      op, matchId, previous: record, seed: 0, options: { deferBotEleven: true },
      action: op === 'action' ? legalActions[0] : undefined,
    })
  }
  assert.notEqual(record.session.publicView.winner, null, botKind + ' did not finish')
}
console.log('Offline WASM full matches passed for all three local bots')
