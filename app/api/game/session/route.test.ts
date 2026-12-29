import { localVega } from '../../../../src/lib/vega/assets.ts'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { NextResponse } from 'next/server.js'

import { POST } from './route.ts'
import { POST as resumeSession } from './[matchId]/resume/route.ts'
import { setAnonymousSubjectCookie } from '../../../../src/server/anonymous-subject.ts'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

test('create session returns 429 payload when active match quota is exceeded', async () => {
  const fetchCalls: string[] = []
  const matches = [{
    match_id: 'in-progress',
    score: { '0': 5, '1': 3 },
    bot_kind: 'heuristic',
    human_player: 0,
    idle_seconds: 90,
  }]

  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    fetchCalls.push(url)

    assert.match(url, /\/bot-matches$/)
    assert.equal(init?.method, 'POST')

    return jsonResponse(429, {
      code: 'SESSION_LIMIT_REACHED',
      message: 'too many active matches for this browser',
      matches,
    })
  }

  const response = await POST(
    new Request('http://localhost/api/game/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ humanPlayer: 0, startingDealer: 1 }),
    }),
  )

  assert.equal(response.status, 429)
  assert.deepEqual(await response.json(), {
    code: 'SESSION_LIMIT_REACHED',
    message: 'too many active matches for this browser',
    details: {
      code: 'SESSION_LIMIT_REACHED',
      message: 'too many active matches for this browser',
      matches,
    },
  })
  assert.equal(fetchCalls.length, 1)
})

test('repeated create attempts return the route-level RATE_LIMITED payload', async () => {
  const ownerSubjects: string[] = []
  let createAttemptCount = 0

  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url

    if (url.endsWith('/bot-matches')) {
      createAttemptCount += 1
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        human_player: 0 | 1
        owner_subject?: string
      }

      assert.ok(body.owner_subject)
      ownerSubjects.push(body.owner_subject)

      if (createAttemptCount === 1) {
        return jsonResponse(200, {
          match_id: 'match-1',
          human_player: body.human_player,
          bot_player: body.human_player === 0 ? 1 : 0,
          state: { id: 'match-1' },
          public_view: { hand: null, winner: null },
        })
      }

      return jsonResponse(429, {
        code: 'RATE_LIMITED',
        message: 'too many matches created recently for this browser',
        retry_after_seconds: 45,
      })
    }

    if (url.endsWith('/matches/match-1/start-hand/random')) {
      return jsonResponse(200, { ok: true })
    }

    if (url.endsWith('/matches/match-1/public-view')) {
      return jsonResponse(200, { board: 'public' })
    }

    if (url.endsWith('/matches/match-1/players/0/view')) {
      return jsonResponse(200, { board: 'player' })
    }

    if (url.endsWith('/matches/match-1/legal-actions')) {
      return jsonResponse(200, [])
    }

    if (url.endsWith('/matches/match-1/session')) return new Response(null, { status: 404 })
    if (url.endsWith('/matches/match-1/meta')) {
      return jsonResponse(200, {
        human_player: 0,
        bot_player: 1,
      })
    }

    if (url.endsWith('/matches/match-1')) {
      return jsonResponse(200, { id: 'match-1' })
    }

    throw new Error(`Unexpected fetch: ${url}`)
  }

  const firstResponse = await POST(
    new Request('http://localhost/api/game/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ humanPlayer: 0, startingDealer: 1 }),
    }),
  )

  assert.equal(firstResponse.status, 200)
  const cookie = firstResponse.headers.get('set-cookie')
  assert.ok(cookie)

  const secondResponse = await POST(
    new Request('http://localhost/api/game/session', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie,
      },
      body: JSON.stringify({ humanPlayer: 1, startingDealer: 0 }),
    }),
  )

  assert.equal(secondResponse.status, 429)
  assert.deepEqual(await secondResponse.json(), {
    code: 'RATE_LIMITED',
    message: 'too many matches created recently for this browser',
    details: {
      code: 'RATE_LIMITED',
      message: 'too many matches created recently for this browser',
      retry_after_seconds: 45,
    },
  })
  assert.equal(createAttemptCount, 2)
  assert.equal(ownerSubjects.length, 2)
  assert.equal(ownerSubjects[1], ownerSubjects[0])
})

