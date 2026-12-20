import { MoveTiming } from './move-timing.ts'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { loadSessionPayload, mutateSession } from './game-session.ts'

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })

const snapshot = {
  metadata: { human_player: 1, bot_player: 0, bot_kind: 'random' },
  state: { current_hand: {} },
  public_view: { winner: null },
  player_view: { player: 1 },
  legal_actions: [{ type: 'fold' }],
}

for (const operation of ['actions', 'start-hand/random', 'bot-turns', 'resume', 'session'] as const) {
  test(`${operation} uses one owned request for a complete snapshot`, async () => {
    const calls: string[] = []
    globalThis.fetch = async (input, init) => {
      calls.push(new URL(String(input)).pathname)
      const headers = new Headers(init?.headers)
      assert.equal(headers.get('x-truco-anonymous-subject'), 'owner')
      if (operation !== 'session') {
        assert.equal(init?.method, 'POST')
        assert.equal(headers.get('x-truco-session-snapshot'), 'true')
      }
      if (operation === 'actions') assert.deepEqual(JSON.parse(String(init?.body)), { type: 'fold' })
      return Response.json(snapshot)
    }
    const result = operation === 'session'
      ? await loadSessionPayload('table', { ownerSubject: 'owner', notice: 'updated' })
      : await mutateSession('table', 'owner', operation, operation === 'actions' ? { type: 'fold' } : undefined)
    assert.deepEqual(calls, [`/matches/table/${operation}`])
    assert.equal(result.humanPlayer, 1)
    assert.equal(result.botPlayer, 0)
    assert.equal(result.botKind, 'random')
    assert.deepEqual(result.state, snapshot.state)
    assert.deepEqual(result.playerView, snapshot.player_view)
    assert.deepEqual(result.publicView, snapshot.public_view)
    assert.deepEqual(result.legalActions, snapshot.legal_actions)
    assert.equal(result.notice, operation === 'session' ? 'updated' : null)
  })
}

test('a missing match does not fall back to separate reads', async () => {
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return Response.json({ code: 'MATCH_NOT_FOUND' }, { status: 404 })
  }
  await assert.rejects(loadSessionPayload('gone'), { code: 'MATCH_NOT_FOUND' })
  assert.equal(calls, 1)
})

test('a legacy action is applied exactly once before refreshing the table', async () => {
  const calls: string[] = []
  globalThis.fetch = async input => {
    const path = new URL(String(input)).pathname
    calls.push(path)
    if (path.endsWith('/meta')) return Response.json(snapshot.metadata)
    if (path.endsWith('/legal-actions')) return Response.json([])
    return Response.json({})
  }
  const result = await mutateSession('table', 'owner', 'actions', { type: 'fold' })
  assert.equal(result.humanPlayer, 1)
  assert.equal(calls.length, 6)
  assert.equal(calls.filter(path => path.endsWith('/actions')).length, 1)
})

test('action timings stay request-local and only include known numeric engine metrics', async () => {
  globalThis.fetch = async () => Response.json(snapshot, {
    headers: { 'server-timing': 'rust;dur=1.200, bot;dur=0.050, extra;dur=4, load;dur=1;desc="private"' },
  })
  const timing = new MoveTiming()
  await mutateSession('table', 'owner', 'actions', { type: 'fold' }, timing)
  const header = timing.header()
  assert.deepEqual(header.split(', ').map(item => item.split(';')[0]),
    ['web', 'identity', 'upstream', 'read', 'rust', 'bot'])
  assert.match(header, /rust;dur=1.200, bot;dur=0.050$/)
  assert.match(new MoveTiming().header(), /^web;dur=\d+\.\d{3}$/)
})

test('resume forwards the owner-bound save in the request body and returns a fresh checkpoint', async () => {
  globalThis.fetch = async (input, init) => {
    assert.equal(new URL(String(input)).pathname, '/matches/fixture/resume')
    assert.equal(new Headers(init?.headers).get('x-truco-anonymous-subject'), 'owner')
    assert.deepEqual(JSON.parse(String(init?.body)), { checkpoint: 'before' })
    return Response.json({ ...snapshot, metadata: { ...snapshot.metadata, bot_kind: 'solver' }, checkpoint: 'after' })
  }
  const restored = await mutateSession('fixture', 'owner', 'resume', { checkpoint: 'before' })
  assert.equal(restored.checkpoint, 'after')
})
