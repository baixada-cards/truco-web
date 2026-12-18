import { expect, test } from '@playwright/test'

test('a real card play reports nested web, engine and bot timings', async ({ request }) => {
  const path = '/api/game/session'
  const start = await request.post(path, {
    data: { humanPlayer: 0, startingDealer: 1, botKind: 'random', seed: 42 },
  })
  expect(start.ok()).toBe(true)
  const game = await start.json()
  const action = game.legalActions.find((item: { type: string }) => item.type === 'play_face_up')
  expect(action).toBeDefined()
  const move = await request.post(`${path}/${game.matchId}/actions`, { data: { action } })
  expect(move.ok()).toBe(true)
  const timing = move.headers()['server-timing']
  expect(timing).toBeTruthy()
  const durations = new Map(timing.split(', ').map(metric => {
    const [key, value] = metric.split(';dur=')
    return [key, Number(value)] as const
  }))
  for (const phase of ['web', 'identity', 'upstream', 'read', 'rust', 'load', 'rules', 'bot', 'finish']) {
    expect(durations.get(phase), phase).toBeGreaterThanOrEqual(0)
  }
  expect(durations.get('web')).toBeGreaterThanOrEqual(durations.get('upstream')!)
  expect(durations.get('upstream')).toBeGreaterThanOrEqual(durations.get('rust')!)
  expect(durations.get('rust')).toBeGreaterThanOrEqual(durations.get('bot')!)
})