test('create session rejects unavailable LLM providers before creating a match', async () => {
  const fetchCalls: string[] = []

  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    fetchCalls.push(url)

    if (url.endsWith('/engine/llm-providers')) {
      assert.equal(init?.method, undefined)
      return jsonResponse(200, [
        {
          provider: 'openai',
          enabled: false,
          default_model: null,
          models: [],
          note: 'OpenAI credentials are not configured on this service.',
        },
      ])
    }

    throw new Error(`Unexpected fetch: ${url}`)
  }

  const response = await POST(
    new Request('http://localhost/api/game/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        humanPlayer: 0,
        startingDealer: 1,
        botKind: 'openai',
        botModel: 'gpt-4.1-mini',
      }),
    }),
  )

  assert.equal(response.status, 409)
  assert.deepEqual(await response.json(), {
    code: 'BOT_PROVIDER_UNAVAILABLE',
    message: 'OpenAI credentials are not configured on this service.',
    details: {
      provider: 'openai',
      requested_model: 'gpt-4.1-mini',
    },
  })
  assert.deepEqual(fetchCalls, ['http://127.0.0.1:4000/engine/llm-providers'])
})

test('create session requires an LLM model when a provider is selected', async () => {
  const fetchCalls: string[] = []

  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    fetchCalls.push(url)

    if (url.endsWith('/engine/llm-providers')) {
      assert.equal(init?.method, undefined)
      return jsonResponse(200, [
        {
          provider: 'anthropic',
          enabled: true,
          default_model: 'claude-3-5-haiku-latest',
          models: [
            { id: 'claude-3-5-haiku-latest' },
            { id: 'claude-3-7-sonnet-latest' },
          ],
          note: 'Anthropic is available.',
        },
      ])
    }

    throw new Error(`Unexpected fetch: ${url}`)
  }

  const response = await POST(
    new Request('http://localhost/api/game/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        humanPlayer: 0,
        startingDealer: 1,
        botKind: 'anthropic',
      }),
    }),
  )

  assert.equal(response.status, 400)
  assert.deepEqual(await response.json(), {
    code: 'BOT_MODEL_REQUIRED',
    message: 'Choose an Anthropic model before starting a new match.',
    details: {
      provider: 'anthropic',
      requested_model: null,
    },
  })
  assert.deepEqual(fetchCalls, ['http://127.0.0.1:4000/engine/llm-providers'])
})

