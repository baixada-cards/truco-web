# Learn feedback and coverage

Learn evaluates a move only after the game accepts it. The lookup uses the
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

The client withholds grades on missing moves, malformed values, nonpositive
opponent reach or unreliable rows. It compares the strategy's expected cost
with the smaller of the export's purification threshold and 1 pp. An inline
best-response gap above 1 pp also disqualifies a row. This is a conservative
product choice based on the Lab's caution boundary. Neither test proves the
individual values are accurate. For example, in 11x10-tc8-d1 with classes
8, 4, 3, the published mix folds 99.6576% of the time even though the
published accept value is 1.375 pp higher. Learn withholds that grade.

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
deep charts. Learn can request the deep window at three prior actions,
which is outside this census. Later decisions, concessions, missing chart
actions and failed lookups remain ungraded.

Review keeps only the current hand's accepted decisions in memory. Reloading
or resuming clears this history. The Lab opens on the largest eligible cost
with a representable position. Its hand notation cannot represent an unknown
opponent discard, so those decisions keep their readout without inventing a
card. The next deal clears the hand. Normal and offline games never wait for
Learn controls.
