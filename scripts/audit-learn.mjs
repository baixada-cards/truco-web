// node --experimental-strip-types scripts/audit-learn.mjs
// Census of published rows, not a model of how often a person reaches them.
// Stream one shallow chart at a time and keep only counts.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { grade, matchesBand } from '../src/lib/learn.ts'

const origin = 'https://storage.googleapis.com/truco-study-artifacts/releases/20260717-full-225-v1/'
const read = file => execFileSync('curl', ['--retry', '2', '--max-time', '60', '-fsS', origin + file], {maxBuffer: 32 * 1024 * 1024})
const { spots, release } = JSON.parse(read('manifest.json'))
const totals = {}
for (const spot of spots) {
  const bytes = read(spot.file)
  if (createHash('sha256').update(bytes).digest('hex') !== release.artifacts[spot.file].sha256) throw Error(spot.file)
  const chart = JSON.parse(bytes)
  if (!matchesBand(spot, chart) || chart.format !== 'study-chart/v1') throw Error(spot.file)
  for (const node of chart.nodes) {
    const counts = totals[node.history.length] ??= { rows: 0, forced: 0, unreachable: 0, uncertain: 0, graded: 0, mixed: 0 }
    for (const row of node.rows) {
      counts.rows++
      if (row.actions.length <= 1) counts.forced++
      else if (!(row.w > 0)) counts.unreachable++
      else if (!grade(row, row.actions[0].c, chart.certificate?.assert_qgap_pp ?? 1)) counts.uncertain++
      else {
        counts.graded++
        if (row.actions.some(a => a.p > 0 && a.p < 1)) counts.mixed++
      }
    }
  }
}
console.log(release.id, spots.length, 'charts,', spots.filter(s => s.deep).length, 'deep files listed')
console.table(totals)