test('create session passes the selected LLM model through to the engine', async () => {
  const fetchCalls: string[] = []

  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    fetchCalls.push(url)

    if (url.endsWith('/engine/llm-providers')) {
      return jsonResponse(200, [
        {
          provider: 'openai',
          enabled: true,
          default_model: 'gpt-4.1-mini',
          models: [{ id: 'gpt-4.1-mini' }],
          note: 'OpenAI is available.',
        },
      ])
    }

    if (url.endsWith('/bot-matches')) {
      assert.equal(init?.method, 'POST')
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        human_player: 0 | 1
        bot_kind?: string
        bot_model?: string
      }

      assert.equal(body.bot_kind, 'openai')
      assert.equal(body.bot_model, 'gpt-4.1-mini')

      return jsonResponse(200, {
        match_id: 'match-openai-1',
        human_player: body.human_player,
        bot_player: body.human_player === 0 ? 1 : 0,
        state: { id: 'match-openai-1' },
        public_view: { hand: null, winner: null },
      })
    }

    if (url.endsWith('/matches/match-openai-1/start-hand/random')) {
      return jsonResponse(200, { ok: true })
    }

    if (url.endsWith('/matches/match-openai-1/public-view')) {
      return jsonResponse(200, { board: 'public' })
    }

    if (url.endsWith('/matches/match-openai-1/players/0/view')) {
      return jsonResponse(200, { board: 'player' })
    }

    if (url.endsWith('/matches/match-openai-1/legal-actions')) {
      return jsonResponse(200, [])
    }

    if (url.endsWith('/matches/match-openai-1/session')) return new Response(null, { status: 404 })
    if (url.endsWith('/matches/match-openai-1/meta')) {
      return jsonResponse(200, {
        human_player: 0,
        bot_player: 1,
        bot_kind: 'openai',
        bot_model: 'gpt-4.1-mini',
      })
    }

    if (url.endsWith('/matches/match-openai-1')) {
      return jsonResponse(200, { id: 'match-openai-1' })
    }

    throw new Error(`Unexpected fetch: ${url}`)
  }

  const response = await POST(
    new Request('http://localhost/api/game/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        humanPlayer: 0,
        startingDealer: 1,
        botKind: 'openai',
        botModel: 'gpt-4.1-mini',
      }),
    }),
  )

  assert.equal(response.status, 200)
  assert.deepEqual(fetchCalls, [
    'http://127.0.0.1:4000/engine/llm-providers',
    'http://127.0.0.1:4000/bot-matches',
    'http://127.0.0.1:4000/matches/match-openai-1/start-hand/random',
    'http://127.0.0.1:4000/matches/match-openai-1/session',
    'http://127.0.0.1:4000/matches/match-openai-1/meta',
    'http://127.0.0.1:4000/matches/match-openai-1',
    'http://127.0.0.1:4000/matches/match-openai-1/public-view',
    'http://127.0.0.1:4000/matches/match-openai-1/players/0/view',
    'http://127.0.0.1:4000/matches/match-openai-1/legal-actions',
  ])
})

test('create session defaults to 10-10 for Vega and 0-0 for other opponents', async () => {
  const scoresSent: Array<Record<string, number>> = []

  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url

    if (url.endsWith('/bot-matches')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        human_player: 0 | 1
        score: Record<string, number>
      }
      scoresSent.push(body.score)
      const matchId = `match-${scoresSent.length}`
      return jsonResponse(200, {
        match_id: matchId,
        human_player: body.human_player,
        bot_player: body.human_player === 0 ? 1 : 0,
        state: { id: matchId },
        public_view: { hand: null, winner: null },
      })
    }

    if (/\/matches\/match-\d+\/start-hand\/random$/.test(url)) return jsonResponse(200, { ok: true })
    if (url.endsWith('/public-view')) return jsonResponse(200, { board: 'public' })
    if (url.endsWith('/players/0/view')) return jsonResponse(200, { board: 'player' })
    if (url.endsWith('/legal-actions')) return jsonResponse(200, [])
    if (url.endsWith('/session')) return new Response(null, { status: 404 })
    if (url.endsWith('/meta')) return jsonResponse(200, { human_player: 0, bot_player: 1 })
    if (/\/matches\/match-\d+$/.test(url)) return jsonResponse(200, { id: 'match' })

    throw new Error(`Unexpected fetch: ${url}`)
  }

  const solverResponse = await POST(
    new Request('http://localhost/api/game/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ humanPlayer: 0, startingDealer: 1, botKind: 'solver' }),
    }),
  )
  assert.equal(solverResponse.status, 200)

  const heuristicResponse = await POST(
    new Request('http://localhost/api/game/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ humanPlayer: 0, startingDealer: 1, botKind: 'heuristic' }),
    }),
  )
  assert.equal(heuristicResponse.status, 200)

  assert.deepEqual(scoresSent, [
    { '0': 10, '1': 10 },
    { '0': 0, '1': 0 },
  ])
})

