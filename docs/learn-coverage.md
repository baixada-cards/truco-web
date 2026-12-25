# Practice feedback and coverage

Practice evaluates a move only after the game accepts it. The lookup uses the
player's original three cards, score by role, turn-up class and public action
history immediately **before** the move. An opposing hidden play is always
code 26. A three-point stake at 11–11 is automatic. At 10–10 the position of
an accepted raise is required. If that history is unavailable after a resume,
the client declines to reconstruct it.

Study gives an acting player's estimated action value Q on a scale from −1
to +1. Estimated match win percentage is 50 × (1 + Q). Estimated cost in
percentage points is 50 × (highest available Q − chosen Q). Use the
unrounded values, never frequency or the eventual outcome. A mixed play
can be tied for best or have a small estimated difference. These are
model estimates under the published continuation strategy. They do not
establish optimal play or guarantee that the live opponent samples the same
frequencies. Adding costs across a hand would conflate different positions.

A supported play in the mix receives no penalty. If any supported action
is more than 1 pp below the best published value, Practice withholds the
comparison. It only charges an estimated loss for a zero-frequency action
more than 1 pp behind. The client withholds grades on missing moves, malformed values, nonpositive
opponent reach or unreliable rows. It compares the strategy's expected cost
with the smaller of the export's purification threshold and 1 pp. An inline
best-response gap above 1 pp also disqualifies a row. This is a conservative
product choice based on the Lab's caution boundary. Neither test proves the
individual values are accurate. For example, in 11x10-tc8-d1 with classes
8, 4, 3, the published mix folds 99.6576% of the time even though the
published accept value is 1.375 pp higher. Practice withholds that grade.

## Reproduce the shallow census

Run `node --experimental-strip-types scripts/audit-learn.mjs` with Node 24
and curl. It reads the public [20260717-full-225-v1 manifest](https://storage.googleapis.com/truco-study-artifacts/releases/20260717-full-225-v1/manifest.json),
verifies the file digest of each shallow chart and processes one chart at a
time. About 625 MB are transferred. No charts are written to disk.

| Prior actions | Rows | At most one action | Withheld | Eligible | Mixed among eligible |
|---|---:|---:|---:|---:|---:|
| 0 | 90,675 | 162 | 2,037 | 88,476 | 44,346 |
| 1 | 216,747 | 3,870 | 16,307 | 196,570 | 151,348 |
| 2 | 1,347,876 | 23,049 | 65,352 | 1,259,475 | 1,076,890 |

Of 1,628,217 multi-action rows, 1,544,521 (94.86%) pass the checks.
Rows are counted equally, including rare deals. This does not measure
coverage of human decisions. The 225 profiles cover 10–10, 11–11 and
single-eleven scores with both dealer roles. The manifest also lists 225
deep charts. The deep window includes three prior actions, plus a fourth
when the first action is accepting eleven. Later decisions, concessions,
missing chart actions and failed lookups remain ungraded.

## Compact positions and publication

The pinned public release covers 24 ordered scores, each with nine turn-up
classes. The opening player and dealer have distinct observations in each
profile. The **numbered seat dealing** also selects the source file.

- At 10–10, nine profiles have seat zero dealing. Reverse the seats when
  seat one deals. The acting player's role stays the same.
- At 11–11, 18 profiles cover both dealer seats. Use the exact seat first,
  as the bot does. For example, with a 4 turned up and an opening hand of
  3, 2, K, after K beats J the opening player plays the 2 with probability
  0.640925 in tc0 d0 and 0.989419 in tc0 d1. The embedded Lab must restore
  the file used for this decision.
- With just one player at eleven, 198 profiles put that player in seat zero.
  When seat one has eleven, transpose score and dealer together.

The Docker Practice stage reads the public manifest and one window at a
time. Both the manifest and reviewed SHA-256 pins must match every input.
The 450 inputs total 2,296,582,251 bytes. A container without a manifest
argument skips the downloads. Do not reuse a release ID for changed data.
A different release needs fresh reviewed pins. For the eleven-point
profiles, regenerate the hash list with `node scripts/pin-practice.mjs
path/to/manifest.json` and compare its output with `src/lib/practice-pins.ts`.

The build checks 153,837,071 action grades in 43,069,680 rows after decoding,
including withheld grades. This verifies transport fidelity. A strategy's
probabilities alone cannot establish the cost of an alternative play.
The original charts stay out of the repository and web image.

- V1 keeps the 23,391 immutable 10–10 files (84,806,142 bytes).
- V2 stores 517,086 eleven-point positions in 432 indexed archives
  (1,456,072,226 bytes including the indexes). Each archive starts with a
  four-byte little-endian index size and a JSON map of public keys to
  offsets relative to the payload and lengths. The server reads the index
  and just one gzip member. Keep these archives outside the public directory.
  Budget for the extra image size and full pack time on a cold build.

Practice requests a single position by source chart, acting role and observed
public line. The largest response body is 19,596 bytes. The URL never
contains a match ID, the player's cards, an unrevealed discard identity
or a proposed move. Requests omit credentials and referrer. The browser
selects the player's holding and precise observation locally, including
any known own face-down card. A transport change requires a new immutable
URL namespace.

Loading begins on the player's turn. Only an accepted move generates a
slip. An unavailable compact file can be retried in review and never
triggers a full chart download. Other releases retain the existing chart
reader. Opening the Lab explicitly requests the broader chart. The offline
shell does not pre-cache the position library.

### Reproduce

Use Node 24 and a reviewed public manifest URL or local path with its
sibling files. Start with a clean checkout with no generated archives.
For the full build omit the profile arguments. The following subset
covers the opt-in browser tests.

```sh
out=$(mktemp -d)
node scripts/pack-practice.mjs "$STUDY_MANIFEST_URL" "$out" 0 11x11-tc0-d0 11x11-tc0-d1 11x10-tc0-d1
mv "$out/practice" public/practice
mv "$out/practice-grid" practice-grid
PRACTICE_PACK_TEST=1 CI=1 pnpm test:e2e tests/e2e/offline.spec.ts --grep 'Practice'
```

The opt-in tests use simulated sessions with published strategy data
served by Next. For release, verify the production container with its real
manifest, check both routes and immutable cache headers, and test a cold
phone on a slow connection. Roll back the entire web image if its assets
and code disagree.

## Local history

Once a Practice hand ends, the browser saves the accepted decisions inside
the existing Scorebook entry. The hand records include the player's original
rank classes, visible history, selected actions, estimated values, strategy
frequencies, grading inputs and source release. They contain no opponent
private cards or engine checkpoints. Normal hosted replay frames remain
public. Live, unfinished comparisons stay in memory. Reloading during a hand
can lose that hand's earlier decisions. A late answer can update its own
completed hand, even after the next deal. Deleting the match deletes all
reviews, and an update cannot recreate a deleted match.

From Scorebook choose a completed Practice hand to reopen its comparison
offline. It starts with the largest eligible estimated cost. Several hands
can be saved for a match. A missing or unreliable grade is never assigned a
zero loss. A lost response to a pinned compact request can be retried with
the original observation while that release is supported. Pre-existing
matches lack these decision records and are not reconstructed from results.
The Lab's hand notation cannot represent an unknown opposing discard. Its
link is omitted for those positions. Saved comparisons stay on this browser.
