# Local Vega and Practice

This is opt-in. Leaving both public environment settings unset preserves the hosted game and the existing Study release. Changing the web build alone does not authorize distribution of any solver data.

## Release contract

Generate and check the version 2 inventory in the private solver workspace. Use its release tools and a reviewed, complete source. Preserve the source and its unmodified weights. Every published row, including the late offer correction, derives from that same release. An arbitrary probability threshold is insufficient evidence for pruning. Regenerate values, reach, Lab subsets and hashes together after any change to the deployed policy.

Set `NEXT_PUBLIC_VEGA_URL` to the authorized immutable static directory and `NEXT_PUBLIC_VEGA_SHA256` to the lowercase SHA-256 of the exact release.json bytes. Enable the existing Study route and launcher link, and disable the hosted dev controls. Use a secure origin. Do not put credentials, signed URLs, private addresses or raw policy files in this repository. Both public settings will be visible to players. A separate authorization and access review is required before any public release.

The root inventory must cover all 1,296 combinations of opener score, dealer score and turn-up class. Both seats use the same class index. Keep the bytes of every object immutable at its versioned URL. Serve release.json with HTTP 200. Serve the binary objects as identity-encoded byte ranges with 206 and an exact Content-Range. For a separate origin, allow the game origin and expose Content-Range. The server must neither decompress nor transcode the members. A CDN can cache immutable bytes. No session, cookie or per-move service is needed. Keep old release URLs available for rollback. Existing hosted IDs continue to use their original service. A saved local hand is bound to its catalog digest. Finish the hand on that build before switching versions. An incompatible hand must never silently change strategy.

Selecting Vega warms the catalog. A deal warms the bot's holding and, in Practice, the player's holding. A single ordinary holding has a main page and a late-offer page. The two seats share an index. Eleven-point positions share a document per score and turn-up class. The browser authenticates each requested compressed member before inflation, with bounds of 2 MiB compressed and 4 MiB decoded. Its memory caches retain six holding policies, four indices, three eleven-point documents, four Lab opening subsets and two Lab seat ranges. They are not persistent downloads. A new deal or page reload can require the network. Offline personas never require this inventory.

The Rust worker accepts optional openingScore and openingDeal for solver starts. It validates each action including external solver moves. The browser sends one solver operation per bot action. Its IndexedDB record holds both private hands and observation histories. Restrict this to single-player games. A determined player could inspect the local record or requested ranges. The UI, Lab links, grades and history frames use only the viewer's cards, visible public events and an unknown token for opposing face-down cards. Game state and frame writes use the same revision check as other local games. The game does not send a failed local start or a custom line to a hosted bot.

## Practice and analysis

The left score in Practice is yours. Lab strings use opener then dealer. Select the position before entering a line. Under Hands and history, select a range or type three strongest-first slots per alternative separated by |. A question mark leaves a slot open. Deals condition on the union of compatible physical pairs. Overlapping alternatives get no extra weight. Changing the turn-up preserves relative strengths in the range and revalidates the history. A line is confined to one hand. For instance, with a 4 turned up, `4 r r6 a 6 / 2` records a lead, raise, counter, call, reply and next lead. The engine replays the prefix before the new save is committed. A script can force Vega into an unsupported private history, including chains of immediate counters. Only for such scripted drills, an absent policy menu uses the disclosed completion of calling a raise or playing the highest remaining card face up. This is not solver evidence. The UI gives the rule before play and never indicates which private holding needed it. Asset errors are never handled by this rule. Use Hands to change the setup or continue without a lock. Practice here in the Lab uses the selected decision prefix. It does not carry the subsequent moves into the deal.

The grade is conditional on the player's observation immediately before the accepted action. Match-win loss in percentage points is 100 times the gap to the best defined fixed-continuation action value. This is not an exploitative re-solve or a measure of player skill. Positive weights are sampled as integers. Practice never charges a mixed action. It marks positive weights below 0.25% as rare and retains their original probability. Off path means the player's sequence or all compatible opposing continuations have zero mass. Revisit shows the first departure observable at a player decision. Zero opposing reach leaves the conditional value undefined. Zero own reach can still admit counterfactual values, but completion frequencies are not recommendations. Reduced or transported menus without comparable payoffs have policy-only feedback. Missing data, rejected ranges and a zero-reach observation have different meanings.

## Local verification

For authorized QA only, start the private exporter's loopback preview with its retained sample packs. Export the two settings above in the current shell using the loopback URL and the printed partial digest. Partial catalogs are restricted to local development. Start the web dev server on 127.0.0.1 port 3002 with the Study links enabled, public Study route and dev controls disabled. Run the following from this repository.

```sh
node offline-engine/check-catalog.mjs --sample
node offline-engine/check-pages.mjs
node offline-engine/check-lines.mjs
node offline-engine/check-eleven.mjs
node offline-engine/vega.mjs 100
node offline-engine/verify-ui.mjs
```

The UI test uses Chrome, isolated contexts and temporary screenshots. Its mobile case is emulation with fourfold CPU throttling. The worker smoke timings exclude animation, rendering, IndexedDB and network startup. Repeat with the complete release digest and the private preview's --full mode. Omit --sample for check-catalog to assert every score and turn-up class. The full preview retains only the three ordinary play fixtures above, all opening charts and the eleven documents. Independently compare the reader to the native engine oracle on every distinct topology. Validate offline recovery, both save lanes, all locales, interrupted fetches and stale versions. Run make check and verify the pinned WASM build in CI. Leave the feature disabled if release checks fail.
