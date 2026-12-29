# Local Vega and Practice

This is opt-in. Leaving both public environment settings unset preserves the hosted game and the existing Study release. Changing the web build alone does not authorize distribution of any solver data.

## Release contract

Generate and check the inventory in the private solver workspace. Use its release tools and a reviewed, complete source. Preserve the source and its unmodified weights. Every published row, including late offers, derives from that same release. An arbitrary probability threshold is insufficient evidence for pruning. Regenerate values, reach, Lab subsets and hashes together after any change to the deployed policy.

The reader accepts format 2 and format 3. Format 3 binds each ordinary main and late page to its score, turn-up class, seat, holding and strategy digest. Its weights are unsigned 64-bit tickets with a 10¹⁴ root denominator. A zero-parent completion selects one action or a uniform mix as encoded. Late offers store the parent and bet, with the remaining tickets assigned to playing the card. Values and opposing reach use binary64. Each page may span multiple contiguous, individually authenticated gzip members. The reader limits the reconstructed page to 8 MiB and checks all 806 holding pairs in its class index. Use a fresh catalog digest for every release. Regenerate the equity and deal distribution tables for the same digest before enabling match analysis.

Set `NEXT_PUBLIC_VEGA_URL` to the authorized immutable static directory and `NEXT_PUBLIC_VEGA_SHA256` to the lowercase SHA-256 of the exact release.json bytes. Enable the existing Study route and launcher link, and disable the hosted dev controls. Use a secure origin. Do not put credentials, signed URLs, private addresses or raw policy files in this repository. Pass both settings as Docker build arguments. The build checks the pinned catalog, the 0–0 opening and position index, and an 11–11 document. Both public settings will be visible to players. A separate authorization and access review is required before any public release.

The root inventory must cover all 1,296 combinations of opener score, dealer score and turn-up class. Both seats use the same class index. Keep the bytes of every object immutable at its versioned URL. Serve release.json with HTTP 200. Serve the binary objects as identity-encoded byte ranges with 206 and an exact Content-Range. For a separate origin, allow the game origin and expose Content-Range. The server must neither decompress nor transcode the members. Direct object storage is sufficient. Check browser range reads from the actual game origin, including error responses, before enabling the build. No session, cookie or per-move service is needed. Keep old release URLs available for rollback. Existing hosted IDs continue to use their original service. A saved local hand is bound to its catalog digest. Finish the hand on that build before switching versions. An incompatible hand must never silently change strategy.

Selecting Vega warms the catalog. A locked Practice setup also warms its position index after the selection settles for 250 ms. A deal warms the bot's holding and, in Practice, the player's holding. A single ordinary holding has a main page and a late-offer page. The two seats share an index. Eleven-point positions share a document per score and turn-up class. The browser authenticates each requested compressed member before inflation, with bounds of 2 MiB compressed and 4 MiB decoded. Its memory caches retain six holding policies, four indices, three eleven-point documents, four Lab opening subsets and two Lab seat ranges. Cache Storage also retains up to 32 individually verified parts of at most 2 MiB each, including the catalog. The cache key includes both the catalog and member digests. Format 2 saves can still read previously cached parts by their verified digest. Bulk reads for full ranges stay in memory. The browser rechecks every persisted digest and discards damaged entries. One interrupted download or server error gets a retry while online. A wrong range or digest is rejected immediately. Storage may be disabled or evicted. Reloading a hand works offline when the shell and all its parts are cached. Another hand may require a connection. Offline personas never require this inventory.

The Rust worker accepts optional openingScore and openingDeal for solver starts. It validates each action including external solver moves. The browser sends one solver operation per bot action. Its IndexedDB record holds both private hands and observation histories. Restrict this to single-player games. A determined player could inspect the local record or requested ranges. The UI, Lab links, grades and history frames use only the viewer's cards, visible public events and an unknown token for opposing face-down cards. Game state and frame writes use the same revision check as other local games. The game does not send a failed local start or a custom line to a hosted bot.

## Practice and analysis