test('Practice forwards only published scores in human order regardless of dealer', async () => {
  const sent: unknown[] = []
  globalThis.fetch = async (input, init) => {
    assert.match(String(input), /\/bot-matches$/)
    const body = JSON.parse(String(init?.body))
    sent.push([body.starting_dealer, body.score])
    // Stop at the engine boundary, before session loading.
    return jsonResponse(429, { code: 'RATE_LIMITED', message: 'fixture' })
  }
  const start = (practiceOpening: unknown, humanPlayer = 0, startingDealer = 0, botKind = 'solver') =>
    POST(new Request('http://localhost/api/game/session', {
      method: 'POST', body: JSON.stringify({ botKind, humanPlayer, startingDealer, practiceOpening }),
    }))
  for (const invalid of [null, 11, ...(localVega ? [] : ['0x0', '10x9']), '11x12', '11x-1', '11x1.5', '11x0x1', [11, 1], { 0: 11, 1: 0 }]) {
    assert.equal((await start(invalid)).status, 400)
  }
  assert.equal(sent.length, 0)
  for (let you = 0; you <= 11; you++) for (let vega = 0; vega <= 11; vega++) {
    if (!localVega && you !== 11 && vega !== 11 && !(you === 10 && vega === 10)) continue
    for (const seat of [0, 1]) for (const dealer of [0, 1]) {
      assert.equal((await start(you + 'x' + vega, seat, dealer)).status, 429)
      assert.deepEqual(sent.at(-1), [dealer, { [seat]: you, [1 - seat]: vega }])
    }
  }
  assert.equal(sent.length, localVega ? 576 : 96)
  await start('11x1', 0, 0, 'simple')
  assert.deepEqual(sent.at(-1), [0, { 0: 0, 1: 0 }])
})

test('atomic creates forward the request and replacement IDs and can replay a lost response without redealing', async () => {
  // The launcher proxy sets this signed identity before the very first start.
  const subject = 'a'.repeat(32)
  const cookie = signedCookie(subject)
  const createBodies: unknown[] = []
  let createAttempts = 0
  globalThis.fetch = async (input, init) => {
    const url = String(input)
    if (url.endsWith('/bot-matches')) {
      createAttempts += 1
      const body = JSON.parse(String(init?.body ?? '{}'))
      createBodies.push(body)
      if (createAttempts === 1) {
        // The engine committed the match, but the connection was lost before
        // the BFF could receive the result. The next call replays it.
        throw new Error('connection lost')
      }
      return jsonResponse(200, {
        match_id: 'atomic-match',
        human_player: 0,
        bot_player: 1,
        state: { current_hand: {} },
        public_view: { hand: {}, winner: null },
      })
    }
    assert.equal(new Headers(init?.headers).get('x-truco-anonymous-subject'), subject)
    if (url.endsWith('/matches/atomic-match/session')) return new Response(null, { status: 404 })
    if (url.endsWith('/matches/atomic-match/meta')) {
      return jsonResponse(200, { human_player: 0, bot_player: 1 })
    }
    if (url.endsWith('/matches/atomic-match')) return jsonResponse(200, { current_hand: {} })
    if (url.endsWith('/public-view')) return jsonResponse(200, { hand: {}, winner: null })
    if (url.endsWith('/players/0/view')) return jsonResponse(200, { board: 'player' })
    if (url.endsWith('/legal-actions')) return jsonResponse(200, [])
    throw new Error(`Unexpected fetch: ${url}`)
  }

  const request = () => new Request('http://localhost/api/game/session', {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({
      startingDealer: 1,
      botKind: 'heuristic',
      requestId: 'new-start-request',
      replaceMatchId: 'old-match',
    }),
  })

  const lostResponse = await POST(request())
  assert.equal(lostResponse.status, 503)
  const replayed = await POST(request())
  assert.equal(replayed.status, 200)
  assert.equal((await replayed.json()).matchId, 'atomic-match')
  assert.deepEqual(createBodies, [
    {
      starting_dealer: 1, score: { '0': 0, '1': 0 }, human_player: 0,
      bot_kind: 'heuristic', owner_subject: subject, request_id: 'new-start-request',
      replace_match_id: 'old-match', start_hand: true,
    },
    {
      starting_dealer: 1, score: { '0': 0, '1': 0 }, human_player: 0,
      bot_kind: 'heuristic', owner_subject: subject, request_id: 'new-start-request',
      replace_match_id: 'old-match', start_hand: true,
    },
  ])
})

