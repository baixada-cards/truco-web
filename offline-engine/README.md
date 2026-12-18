# Offline Truco engine

This bridge uses the same immutable `truco-engine` and `truco-bot-core` revisions as the hosted service in `truco-server/Cargo.toml`. It does not implement alternate game rules. The browser stores the full returned record so the match and its deterministic deal and bot random streams survive a reload.

## Build and verify

The checked-in artifact was built with Rust 1.94.0. Install its `wasm32-wasip1` target (`rustup target add wasm32-wasip1`). From the `truco-web` repository root:

```sh
sfw cargo fetch --manifest-path offline-engine/Cargo.toml --locked
cargo test --manifest-path offline-engine/Cargo.toml --locked --offline --release
cargo build --manifest-path offline-engine/Cargo.toml --target wasm32-wasip1 --release --locked --offline
cp offline-engine/target/wasm32-wasip1/release/truco_offline_engine.wasm public/offline/engine.wasm
node offline-engine/smoke.mjs
```

The tracked `Cargo.lock` and the pinned Git revisions define the build's dependency graph. Keep the checked-in WASM rebuilt when changing the bridge or either revision.

## ABI

The module exports `memory`, `alloc(len)`, `run(ptr,len)`, `result_len()`, and `free_buffer(ptr,len)`. The caller copies one UTF-8 JSON request into an allocated buffer, calls `run`, reads exactly `result_len()` bytes from the returned pointer, then frees both buffers. Read `memory.buffer` again after each allocation or run because WASM memory may grow. The `free_buffer` name avoids colliding with the WASI libc `free` symbol.

Requests contain `op` (`create`, `action`, `deal`, or `advance`), `matchId`, a browser-generated integer `seed`, and optional `options`, `previous`, and `action`. On create, `options.seed` overrides the supplied seed. A successful response has `{session, streams}`; pass it back intact as `previous` on subsequent operations. An unsuccessful response has `{error}` and leaves the previous record untouched. Local `random`, `simple`, and `heuristic` opponents are supported. A deal may use `options.deferBotEleven` to let the browser display the bot's pending mão de onze decision before calling `advance`.

The WASI preview1 imports are `environ_get`, `environ_sizes_get`, `fd_write`, `proc_exit`, and `sched_yield`. No filesystem or network imports are required.

## Reproducibility

Resume from the stored record and review the persisted frames. A seed alone
is not a portable replay. Although the RNG streams use the server's IDs and
raw ChaCha words, the bot and tactical sampler draw indices from Rust
`usize` ranges. Those use 32-bit draws in wasm32 and 64-bit draws on the
server. For example, on seed 42 with dealer 1 and the first legal human
action, both Random and Heuristic can pick a different legal action between
the two targets. A browser game never transfers to the hosted engine.
