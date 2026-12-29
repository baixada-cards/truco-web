// Walk the complete catalog through the web decoder. The compact opening
// subset and eleven pack fit in the local QA spool. No full archive needed.
import assert from 'node:assert/strict'
import { holdings } from '../src/lib/practice-drill.ts'
import { loadPolicy, openingPages, warmVega, release } from '../src/lib/vega/assets.ts'
import { handCode, decision, comparison, sample as draw } from '../src/lib/vega/reader.mjs'
import { labManifest, labChart } from '../src/lib/vega/lab.ts'
import { chartRow, assessment } from '../src/lib/vega/analysis.ts'
import { moveCode } from '../src/lib/vega/table.ts'

const root=await warmVega()
const sample=process.argv.includes('--sample')
if(!sample) assert.equal(root.complete,true)
const manifest=await labManifest()
assert.equal(manifest.release.id,release)
assert.equal(manifest.spots.length,Object.keys(root.ordinary).length+207)
const signal=new AbortController().signal
let positions=0,menus=0,totalHands=0,maxError=0
function check(row,cards,tc,events,eleven){
  assert.ok(row)
  assert.ok(!row.translation)
  assert.equal(row.opponentZero,row.reach===0)
  assert.equal(row.ownZero,row.own===0)
  if(root.format===3 && !eleven) {
    assert.equal(typeof row.total,'bigint')
    assert.equal(row.own,row.ownZero?0:Number(row.total)/1e14)
  }
  assert.ok(row.actions.length>0)
  assert.equal(row.actions.reduce((s,a)=>s+BigInt(a.weight),0n),BigInt(row.total))
  for(const a of row.actions){
    assert.ok(BigInt(a.weight)>=0n)
    if(row.opponentZero) assert.equal(a.win,null)
    else assert.ok(Number.isFinite(a.win) && a.win>=0 && a.win<=1)
  }
  const history=[]
  for(const event of events) history.push(moveCode(event,history))
  const chart=chartRow(cards,tc,history,row)
  if(row.opponentZero) assert.equal(chart,undefined)
  else {
    assert.equal(chart.w,row.reach)
    for(const [i,a] of row.actions.entries()){
      assert.equal(chart.actions[i].q,2*a.win-1)
      assert.equal(chart.actions[i].p,Number(a.weight)/Number(row.total))
    }
  }
  menus++
}
for(let a=0;a<12;a++) for(let b=0;b<12;b++) for(let tc=0;tc<9;tc++){
  const score=[a,b], key=[a,b,tc].join('-')
  const eleven=score.includes(11)
  if(sample && !eleven && !root.ordinary[key]) continue
  const seats=eleven ? null : await openingPages(score,tc)
  const gate=eleven && a!==b
  const actor=gate ? score.indexOf(11) : 0
  const doc=await labChart({score,tc,dealer:1},[],signal)
  assert.equal(doc.format,'vega/v'+root.format)
  assert.equal(doc.nodes[0].player,actor)
  const byHand=new Map(doc.nodes[0].rows.map(row=>[handCode(row.hand),row]))
  assert.equal(byHand.size,403)
  let mass=0
  for(const {hand:cards,copies} of holdings(tc)){
    const page=seat=>seats[seat].get(handCode(cards))
    const reader=async seat=>eleven?loadPolicy({score,tc,seat,cards}):events=>decision(page(seat),events)
    const leader=await reader(0),dealer=await reader(1)
    const first=(actor?dealer:leader)([])
    check(first,cards,tc,[],eleven)
    assert.deepEqual(chartRow(cards,tc,[],first),byHand.get(handCode(cards)))
    if(!eleven) assert.deepEqual(comparison(page(0),[]),first)
    const chosen=draw(first)
    const action=first.actions.find(a=>a.move===chosen)
    assert.ok(action.weight>0)
    if(first.actions.length>1) {
      const grade=assessment({point:{hand:cards,history:[],band:{tc}},code:moveCode(chosen,[])},first,release)
      assert.equal(grade.evidence.release,release)
      assert.equal(grade.evidence.row.actions.find(a=>a.c===moveCode(chosen,[])).p,Number(action.weight)/Number(first.total))
    }
    mass+=first.reach
    maxError=Math.max(maxError,Math.abs(first.reach-copies/9139))
    assert.ok(Math.abs(first.own-1)<1e-8)
    const prefix=gate?['accept']:[]
    if(gate) check(leader(prefix),cards,tc,prefix,eleven)
    if(!eleven) check(dealer(['raise']),cards,tc,['raise'],eleven)
    for(let i=0;i<13;i++) {
      if(i>=9 && cards.includes(i) || cards.filter(c=>c===i).length===(tc===i?3:4)) continue
      const events=[...prefix,'up:'+i]
      check(dealer(events),cards,tc,events,eleven)
    }
    totalHands+=2
  }
  assert.ok(Math.abs(mass-1)<1e-6,key)
  positions++
}
assert.ok(maxError<1e-8)
if(!sample) assert.equal(positions,1296)
console.log({format:root.format,release,positions,totalHands,menus,maxError})
