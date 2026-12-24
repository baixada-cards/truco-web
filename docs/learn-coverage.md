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
deep charts. Practice can request the deep window at three prior actions,
which is outside this census. Later decisions, concessions, missing chart
actions and failed lookups remain ungraded.

## Compact positions and publication

The Docker build uses the supplied public Study manifest. For the pinned
release in `src/lib/practice-source.ts`, the independent Practice stage reads
the nine 10–10 profiles, one window at a time. It checks every input against
both the release manifest and its pinned SHA-256. A different release needs
fresh reviewed pins. Do not reuse a release ID for changed data. A container
without the manifest argument skips this stage's downloads.

For this release the 18 charts produce 23,391 immutable gzip files, 84,806,142
bytes in total. The largest is 19,596 bytes. The build compares every decoded
row against the source with the same Practice grader, including all withheld
grades. The current count is 6,031,907 action comparisons in 1,935,414 rows.
These are transport checks, not a measure of strategy accuracy. The original
charts are never checked into the repository or copied into the web image.

Practice requests one file for the acting role, vira class and observed public
line. The score band is fixed at 10–10 in v1. The URL never contains a match
ID, the player's cards, an unrevealed discard identity or a proposed move.
Requests omit credentials and referrer. Files contain all holdings at that
position. The browser selects the original holding and precise observed
history locally. A face-down play by the actor is routed as hidden and its
known identity is used only in the local comparison. Changing the transport
or extending coverage requires a new immutable URL namespace.

Begin loading during the player's turn. Only an accepted move can generate
a slip. An unavailable compact file can be retried in review and never
triggers a full chart download. Other score bands still use the existing
Study worker. Opening the Lab explicitly requests the broader chart.
The offline shell does not pre-cache the position library.

### Reproduce

With Node 24, pass a local Study manifest with its sibling files or the
reviewed public HTTPS manifest to the converter. Use a fresh output root
per run. The script refuses overwrites. Append a list of vira classes to
restrict the job. For example, to check just the real two-play fixture:

```sh
node scripts/pack-practice.mjs "$STUDY_MANIFEST_URL" public 0
PRACTICE_PACK_TEST=1 CI=1 pnpm test:e2e tests/e2e/offline.spec.ts --grep 'Practice serves real'
```

This opt-in browser test uses a simulated deal and session replies. The two
strategy responses are actual generated files served by Next. The ordinary
suite uses small chart and packet fixtures. For a release, check the production
container with the public manifest argument, confirm the 10–10 opening and
continuation have immutable cache headers, then test a cold phone on a slow
connection. Roll back the entire web image if its assets and code disagree.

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
