import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'
import { mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const { default: config } = await import(pathToFileURL(resolve('playwright.config.ts')))

const { IMAGE, LANE, RUNNER_TEMP, SUITE } = process.env
if (!IMAGE?.match(/^mcr\.microsoft\.com\/playwright@sha256:[0-9a-f]{64}$/) ||
    !/^[1-4]$/.test(LANE) || !['web', 'smoke'].includes(SUITE) || !RUNNER_TEMP || !process.env.CI) {
  throw new Error('Missing pinned image or CI settings')
}
const services = []
async function start(server) {
  const child = spawn(server.command, {
    shell: true, detached: true, stdio: 'inherit', cwd: server.cwd,
    env: { ...process.env, ...server.env },
  })
  services.push(child)
  const deadline = performance.now() + server.timeout
  while (performance.now() < deadline) {
    if (child.exitCode !== null || child.signalCode) throw new Error(server.command + ' exited early')
    const response = await fetch(server.url, { signal: AbortSignal.timeout(1000) }).catch(() => null)
    await response?.body?.cancel()
    if (response?.ok && performance.now() < deadline) return
    await delay(250)
  }
  throw new Error('Startup timeout for ' + server.url)
}

const cwd = process.cwd()
const output = resolve(RUNNER_TEMP, 'playwright-results')
const browserConfig = 'playwright.container.config.ts'
const shard = '--shard=' + LANE + '/4'
const timing = 'card timing (normal|fast) with'
const smoke = ['tests/e2e/live-game.spec.ts', 'tests/e2e/offline.spec.ts',
  '--grep', 'starting a match syncs the url|plays without the session service']

async function run(name, args) {
  const docker = spawn('docker', [
    'run', '--pull=never', '--rm', '--init', '--network=host', '--shm-size=2g',
    '--user', process.getuid() + ':' + process.getgid(), '--workdir', cwd,
    '-v', cwd + ':' + cwd, '-v', process.execPath + ':/usr/local/bin/node:ro',
    '-v', output + ':/output',
    '-e', 'CI=true', '-e', 'HOME=/tmp', '-e', 'STUDY_LAB_MODE', '-e', 'NEXT_PUBLIC_STUDY_LAB_LINKS',
    '-e', 'PLAYWRIGHT_JSON_OUTPUT_FILE=/output/' + name + '.json',
    IMAGE, 'node', 'node_modules/@playwright/test/cli.js', 'test',
    '--config=' + browserConfig, '--forbid-only', '--reporter=dot,json', '--output=test-results/' + name, ...args,
  ], { stdio: 'inherit' })
  const [code] = await once(docker, 'exit')
  if (code !== 0) throw new Error('Playwright failed: ' + name)
  const report = JSON.parse(readFileSync(resolve(output, name + '.json'), 'utf8'))
  const ids = []
  function walk(suite) {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests) {
        if (name !== 'list' && (test.results.length !== 1 || test.results[0].status !== 'passed')) {
          throw new Error('Expected one passing attempt: ' + spec.title)
        }
        ids.push(spec.id)
      }
    }
    for (const child of suite.suites ?? []) walk(child)
  }
  walk(report)
  if (!ids.length) throw new Error('Empty selection: ' + name)
  return ids
}

mkdirSync(output, { recursive: true })
// Both services are already started by the host when the container runs.
writeFileSync(browserConfig, "import config from './playwright.config'\nexport default { ...config, webServer: [] }\n", { flag: 'wx' })
try {
  for (const server of config.webServer) await start(server)
  const scope = SUITE === 'smoke' ? smoke : []
  const expected = await run('list', ['--list', ...scope])
  const actual = []
  if (SUITE === 'web') {
    // Measure real frame deadlines without a competing browser, video encoder
    // or screenshot from another test on the same runner.
    actual.push(...await run('timing', [shard, '--grep', timing, '--workers=1']))
    actual.push(...await run('suite', [shard, '--grep-invert', timing]))
  } else {
    actual.push(...await run('smoke', [shard, ...scope]))
  }
  console.log('Shard ' + LANE + ': ' + actual.length + ' passed out of ' + expected.length + ' discovered')
  writeFileSync(resolve(output, 'coverage.json'), JSON.stringify({ expected, actual }))
} finally {
  unlinkSync(browserConfig)
  for (const child of services.reverse()) {
    try { process.kill(-child.pid, 'SIGTERM') } catch (error) {
      if (error.code !== 'ESRCH') throw error
    }
  }
}
