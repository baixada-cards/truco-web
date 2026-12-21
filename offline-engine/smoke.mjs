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
  const { state, publicView, playerView } = response.record.session
  if (state.current_hand) {
    const hand = state.current_hand.state
    const raiser = hand.hand_value === 1 && !hand.pending_raise ? null : hand.last_raised_by ?? null
    assert.equal(publicView.hand.last_raised_by, raiser)
    assert.equal(playerView.hand.public_state.last_raised_by, raiser)
  }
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

// Dante has shown J♣ after splitting the first two rounds. We still hold 2♦
// and know we win. On this deal the old worker countered six with nine.
{
  const matchId = 'local-zeca'
  let record = await call({ op: 'create', matchId, seed: 349, options: { botKind: 'zeca', startingDealer: 1 } })
  const act = async action => {
    record = await call({ op: 'action', matchId, seed: 0, previous: record, action })
  }
  await act({ type: 'play_face_up', card_id: 'p0c0' })
  await act({ type: 'accept_raise' })
  assert.equal(record.session.publicView.hand.last_raised_by, 1)
  // A pre-v2 save retains the raiser only in the authoritative deal.
  delete record.session.publicView.hand.last_raised_by
  delete record.session.playerView.hand.public_state.last_raised_by
  await act({ type: 'play_face_up', card_id: 'p0c1' })
  assert.equal(record.session.playerView.hand.public_state.last_raised_by, 1)
  const hand = record.session.state.current_hand.state
  assert.equal(hand.hands[1].length, 0)
  assert.equal(hand.current_round.plays[0].card.rank, 'J')
  assert.equal(hand.hands[0][0].rank, '2')
  await act({ type: 'raise', to: 6 })
  assert.equal(record.session.state.current_hand.state.pending_raise, null)
  assert.equal(record.session.state.current_hand.state.hand_value, 6)
}