The left score in Practice is yours. Lab strings use opener then dealer. Select the position before entering a line. Under Hands and history, select a range or type three strongest-first slots per alternative separated by |. A question mark leaves a slot open. Deals condition on the union of compatible physical pairs. Overlapping alternatives get no extra weight. Changing the turn-up preserves relative strengths in the range and revalidates the history. A line is confined to one hand. For instance, with a 4 turned up, `4 r r6 a 6 / 2` records a lead, raise, counter, call, reply and next lead. The engine replays the prefix before the new save is committed. A script can force Vega into an unsupported private history, including chains of immediate counters. Only for such scripted drills, an absent policy menu uses the disclosed completion of calling a raise or playing the highest remaining card face up. This is not solver evidence. The UI gives the rule before play and never indicates which private holding needed it. Asset errors are never handled by this rule. Use Hands to change the setup or continue without a lock. Practice here in the Lab uses the selected decision prefix. It does not carry the subsequent moves into the deal.

The grade is conditional on the player's observation immediately before the accepted action. Match-win loss in percentage points is 100 times the gap to the best defined fixed-continuation action value. This is not an exploitative re-solve or a measure of player skill. Positive weights are sampled as integers. Practice never charges a mixed action. It marks positive weights below 0.25% as rare and retains their original probability. Off path means the player's sequence or all compatible opposing continuations have zero mass. Revisit shows the first departure observable at a player decision. Zero opposing reach leaves the conditional value undefined. Zero own reach can still admit counterfactual values, but completion frequencies are not recommendations. Lab shows reconstructed frequencies separately for a complete holding. Practice can show the same frequency in review. Neither view takes reach, a range, an action value or a grade from that reconstruction. Missing data, rejected ranges and a zero-reach observation have different meanings.

### Translated comparisons

Keep the actual observation for the timeline and first deviation. A reference policy can have an answer after an action it never takes. Without independent evidence of zero reach, report unknown reach. A positive weight, even 100%, does not establish that the move is worth teaching.

The reader conditions the original bidder's card sequence on the answer to a deferred counter. It can also project a redundant offer at a clinching stake, move a delayed third lead offer back before the winning second reply, or exchange two visible winning cards when the cheaper one would have sufficed. A face-down lead after a first-trick tie or on the last trick loses to a visible reply. For multiple consecutive counters, compare only after acceptance, with each deferred offer at that bidder's next card turn, identical card order, actor, last raiser, stake and pending state, and positive support on both sides of the comparison. These extra comparisons do not change Vega's sampler.

See the solver sources `SIX_DEFERRAL.md`, `TWELVE_DEFERRAL.md`, `play_ladder_counter.py` and `play_ladder.cpp`. The timing results concern game values. They do not price every observed action. A format 2 regression at 0–0 with a 6 turned up and the dealer holding A 7♥ 7♣ records a reconstructed fold frequency of 3,446,587 / 10,928,424 against an immediate counter despite a guaranteed winner. The immediate counter is absent from the original policy. The later offer also has zero opposing reach.

## Local verification

For authorized QA only, start the private exporter's loopback preview with its retained sample packs. Export the two settings above in the current shell using the loopback URL and the printed partial digest. Partial catalogs are restricted to local development. Start the web dev server on 127.0.0.1 port 3002 with the Study links enabled, public Study route and dev controls disabled. Run the following from this repository.

```sh
node offline-engine/check-catalog.mjs --sample
node offline-engine/check-pages.mjs
node offline-engine/check-translations.mjs
node offline-engine/check-lines.mjs
node offline-engine/audit-coverage.mjs
node offline-engine/check-eleven.mjs
node offline-engine/vega.mjs 100
node offline-engine/verify-ui.mjs
node offline-engine/check-game.mjs
node offline-engine/check-delivery.mjs
```

Run check-delivery against an optimized build with the offline shell. It exercises a dropped transfer, offline resume and play, cache damage, retry and incompatible releases in all three locales. Browser traces can contain private data. Keep them local and discard them after inspection.

The UI test uses Chrome, isolated contexts and temporary screenshots. Its mobile case is emulation with fourfold CPU throttling. The worker smoke timings exclude animation, rendering, IndexedDB and network startup. Repeat with the complete release digest and the private preview's --full mode. Omit --sample for check-catalog to assert every score and turn-up class. This check compares the opening charts, sampler and Practice evidence across the catalog. Run the separate native parity audit against every ordinary pack, including deep decisions and late offers. The full preview retains only the three ordinary play fixtures above, all opening charts and the eleven documents. Independently compare the reader to the native engine oracle on every distinct topology. Validate offline recovery, both save lanes, all locales, interrupted fetches and stale versions. Run make check and verify the pinned WASM build in CI. Leave the feature disabled if release checks fail.

