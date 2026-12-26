# Offline Truco engine

This bridge uses immutable `truco-engine` and `truco-bot-core` revisions. It does not implement alternate game rules. The browser stores the full returned record so the match and its deterministic deal and bot random streams, along with persona adaptation, survive a reload.

## Build and verify

The checked-in artifact was built with Rust 1.94.0. Install its `wasm32-wasip1` target (`rustup target add wasm32-wasip1`). From the `truco-web` repository root:

```sh
sfw cargo fetch --manifest-path offline-engine/Cargo.toml --locked
cargo test --manifest-path offline-engine/Cargo.toml --locked --offline --release
cargo build --manifest-path offline-engine/Cargo.toml --target wasm32-wasip1 --release --locked --offline
cp offline-engine/target/wasm32-wasip1/release/truco_offline_engine.wasm public/offline/engine.wasm
node offline-engine/smoke.mjs
```

The tracked `Cargo.lock` and the pinned Git revisions define the build's dependency graph. CI tests the bridge and compares the shipped WASM byte for byte with a clean Ubuntu build. If your host produces different bytes, use the `offline-engine` artifact from the Check job for your exact commit. Copy `truco_offline_engine.wasm` to `public/offline/engine.wasm`, run the worker smoke test and commit the result.

## ABI

The opt-in [local Vega path](vega.md) adds an externally selected, engine-checked `solver` operation, plus solver-only opening scores and deals. On this path `advance` lets the web reader handle pending bot decisions. The regular worker protocol follows.

The module exports `memory`, `alloc(len)`, `run(ptr,len)`, `result_len()`, and `free_buffer(ptr,len)`. The caller copies one UTF-8 JSON request into an allocated buffer, calls `run`, reads exactly `result_len()` bytes from the returned pointer, then frees both buffers. Read `memory.buffer` again after each allocation or run because WASM memory may grow. The `free_buffer` name avoids colliding with the WASI libc `free` symbol.

Requests contain `op` (`create`, `action`, `deal`, or `advance`), `matchId`, a browser-generated integer `seed`, and optional `options`, `previous`, and `action`. On create, `options.seed` overrides the supplied seed. A successful response has `{session, streams}`; pass it back intact as `previous` on subsequent operations. An unsuccessful response has `{error}` and leaves the previous record untouched. Local opponents are `bento`, `zeca`, `lucia`, and `helena`. Existing saves with `random`, `simple`, or `heuristic` are also supported. The `streams` object stores persona memory with RNG positions. A deal may use `options.deferBotEleven` to let the browser display the bot's pending mão de onze decision before calling `advance`.

The WASI preview1 imports are `environ_get`, `environ_sizes_get`, `fd_write`, `proc_exit`, and `sched_yield`. No filesystem or network imports are required.

## Reproducibility

Resume from the stored record and review the persisted frames. A seed alone
is not a portable replay. Although the RNG streams use raw ChaCha words and preserve the legacy server
stream IDs, bots and the tactical sampler draw indices from Rust
`usize` ranges. Those use 32-bit draws in wasm32 and 64-bit draws on the
server. For example, on seed 42 with dealer 1 and the first legal human
action, both Random and Heuristic can pick a different legal action between
the two targets. A browser game never transfers to the hosted engine.
