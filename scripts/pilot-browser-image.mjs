import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'
import config from '../playwright.config.ts'

const { IMAGE, LANE, RUNNER_TEMP } = process.env
if (!IMAGE?.match(/^mcr\.microsoft\.com\/playwright@sha256:[0-9a-f]{64}$/) ||
    !/^[1-4]$/.test(LANE) || !RUNNER_TEMP || !process.env.CI) {
  throw new Error('Missing pinned image or CI pilot settings')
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

try {
  for (const server of config.webServer) await start(server)
  const cwd = process.cwd()
  const docker = spawn('docker', [
    'run', '--pull=never', '--rm', '--init', '--network=host', '--shm-size=2g',
    '--user', process.getuid() + ':' + process.getgid(), '--workdir', cwd,
    '-v', cwd + ':' + cwd, '-v', process.execPath + ':/usr/local/bin/node:ro',
    '-v', RUNNER_TEMP + '/pilot-output:/output',
    '-e', 'CI=true', '-e', 'HOME=/tmp', '-e', 'STUDY_LAB_MODE', '-e', 'NEXT_PUBLIC_STUDY_LAB_LINKS',
    '-e', 'PLAYWRIGHT_JSON_OUTPUT_FILE=/output/results.json',
    IMAGE, 'node', 'node_modules/@playwright/test/cli.js', 'test',
    '--config=playwright.image.config.ts', '--reporter=dot,json', '--shard=' + LANE + '/4',
  ], { stdio: 'inherit' })
  const [code] = await once(docker, 'exit')
  process.exitCode = code ?? 1
} finally {
  for (const child of services.reverse()) {
    try { process.kill(-child.pid, 'SIGTERM') } catch (error) {
      if (error.code !== 'ESRCH') throw error
    }
  }
}