For a real 0–0 Play launch, a scripted public counter, the bookmark, a Lab link and unlock across reloads, run `node offline-engine/check-game.mjs`. This test fixes the worker's initial deal to an available opening fixture. It checks that Play sends no session request or coaching slip. The browser checks require a separately started local game and the loopback reader.

### Format 2 measurements

With the complete inventory the optimized loopback build passed the desktop and 390 × 844 Chrome tests, including separate saves and the Lab return route. A sampled click to 50% slip opacity took 114 ms on desktop and 161 ms with fourfold CPU throttling at phone size. These are individual observations, not percentiles. They include rendering and the paper animation. CPU load matters. A separate Node smoke run through the WASM worker covered 1,200 hands and 2,729 warmed player turns with zero additional asset requests per turn. Median computation took 0.10 ms and p95 took 0.27 ms in that run. Five missing player menus all followed an observable departure. Physical phones and production delivery have not been measured.

The QA catalog was 462,215 bytes before HTTP compression. One ordinary score and turn-up index was at most 87,829 bytes. In the 0–0 opening fixture the median compressed page pair for one holding was 119,323 bytes, and the largest was 165,031 bytes. Practice reads both holdings. The compact Lab openings were at most 169,893 bytes for both seats together. A deeper Lab chart can be much larger because it may need every holding. No solver data is embedded in the app shell.


### Coverage audit

Run `node offline-engine/audit-coverage.mjs` for the retained fixtures. Use `--full` only with authorized access to all ordinary packs, beyond the loopback subset. The full audit reads about 300 MB of pinned parts. Keep any private authentication in the test process, outside the browser and the public build.

For one seeded physical deal at each of 1,296 format 2 positions, the audit followed every positive-weight action for both seats to the end of the hand. All 370,074 decisions had a policy, reaching 156,891 terminal histories. The audit groups physically interchangeable copies of the same card class. It does not cover every possible deal.

A separate set of 16 continuations per deal included forced counter chains, hidden cards and random legal plays. Of 143,805 visits, 73 had a comparison only and 11,721 had neither a direct policy nor a comparison. Every one of those visits followed an observable departure. For the latter group the first departure was an immediate counter in 10,216 cases, another action by the viewer in 1,370 and another opposing deviation in 135. These are stress-test counts with repeated prefixes. They do not estimate frequency in natural play. A reconstructed frequency never earns a grade. In 706 visits the reconstruction had no established departure, so reach stayed unknown.

### Delivery measurements

On a private direct object-storage connection, 18 successful samples after catalog load gave a median of 1.32 s for a fresh Practice position and 0.70 s for different holdings at the same position. The same hands required zero further reads. A separate HTTP/2 run measured 1.39 s for the catalog once, 505 ms median for a position index, and 714 ms median for a Lab opening. These are local Node timings and exclude browser rendering. Network interruptions also occurred.

With the opening already loaded, the Lab line `0x0 v4 mao![mh md 6] : r r6 r9 a 6 4` dropped from 29 reads and 27,773,470 bytes in 32.34 s to 3 reads and 218,034 bytes in 1.68 s. This is one before-and-after observation. The release has no original range after an immediate reraise. Only complete selected hands need comparison pages there. Earlier ranges and ordinary deep charts still use full data.

Chrome on the Android 14 emulator took 148 and 231 ms from touch to the Practice slip crossing 45% opacity, with no additional strategy fetches. Start to playable took about 1.4 s with a warm cache and 5 s in the earlier run. The emulator used a local fixture server. These are individual observations with animation and test overhead, separate from the network measurements.

## Match equity review

New local Play and unlocked Practice matches record a post-match analysis if the
catalog digest matches the generated equity table. A drill that later unlocks
still has a conditioned initial deal and stays excluded. Hosted sessions and
older saves have no complete deal record. Play never waits for analysis. A
missing pack leaves a retry in results and the Scorebook. The pending holding
pair stays in the local engine save until priced. Its analysis copy is then
discarded. Never include that pair in frames, review links or the Scorebook.

The table contains opener win probability before each deal, followed by the
opener's fixed continuation prices for each stake and winner. Regenerate with
the release's private equity.py exporter together with the catalog. The ten
physical vira ranks are equally likely. The highest two share class 8. At
eleven use the exact band values with the next dealer after settlement.
Evaluate the complete deal by following both reference policies from the
root and averaging their choices. This uses the actual pair for luck only.