test('explicit resume renews an owned session and supports the legacy server', async () => {
  const subject = 'b'.repeat(32)
  const cookie = signedCookie(subject)
  let resumeStatus = 200
  let resumeErrorCode: string | undefined
  const fetchCalls: string[] = []
  globalThis.fetch = async (input, init) => {
    const url = String(input)
    fetchCalls.push(url)
    assert.equal(new Headers(init?.headers).get('x-truco-anonymous-subject'), subject)
    if (url.endsWith('/matches/owned/resume')) {
      assert.equal(init?.method, 'POST')
      if (resumeErrorCode) return jsonResponse(resumeStatus, { code: resumeErrorCode, message: 'resume failed' })
      if (resumeStatus === 404) return new Response(null, { status: 404 })
      return jsonResponse(200, { hand: {}, winner: null })
    }
    if (url.endsWith('/matches/owned/meta')) return jsonResponse(200, { human_player: 0, bot_player: 1 })
    if (url.endsWith('/matches/owned')) return jsonResponse(200, { current_hand: {} })
    if (url.endsWith('/public-view')) return jsonResponse(200, { hand: {}, winner: null })
    if (url.endsWith('/players/0/view')) return jsonResponse(200, { board: 'player' })
    if (url.endsWith('/legal-actions')) return jsonResponse(200, [])
    throw new Error(`Unexpected fetch: ${url}`)
  }
  const resume = () => resumeSession(
    new Request('http://localhost/api/game/session/owned/resume', { method: 'POST', headers: { cookie } }),
    { params: Promise.resolve({ matchId: 'owned' }) },
  )

  for (const status of [200, 404]) {
    resumeStatus = status
    fetchCalls.length = 0
    const response = await resume()
    assert.equal(response.status, 200)
    assert.equal((await response.json()).matchId, 'owned')
    assert.match(fetchCalls[0], /\/matches\/owned\/resume$/)
    assert.match(fetchCalls[1], /\/matches\/owned\/meta$/)
  }

  for (const [status, code] of [[403, 'MATCH_FORBIDDEN'], [404, 'MATCH_NOT_FOUND'], [410, 'MATCH_EXPIRED']] as const) {
    resumeStatus = status
    resumeErrorCode = code
    fetchCalls.length = 0
    const response = await resume()
    assert.equal(response.status, status)
    assert.equal((await response.json()).code, code)
    assert.equal(fetchCalls.length, 1)
  }
})

function signedCookie(subject: string) {
  const response = NextResponse.json({})
  setAnonymousSubjectCookie(response, subject)
  const cookie = response.headers.get('set-cookie')
  assert.ok(cookie)
  return cookie
}

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
    },
  })
}

test('Practice drills use atomic Study deals, sampling only the player and ignoring client seeds', async () => {
  const calls: Record<string, unknown>[] = []
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /\/bot-matches\/seeded$/)
    calls.push(JSON.parse(String(init?.body)))
    return jsonResponse(429, { code: 'RATE_LIMITED', retry_after_seconds: 5 })
  }
  const drill = { vira: '4', range: 'mc 3 2 | mh 3 2', dealer: 0 }
  const start = (override: object) => POST(new Request('http://localhost/api/game/session', {
    method: 'POST', body: JSON.stringify({ botKind: 'solver', practiceOpening: '11x7', startingDealer: 0,
      drill, requestId: 'new-hand', replaceMatchId: 'previous', seed: 12, villainHand: [1,2,3], ...override }),
  }))
  for (const bad of [{ drill: null }, { botKind: 'simple' }, { startingDealer: 1 }, { drill: { ...drill, range: 'mc mc ?' } }]) {
    assert.equal((await start(bad)).status, 400)
  }
  assert.equal(calls.length, 0)
  assert.equal((await start({})).status, 429)
  assert.equal(calls.length, 1)
  const { owner_subject, hero_hand, ...spec } = calls[0]
  assert(owner_subject)
  assert(['12,8,7', '11,8,7'].includes(String(hero_hand)))
  assert.deepEqual(spec, { score: { 0: 11, 1: 7 }, human_player: 0, bot_kind: 'solver', dealer: 0,
    vira_rank: '4', villain_hand: null, history: [], request_id: 'new-hand', replace_match_id: 'previous' })
})
