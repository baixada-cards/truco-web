import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  shouldClearBrokenMatchQuery,
  toLiveSessionFailure,
} from './live-session-failures.ts'
import { SessionRequestError } from './session-api.ts'

test('broken resume links map to explicit recovery guidance', () => {
  const expired = toLiveSessionFailure(new SessionRequestError('gone', 'MATCH_EXPIRED', 410))
  const forbidden = toLiveSessionFailure(new SessionRequestError('locked', 'MATCH_FORBIDDEN', 403))

  assert.equal(shouldClearBrokenMatchQuery(expired.code), true)
  assert.match(expired.description, /Start a fresh match/i)
  assert.equal(shouldClearBrokenMatchQuery(forbidden.code), true)
  assert.equal(forbidden.title, 'Match unavailable')
  assert.match(forbidden.description, /could not be opened here/i)
})

test('engine outages do not look like broken resume links', () => {
  const timeout = toLiveSessionFailure(new SessionRequestError('slow', 'ENGINE_TIMEOUT', 504))

  assert.equal(shouldClearBrokenMatchQuery(timeout.code), false)
  assert.match(timeout.description, /Retry in a moment/i)
})

test('unprocessable engine requests get a deliberate recovery category', () => {
  const rejected = toLiveSessionFailure(
    new SessionRequestError('Engine request failed (422)', undefined, 422),
  )

  assert.equal(rejected.code, 'ENGINE_REJECTED_REQUEST')
  assert.equal(rejected.status, 422)
  assert.equal(shouldClearBrokenMatchQuery(rejected.code), false)
})

test('an exhausted shared key nudges toward bring-your-own-key', () => {
  const byCode = toLiveSessionFailure(
    new SessionRequestError('over cap', 'LLM_PROVIDER_EXHAUSTED', 402),
  )
  assert.equal(byCode.code, 'LLM_PROVIDER_EXHAUSTED')
  assert.match(byCode.description, /your own key/i)
  assert.equal(shouldClearBrokenMatchQuery(byCode.code), false)

  // even without the explicit code, a bare 402 falls back to the same category
  const byStatus = toLiveSessionFailure(new SessionRequestError('402', undefined, 402))
  assert.equal(byStatus.code, 'LLM_PROVIDER_EXHAUSTED')
})

test('capacity and rate errors retain their distinct recovery details', () => {
  const match = { match_id: 'table-2', score: { '0': 5, '1': 9 }, bot_kind: 'heuristic', human_player: 1, idle_seconds: 120 }
  const capacity = toLiveSessionFailure(new SessionRequestError('Full', 'SESSION_LIMIT_REACHED', 429, {
    code: 'SESSION_LIMIT_REACHED',
    details: { matches: [match, { match_id: 'incomplete' }] },
  }))
  assert.equal(capacity.code, 'SESSION_LIMIT_REACHED')
  assert.deepEqual(capacity.capacityMatches, [match])
  assert.equal(capacity.retryAt, undefined)

  const before = Date.now()
  const rate = toLiveSessionFailure(new SessionRequestError('Wait', 'RATE_LIMITED', 429, {
    code: 'RATE_LIMITED',
    details: { retry_after_seconds: 15 },
  }))
  assert.equal(rate.code, 'RATE_LIMITED')
  assert.ok(rate.retryAt != null && rate.retryAt >= before + 15_000 && rate.retryAt <= Date.now() + 15_000)
  assert.equal(rate.capacityMatches, undefined)

  const legacy = toLiveSessionFailure(new SessionRequestError('Full', 'SESSION_LIMIT_REACHED', 429))
  assert.equal(legacy.code, 'SESSION_LIMIT_REACHED')
  assert.equal(legacy.capacityMatches, undefined)
})