For the viewer, let B be pre-deal equity, D be equity after seeing the deal
in the reference simulation, and E be equity at the actual next score or
the terminal result. Card luck sums D − B. Adjusted gain is final result
minus starting equity minus accumulated luck. These differences are measured
in percentage points. They are unbounded across hands. Adjusted win rate
subtracts mean luck from the raw win rate on the same complete sample.
The chart starts at B and plots E once per hand. The selected hand shows
B, D and E below the chart. For a single hand the plot includes D between
the start and finish. Open the chart from Match stats in the saved replay.
The Full games filter includes
local Vega matches. Practice, drills and legacy hosted Vega challenges stay
separate from that sample. The Statistics detail divides total estimated
cost by the number of graded moves across analyzed matches. A match with
zero graded moves still counts toward card luck. Neither adjustment is a
measure of individual skill.

A decision's cost uses the player's pre-action observation and Practice
grading. A player who left the reference strategy can still get a conditional
grade. Require zero own realization, positive opposing reach and a complete,
finite set of original action values. Compare the chosen value with the
maximum using the reference continuation. Never treat sampling fallback
weights as frequencies. Missing values, reconstructed policies and zero or
unknown opposing reach remain ungraded. The off-path tab still identifies
the first observable departure. The residual after graded costs includes opponent
actions, ungraded choices, mixed play and differences between information
available to the player and the full deal. It is not an opponent grade.

### Result card

Play quality is the fraction of available match equity retained across
graded decisions. For each choice use the best estimated win chance B at
that observation and Practice loss L, both in probability units. The score
is 100 × (1 − sum(L) / sum(B)). A supported mix receives full credit.
A loss of 0.20 counts ten times as much as 0.02 in the same sample.
The denominator weights choices by available equity. It can count equity
more than once across successive choices. The score describes this sample
of moves and does not predict the probability of winning a match.

Persist only the sum of best values and the viewer's dealer flag alongside
the existing per-hand aggregates. Do not impute missing values. Keep 100%
for zero measured loss. For a complete sample, green starts at 90% as a
display convention. For a partial sample show the number of moves graded
and the total number of moves. Withhold the percentage for the whole match.
A missing or zero denominator gets no grade.

Card luck compares the sum of D − B against independent random redeals of
both players' cards and the vira, holding the observed sequence of scores
and positions fixed. Here B is the pre-deal baseline described above, so
it cancels from the comparison. It would be incorrect to also condition
the redeals on the observed winners. The benchmark measures the luck of
these deals, without simulating a new match path or predicting player skill.

For format 2, regenerate the aggregate table in the trusted release environment
with the matching catalog, receipts, solver checkout and access to the
verified source archives. The exporter uses the solver's existing reader
and storage configuration. It reads roughly 4 GB for a cold run, retains
one group at a time in temporary storage, and never uploads anything.

```sh
python3 -B offline-engine/deal-counts.py "$VEGA_RELEASE_DIR" "$SOLVER_DIR" > deal-counts.tmp &&
  mv deal-counts.tmp src/lib/vega/deal-counts.ts
```

The exporter checks each ordinary policy's source digest, topology,
adjusted realization plans, per-deal probability mass and unrounded mean.
It also checks the exact eleven-point means across turn-ups. Each score
has 652,524,600 weighted deals, including both physical ranks represented
by the last turn-up class. Only the binned distributions and catalog digest
enter the web build. The browser rounds each opener equity to the nearest
half percentage point, reflects the bin for the dealer, then convolves the
distributions. Both tails include ties. Round the smaller tail up to a
whole percent, with a minimum of 1%. Show Typical for a tie across the
median. Counts per thousand are approximate. No individual holding pair
or opponent observation appears in the benchmark.

### Browser verification

Run node offline-engine/check-match.mjs /path/to/qa with the local public
UI on port 3002, dev controls off, public Lab links enabled, the generated
catalog digest and the preview origin from above. The directory must contain
release.json, 10-10-0.bin and eleven.bin from that release. Save just the
10-10-0 member of openings.bin as 10-10-0.opening using the offset and byte
length in release.json under openings.entries["10-10-0"]. Playwright serves
the corresponding ranges and writes private traces and screenshots there.
The cases start from a fixed deal at 10–10, control the reference draws,
play the accept and fold branches and verify the result, Lab and Practice links at the selected replay event,
navigation and saved review. No production service or provider is required.
