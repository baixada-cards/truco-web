import { localVega } from './vega/assets.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  BOT_KIND_OPTIONS,
  getLlmSelectionIssue,
  isBotKind,
  isBotProfile,
  isDealerChoice,
  isLlmBotKind,
  isLocalOpponent,
  resolvePreferredLlmModel,
  validateLlmBotSelection,
} from './live-bot-selection.ts'
import {
  persistLiveMatchSetupPreferences,
  readLiveMatchSetupPreferences,
  sanitizeLiveMatchSetupPreferences,
} from './live-match-setup-preferences.ts'

type StorageStub = {
  length: number
  key: (index: number) => string | null
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
  clear: () => void
}

function createLocalStorageStub() {
  const values = new Map<string, string>()

  const storage: StorageStub = {
    get length() {
      return values.size
    },
    key: (index) => Array.from(values.keys())[index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value)
    },
    removeItem: (key) => {
      values.delete(key)
    },
    clear: () => {
      values.clear()
    },
  }

  return { storage }
}

function withWindow<T>(storage: StorageStub, run: () => T): T {
  const runtime = globalThis as unknown as {
    window?: {
      localStorage: StorageStub
    }
  }
  const previousWindow = runtime.window
  runtime.window = { localStorage: storage }

  try {
    return run()
  } finally {
    if (previousWindow === undefined) {
      runtime.window = undefined
    } else {
      runtime.window = previousWindow
    }
  }
}

test('public roster offers four personas and the solved strategy, keeping old IDs readable', () => {
  assert.deepEqual(BOT_KIND_OPTIONS, ['simple', 'zeca', 'solver', 'bento', 'lucia'])
  assert.deepEqual(BOT_KIND_OPTIONS.filter(isLocalOpponent), localVega ? BOT_KIND_OPTIONS : ['simple', 'zeca', 'bento', 'lucia'])
  for (const id of BOT_KIND_OPTIONS) assert.ok(isBotKind(id))
  assert.equal(BOT_KIND_OPTIONS.some(isLlmBotKind), false)
  assert.equal(isLlmBotKind('openrouter'), true)
  assert.equal(sanitizeLiveMatchSetupPreferences({ selectedBotKind: 'simple' }).selectedBotKind, 'simple')
})

test('server-side validation runs for an openrouter selection', () => {
  const issue = validateLlmBotSelection({
    botKind: 'openrouter',
    botModel: undefined,
    providers: [
      { provider: 'openrouter', enabled: true, models: [{ id: 'x-ai/grok-2' }] },
    ],
  })
  // no model chosen against an enabled provider -> must be asked to pick one
  assert.ok(issue)
  assert.equal(issue?.code, 'BOT_MODEL_REQUIRED')
})

test('heuristic play is not blocked when the provider catalog is unavailable', () => {
  const selectionIssue = getLlmSelectionIssue({
    selectedBotKind: 'heuristic',
    selectedBotModel: '',
    providers: [],
    isLoadingProviders: false,
    providerLoadIssue: 'The app could not load the LLM provider catalog.',
  })

  assert.equal(selectionIssue, null)
})

test('LLM play requires a selected model when the provider is available', () => {
  const selectionIssue = getLlmSelectionIssue({
    selectedBotKind: 'openai',
    selectedBotModel: '',
    providers: [
      {
        provider: 'openai',
        enabled: true,
        default_model: null,
        models: [{ id: 'gpt-4.1-mini' }],
        note: 'OpenAI is available.',
      },
    ],
    isLoadingProviders: false,
    providerLoadIssue: null,
  })

  assert.equal(selectionIssue, 'Choose an OpenAI model before starting a new match.')
})

test('preferred model keeps valid selections and falls back to the provider default', () => {
  const provider = {
    provider: 'anthropic' as const,
    enabled: true,
    default_model: 'claude-3-5-haiku-latest',
    models: [
      { id: 'claude-3-5-haiku-latest' },
      { id: 'claude-3-7-sonnet-latest' },
    ],
    note: null,
  }

  assert.equal(
    resolvePreferredLlmModel(provider, 'claude-3-7-sonnet-latest'),
    'claude-3-7-sonnet-latest',
  )
  assert.equal(
    resolvePreferredLlmModel(provider, ''),
    'claude-3-5-haiku-latest',
  )
})

test('server-side validation rejects unavailable providers before creating a match', () => {
  const validationIssue = validateLlmBotSelection({
    botKind: 'anthropic',
    botModel: 'claude-3-5-haiku-latest',
    providers: [
      {
        provider: 'anthropic',
        enabled: false,
        default_model: null,
        models: [],
        note: 'Anthropic credentials are not configured on this service.',
      },
    ],
  })

  assert.deepEqual(validationIssue, {
    status: 409,
    code: 'BOT_PROVIDER_UNAVAILABLE',
    message: 'Anthropic credentials are not configured on this service.',
  })
})

test('bot setup validators accept known persisted choices only', () => {
  assert.equal(isBotKind('heuristic'), true)
  assert.equal(isBotKind('botnet'), false)
  assert.equal(isBotProfile('tricky'), true)
  assert.equal(isBotProfile('reckless'), false)
  assert.equal(isDealerChoice(1), true)
  assert.equal(isDealerChoice('1'), false)
})

test('Arcade starts with Nico and migrates only unambiguous legacy rivals', () => {
  const rival = (value: unknown) => sanitizeLiveMatchSetupPreferences(value).arcadeRival
  assert.equal(rival(null), 'simple')
  assert.equal(rival({ selectedBotKind: 'lucia' }), 'lucia')
  assert.equal(rival({ selectedBotKind: 'solver' }), 'simple')
  assert.equal(rival({ arcadeRival: 'solver', selectedBotKind: 'zeca' }), 'solver')
  assert.equal(rival({ arcadeRival: 'unknown' }), 'simple')
})

test('match setup preferences sanitize invalid storage values', () => {
  assert.deepEqual(
    sanitizeLiveMatchSetupPreferences({
      selectedBotKind: 'botnet',
      selectedBotProfile: 'reckless',
      selectedBotModel: 42,
      newMatchDealerChoice: '1',
    }),
    {
      arcadeRival: 'simple',
      selectedBotKind: 'heuristic',
      selectedBotProfile: 'balanced',
      selectedBotModel: '',
      newMatchDealerChoice: 'random',
    },
  )
})

test('match setup preferences persist selected bot and dealer values', () => {
  const { storage } = createLocalStorageStub()

  withWindow(storage, () => {
    persistLiveMatchSetupPreferences({
      arcadeRival: 'bento',
      selectedBotKind: 'openai',
      selectedBotProfile: 'tricky',
      selectedBotModel: 'gpt-4.1-mini',
      newMatchDealerChoice: 1,
    })

    assert.deepEqual(readLiveMatchSetupPreferences(), {
      arcadeRival: 'bento',
      selectedBotKind: 'openai',
      selectedBotProfile: 'tricky',
      selectedBotModel: 'gpt-4.1-mini',
      newMatchDealerChoice: 1,
    })
  })
})
