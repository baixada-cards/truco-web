# Baixada Truco — web

The public Next.js product surface for [Baixada Truco](https://truco.baixada.cards):
live play, the solved-strategy study lab, the study guide, and the BFF that
connects the browser to `truco-server`.

## Repository boundary

| Repository | Responsibility |
|---|---|
| [`truco-spec`](https://github.com/baixada-cards/truco-spec) | Rules, schemas, and executable fixtures |
| [`truco-engine`](https://github.com/baixada-cards/truco-engine) | Authoritative gameplay semantics |
| [`truco-bots`](https://github.com/baixada-cards/truco-bots) | Runtime bot behavior and provider integrations |
| [`truco-server`](https://github.com/baixada-cards/truco-server) | HTTP API and hosted match lifecycle |
| **`truco-web`** | Product UI, BFF routes, browser state, and presentation |

This repository does not contain a second rules engine, CFR training code,
live infrastructure inventory, credentials, or commercially licensed media.
Escopa and future games have their own rooms and repositories.

## Development

Use Node 24 and pnpm 10. Public-registry installs go through
[Socket Firewall](https://docs.socket.dev/docs/socket-firewall-free):

```bash
sfw pnpm install --frozen-lockfile
pnpm dev
```

The app expects `truco-server` at `http://127.0.0.1:4000` by default. Copy
`.env.example` to `.env.local` for local overrides; never commit that file.
The committed `.env.development` contains localhost-only, non-secret defaults.

Run the complete non-browser check:

```bash
make check
```

Run the browser suite:

```bash
pnpm exec playwright install chromium
pnpm test:e2e
```

Playwright materializes the exact `truco-server` revision in
`dependencies.lock.json`, starts it on port 4000, builds the web app, and
serves it on port 3002. Set `TRUCO_SERVER_CHECKOUT` to an existing checkout at
that exact revision to avoid a second clone.

## Runtime configuration

- `TRUCO_ENGINE_SERVICE_URL` points the BFF to `truco-server`.
- `TRUCO_ENGINE_SERVICE_AUDIENCE` optionally enables Google-signed
  service-to-service authentication for an IAM-protected Cloud Run server.
  It must be the server's canonical `run.app` URL and remains unset locally.
- `TRUCO_ANON_COOKIE_SECRET` signs anonymous live-session cookies. Production
  requires a secret of at least 32 characters; generate one with a secure
  random source and store it in the deployment's secret manager. The
  compatibility alias `TRUCO_LIVE_COOKIE_SECRET` remains supported.
- `TRUCO_SITE_URL` is the public origin used to build absolute URLs in
  `sitemap.xml` and `robots.txt`. It defaults to `https://truco.baixada.cards`
  and nothing else in the app reads it.
- `STUDY_LAB_MODE=off|stealth|public` controls the study route at request time.
  Only `off` changes behavior: it makes the routes 404. `stealth` and `public`
  are the same request-time path, and both are reachable by anyone with a URL.
- `STUDY_MANIFEST_URL` pins an immutable public study-data release.
- `NEXT_PUBLIC_STUDY_LAB_LINKS=true` exposes study links in a production build.

Production study data is public derived output in object storage. The study
lab is a public surface: production links to it and search engines may index
it. The one exception is `guide/print`, which stays `noindex` because it
duplicates the routed chapters. `sitemap.xml` lists every locale of the home
page, the lab and the guide chapters, cross-linked by hreflang, and omits
`guide/print` for the same reason. Both it and `robots.txt` render per request
because they depend on `STUDY_LAB_MODE`, which the image build never sees.

Provider keys are server-side configuration. A player-supplied key is held in
memory for the match and transits the BFF to the server; it is not persisted.
Dev-only mutation and private-view routes are always disabled in production.

## Desktop node locking

The optional `/[locale]/lab/study/locks` page runs locally for the reduced 0–0
heads-up hand with a six turned up and deferred re-raises. Use Next decision
to explore public actions. A position with no choice can still lead to later
decisions. Select a hand, enter a complete mix totalling 100% and save it.
Combine locks at multiple positions for either seat. Select a saved hand to
review or remove that lock. The model combines some late plays and treats
the final informed offer using an indifference threshold.

The global gap measures the combined best-response gains in match-win
percentage points from the start of the hand. Each local gap conditions on
the final ranges reaching an edited public position and keeps earlier play
fixed for that check. Both responses respect all locks. Target met requires
the global gap and every local gap to be at most 0.1 pp. An unreachable
position cannot be verified. The page distinguishes this from a zero gap.

For a verified miss the page keeps the best strategy visible and requests
up to six additional worker passes. No new pass starts once 30 seconds have
elapsed. A running pass can finish later. Stop prevents later updates and
keeps the current result. Editing a lock stops refinement. Saving or clearing
invalidates the old result. A worker finishes its current pass before starting
another solve. Time is measured from Solve through the latest checked pass.
Leaving the page terminates all workers and discards the session.

Enable the Study Lab and configure both runtime values to opt in.

- `STUDY_OPENING_LOCKS_DIR` is the absolute path to a separately approved,
  read-only browser release outside the public tree.
- `STUDY_OPENING_LOCKS_SHA256` pins the exact bytes of its `release.json`.
  Remove either value to disable the page, link and asset endpoint.

For a container build, supply the HTTPS directory (without a trailing slash)
as the `STUDY_OPENING_LOCKS_URL` build argument and the manifest digest as
`STUDY_OPENING_LOCKS_SHA256`. The image verifies every file and serves only
the pinned inventory from a read-only directory. Omit both arguments for
a disabled build. An empty runtime digest also disables an enabled image.

Treat the worker and WASM as executable code. Enabling this on a reachable
server exposes the entire listed bundle to visitors, including in stealth
mode. Never point the route at private training data. Keep generated releases
and local environment files out of Git. The ordinary chart manifest remains
independent.

The `locks-0-0-six-v2` contract in `src/lib/opening-locks.ts` lists a worker, module, catalog
of 403 hands, public decision index, warm strategy and ordered Brotli chunks by SHA-256 filename. The server checks
the release digest and each requested file. Serve the same-origin API unchanged,
including the Brotli encoding on chunk URLs. Use HTTPS or localhost. Enter
through a full document navigation so shared memory is isolated to this page.
Only eligible desktops fetch the game (about 76 MB). Seven workers share
one growable memory. The page snapshots the returned strategy pair (about 32 MiB) for browsing during refinement. Wide locks can exceed 1 GiB and the tab needs additional
memory. Times shown start at Solve and exclude the initial download and setup.
Locks and results live in the tab. Leaving the page discards edits.

The default Playwright suite checks that the link is hidden and the page
and manifest return 404. With a local release configured, run
`TEST_OPENING_LOCKS=1 pnpm test:e2e study-lab.spec.ts -g 'desktop node'`.
The chart that opens the lab is a test fixture. The solver and its game data
are real. The test interrupts the first load, retries and goes offline for
the solves. It verifies both seats, nested positions, second-trick play,
quality reporting, a real background improvement, cancellation and the
narrow-screen gate. The v1 opening-only release is incompatible. Stage
the v2 bundle and update both settings together.

## Match recovery

The localized home and study pages establish the signed browser cookie before
the first deal. Keep the cookie secret stable across web instances. Each new
start has a request ID. Retrying that start with the same cookie and ID
recovers the existing match while the server still holds it.

Each browser profile can keep one Play match and one Practice session.
Returning to the title keeps both saves. Open Play or Practice to resume
that mode from the top of its menu. A confirmed start replaces only the
save in the selected mode. Vega is available in the Play roster. Games started
from hosted Study use the Play slot. Local Vega’s Practice here uses the Practice slot. A pre-existing Practice save is copied into its
own slot before Play can replace the legacy entry. Both slots use localStorage
and coordinate updates across tabs with Web Locks where
available. Clearing site data or blocking browser storage can lose access.

The hosted service separately limits a browser to five live games and ten successful
starts in a rolling five-minute window. At capacity, players can resume or
replace a selected table. The server deals the new game before retiring the
selected game. A rate-limit response instead gives the time until another start.

Moves and explicit resumes renew the 30-minute idle window. Closing a tab
leaves the match available. Background reads do not renew it. Finished games
free their slot immediately and remain readable for 30 minutes from completion.
These windows govern the server's in-memory sessions.

For hosted Vega and Practice, the browser also keeps an opaque checkpoint in
the active slot, separate from replay data. Explicit resume posts it to the
same match with the signed owner cookie. After expiry or eviction the server
can restore the exact position and observed action log under its usual new
session limits. Fresh randomness is used for future decisions and deals.
This requires connectivity and the same browser identity. Configure the
same dedicated `TRUCO_CHECKPOINT_KEY` on every Rust replica for recovery
across replicas or restarts. Without it checkpoints are process-local. See
the pinned server's README for key format and rotation. Older services and
non-solver hosted matches retain the original in-memory limits.

A failed resume keeps the checkpoint and offers another attempt. A successful
replacement, completion or explicit removal retires the save. Losing the
cookie can make recovery impossible. If the server disappears before a move
response reaches browser storage, recovery can return to the prior position.

Roll out the server before the web app. The compatibility paths for older
servers use a separate deal and read-only recovery. Older servers ignore
replacement and request IDs, so they cannot provide atomic replacement or
deduplicate starts.

## Offline play

A production build runs `scripts/build_offline_shell.mjs` after Next.js to
enumerate the current build's files. Serve the public directory and Next
static assets together over HTTPS (localhost also works). First visit needs
a connection. The service worker caches public home and history pages in all
three languages, the engine, worker and assets. Fonts and visited guide pages
are best effort. No API responses, match URLs or provider credentials are
stored in the service worker cache. A successful installation exposes
`document.documentElement.dataset.offlineShell === "ready"`.

Augusto, Dante, Clara and Helena play full matches offline. Their strategy version
and match-scoped observations survive a reload. The launcher shows each
opponent's record. The scorebook keeps solved 10–10 challenges separate from
full matches and excludes custom Study Lab starts. Hosted records contain public table information, scores, recorded actions
and a Lab string with the player's card classes. The Hands sheet uses these
strings for current and prior hands. No opponent holding or hidden opponent
card is included. When the line cannot be reconstructed, the link names
the opening deal. Scores missing from the published manifest open a record
of the position without strategy values.
New offline replays also include the local player's remaining visible ranks
and suits at each step. Older frames stay readable. Replays never fill in
missing faces from later plays, and face-down plays stay face down. The LLM
picker is available with development controls.

The four opponents use the [Rust bridge](offline-engine/README.md)
in a dedicated worker. See its README for rebuilding or updating the pinned
engine and bots. Browsers lacking workers, WebAssembly or IndexedDB use the
hosted path when connected. Enabling the development controls also selects
the hosted path for new games so state editing works. LLM sessions are hosted. By default solver and seeded Study sessions are also hosted. Existing hosted IDs stay on the server. Replacing a hosted game with a local one
retires the browser slot. The hosted session ages out under its original owner.

A local match URL identifies a record in the current browser profile's
IndexedDB. The device has the entire deal, including hidden cards. This mode
is for casual play. Each completed operation atomically saves the engine
checkpoint, random stream positions and a replay frame. A stale write from
another tab fails. The history page lets players resume the current match and review or
delete recorded games. Local matches have no hosted quotas or idle timeout. Clearing site
data or browser eviction can remove them, and they do not sync across devices.

Scorebook computes Truco Elo locally from completed full matches against
the five rated rivals. Practice, drills and hosted short challenges do not
count. A common strength estimate sets the expected win rate against each
rival. The beta-binomial model in `src/lib/truco-elo.ts` allows each matchup
to vary around that expectation. This limits how much confidence a long
run against a single rival can provide. The suggested next opponent maximizes
the expected reduction in variance of the underlying strength estimate.

Each result has half the relative weight of a new result after 80 more
rated games. The weights are scaled to their effective sample size,
(sum w)² / sum(w²). Scorebook retains the actual win and loss counts.
It recalculates the prior rating and the rating 20 matches ago from the
corresponding prefixes, ordered by completion timestamp and then ID.
Time away, decision grades, and card luck have no effect on Elo.

The anchors use an equal-pair Bradley–Terry fit. For bot core 35ae24e,
the six non-Vega pairs retain their 10,000 seat-swapped games per pair.
Vega v3 (catalog 29bea4f9) won 1,393 games against Nico, 1,313 against
Dante, 1,248 against Clara and 1,226 against Augusto, each out of 2,000
full games on 1,000 paired seeds. The same scale factor applies to the
logistic divisor and the fitted ratings. Nico stays at 800 and Vega at 2400.
Beyond the anchors the displayed scale tapers toward 0 or 3200. Use the underlying
median for forecasts. The 95% range is an approximate model
interval. It treats the rival ratings as fixed, including for older games
with those rivals. It has not been validated on human match histories.
Deleting matches recomputes all estimates.

Replay opens at the first saved step. A step may include a
bot reply. Use the hand index to jump to a deal, raise, fold or the position
before your decision. On a phone, tap the hand number to open the index.
Left and Right step through the recording, Shift with either arrow jumps
between deals, Space plays or pauses, Home and End seek, and Escape returns
to the Scorebook. Resume always opens the live save at its latest turn.

## Hosted session snapshots

The web API requests one snapshot from the server for each move, next hand,
bot turn or explicit resume. The snapshot includes the board, the human
player's view and legal actions from the same turn. A reload explicitly resumes. Read-only recovery uses
the server's `GET /matches/:id/session` route. While older releases are still in
service, an ignored snapshot header or a missing endpoint falls back to the
legacy reads. A failed move is never replayed to fetch its result.

## Container

The production image is built by the stack integration repository after it
materializes licensed runtime audio. It uses Next.js standalone output, runs
as the unprivileged `node` user, listens on Cloud Run's port `8080`, and
contains no build toolchain or dependency cache.

Client-visible study and developer flags are build-time inputs. Production
passes `NEXT_PUBLIC_STUDY_MANIFEST_URL`, `NEXT_PUBLIC_STUDY_LAB_LINKS=false`,
and `NEXT_PUBLIC_SHOW_DEV_CONTROLS=false` as Docker build arguments.

## The field guide

The Study field guide lives at `/[locale]/lab/study/guide`. Its prose is in
`messages/<locale>.json` under `Study.guide`; its structure and figures are in
`src/guide/chapters/`. Chapters are grouped into Part I (reading the solve),
Part II (the player's handbook), and lettered appendices (the solver's own
documentation and the glossary) by `src/guide/chapters.ts`.

**Published locales.** While the English text is being rewritten the guide
is English-only: `src/guide/guide-locales.ts` lists the locales that carry
it, and every other locale's guide route redirects to the English edition,
the lab's guide links point there, and the sitemap lists only those locales.
Add a locale to that list once its translation lands.

**Books.** `/[locale]/lab/study/guide/print` renders the whole guide on one
page, and that route is what the PDF and EPUB are built from—same catalog,
same chapter components, so the books cannot drift from the site:

```bash
pnpm book --locale en
```

(The builder refuses a locale the guide is not published in.)

Output goes to `public/downloads/` (git-ignored—build the binaries, never
commit them). The guide's landing page links whatever formats it finds there
for the current locale, so a deploy without the files simply shows no
downloads. The dev server must be running; point elsewhere with `--base`.

The PDF is paginated by [Paged.js](https://pagedjs.org) (a development
dependency the build injects into the page—the app never ships it), which is
what gives the book its real page furniture: 176 × 250 mm pages, running
heads that name the current chapter, folios, chapters opening on a recto, and
a contents that resolves `target-counter()` into actual page numbers. Those
`@page` rules live in `scripts/build_guide_book.mjs`, not in
`guide.module.css`, because Turbopack's CSS parser rejects named pages and
margin boxes; they select through the book's `data-*` hooks. The EPUB is
packed from the same DOM, with the cover captured as its cover image.

**Copy editor (development only).** Double-click any paragraph, heading, or
list item in the guide to edit its raw catalog string in place, with Vim
bindings—`fd` or Escape leaves insert mode, `:w` writes it back into
`messages/<locale>.json`, `C-c C-c` writes and closes, and `:q` closes.

A **blank line inside a string splits it into two paragraphs** (single
newlines are just whitespace, as in HTML), so prose can be re-cut without
touching a component. The only inline tags the guide renders are `<b>`,
`<i>`, `<em>`, and `<code>`—see `src/guide/rich.tsx`; the editor refuses to
write anything else, because an unknown tag makes next-intl throw at render
and blanks the whole paragraph.

The editor is disabled in production twice over: the write API sits behind
the same switch as the other dev routes
(`TRUCO_ENABLE_DEV_ROUTES=false` turns it off in development too), and
production builds alias the editor module to a no-op stub.

## Licensed audio boundary

The five Pro Sound Effects derivatives used by the full production soundscape
are intentionally absent from Git and listed in `private-audio.lock.json` by
filename, byte length, and SHA-256. The public app builds and runs without
them; missing samples fall back to the remaining public/synthesized sound
layers.

Authorized environments materialize them just in time:

```bash
BAIXADA_PRIVATE_AUDIO_GCS_URI=gs://PRIVATE_BUCKET/PREFIX \
  pnpm audio:sync-private
```

The command uses the caller's existing `gcloud` identity, downloads each
object to a temporary file, verifies it against the public lock, and only then
moves it into `public/audio/farol/`. In GitHub Actions, authenticate to Google
Cloud with short-lived OIDC credentials first. Keep bucket names, project
IDs, service-account identities, deployment targets, and IAM policy in the
private `baixada-ops` repository. Do not upload a build artifact containing
these samples to a public release or Actions artifact.

Public audio provenance and licenses are recorded in
[`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).

## Product notes

- `/` is the real playable page, not the legacy prototype in `src/App.tsx`.
- `/lab/study` is the solved-spot browser and study surface.
- `NEXT_PUBLIC_SHOW_DEV_CONTROLS=true` enables the routed dev panel outside
  production; production builds alias it to no-op modules.
- Match URLs are locators, not credentials. Ownership is bound to an anonymous
  `HttpOnly` cookie.

Baixada's shared visual system is maintained separately from this product
implementation. `dependencies.lock.json` and `package.json` pin the exact
reviewed [`design-system`](https://github.com/baixada-cards/design-system)
commit that supplies the canonical production tokens. Do not copy shared
tokens or marks back into this repository.

### Practice against Vega

The optional [local Vega build](offline-engine/vega.md) starts Play at 0 × 0 and supports all scores in Practice. It uses the same versioned policy for the game, feedback and Lab. The following instructions describe the default hosted configuration.

Choose the starting score in Practice. The left number belongs to you and
the right to Vega, independent of the dealer. The public charts cover
10 × 10 and every score with either player at 11. The session route accepts
only those openings for the hosted solver. Practice remembers the opening
with the browser save for rematches. Competitive games against Vega still
start at 10 × 10.

Choose Mão to lead or Pé to deal. **Repeat this spot** is on by default.
It holds the score, seat and vira rank fixed across fresh deals. Starting
hands default to all hands. Pick cards or enter up to 32 alternatives with
three slots each, strongest first. With a 4 turned up, `mc ? ? | 3 2 ?`
allows any hand with the 5 of clubs or one starting with 3 and 2.
The server weights hands by their physical combinations, counting overlap
only once. Each redeal uses the seeded match endpoint and counts toward
the usual session start limit. Scorebook records these deals under Drills.
Turn Repeat off to play a full Practice match from the chosen opening.
During a drill, choose Hands and Continue as a match. This keeps the live
hand and lets the score and dealer advance normally on subsequent deals.

Configure `NEXT_PUBLIC_STUDY_MANIFEST_URL` at build time to
point to the same public Study release as the lab. Charts are fetched by
score, dealer and turn-up class. Holding and action matching run locally.
The installed offline shell and local opponents require no chart data.

The current release has a shallow window (0–2 actions) and a deep window
(3 actions, or 4 after accepting eleven). Count accepted raises and
eleven decisions in the history.
For the acting player's original holding and observed history, loss in
match-win percentage points is 50 times the difference between the highest
published action q and the chosen q. This estimates play against the Study
profile, which can differ from the hosted policy. Strategy weights indicate
mixing only. Unavailable rows, zero opponent reach, excessive strategy
self-loss and missing chosen actions cannot support a numeric grade.

## Protected CI and web releases

Pull requests run the complete browser suite on four isolated runners.
The CI run title records the temporary merge commit tested by Actions.
On the first protected main push, the Browser gate can reuse that result
only if GitHub confirms the exact merge parents, tree, unchanged workflow,
all four passing shards and coverage gate within 24 hours. Check and Container
still run on main. A different tree, missing evidence or a rerun runs all
four shards again. See the Browser job summary for the originating run.

The integration repository owns the
[manual web release handoff](https://github.com/baixada-cards/truco/blob/main/deploy/README.md#authorized-web-handoff).
Use the reviewed web SHA and integration base. Merging a web PR does not
deploy it. After an authorized release, check the Production summary for
hosted match continuity and elapsed times.
