// This worker has no filesystem, environment or network imports for the engine.
let engine
async function loadEngine() {
  const response = await fetch('/offline/engine.wasm')
  if (!response.ok) throw Error('Unable to load the local engine')
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {
    wasi_snapshot_preview1: {
      environ_get: () => 0,
      environ_sizes_get(count, size) {
        const view = new DataView(instance.exports.memory.buffer)
        view.setUint32(count, 0, true)
        view.setUint32(size, 0, true)
        return 0
      },
      fd_write: () => 8,
      sched_yield: () => 0,
      proc_exit: () => { throw Error('Local engine stopped') },
    },
  })
  return instance.exports
}

function run(wasm, request) {
  const bytes = new TextEncoder().encode(JSON.stringify(request))
  const input = wasm.alloc(bytes.length)
  try {
    new Uint8Array(wasm.memory.buffer, input, bytes.length).set(bytes)
    const output = wasm.run(input, bytes.length)
    const length = wasm.result_len()
    try {
      // Always acquire a fresh view after a call that may grow linear memory.
      return JSON.parse(new TextDecoder().decode(new Uint8Array(wasm.memory.buffer, output, length)))
    } finally {
      wasm.free_buffer(output, length)
    }
  } finally {
    wasm.free_buffer(input, bytes.length)
  }
}

self.onmessage = async ({ data: { id, request } }) => {
  try {
    engine ??= loadEngine()
    const record = run(await engine, request)
    self.postMessage(record.error ? { id, error: record.error } : { id, record })
  } catch {
    engine = undefined
    self.postMessage({ id, error: 'Local engine unavailable', unavailable: true })
  }
}
