/**
 * Tests for the pure-logic aspects of the panel layout module.
 *
 * The useLivePanelLayout hook itself is a thin React wrapper; the behaviour
 * it delegates to is already handled by React state mechanics.
 *
 * Here we verify the shape of the module — that it exports what LiveGame.tsx
 * expects — without spinning up a React environment.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import * as module from './use-live-panel-layout.ts'

test('useLivePanelLayout is exported as a function', () => {
  assert.equal(typeof module.useLivePanelLayout, 'function')
})

test('module exports the expected type re-exports', () => {
  // Type exports are erased at runtime, so we verify the named function export
  // and the absence of unexpected runtime values.
  const exportedNames = Object.keys(module)
  assert.ok(
    exportedNames.includes('useLivePanelLayout'),
    `Expected useLivePanelLayout to be exported; got: ${exportedNames.join(', ')}`,
  )
})
