// Walk the complete catalog through the web decoder. The compact opening
// subset and eleven pack fit in the local QA spool. No full archive needed.
import assert from 'node:assert/strict'
import { holdings } from '../src/lib/practice-drill.ts'
import { loadPolicy, openingPages, warmVega } from '../src/lib/vega/assets.ts'
import { handCode, decision } from '../src/lib/vega/reader.mjs'

const root=await warmVega()
const sample=process.argv.includes('--sample')
if(!sample) assert.equal(root.complete,true)
let positions=0,menus=0,totalHands=0,maxError=0
function check(row){
  if(!row) return
  assert.ok(row.actions.length>0)
  assert.equal(row.actions.reduce((s,a)=>s+BigInt(a.weight),0n),BigInt(row.total))
  for(const a of row.actions){
    assert.ok(BigInt(a.weight)>=0n)
    if(row.opponentZero) assert.equal(a.win,null)
    else assert.ok(Number.isFinite(a.win) && a.win>=0 && a.win<=1)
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
  let mass=0
  for(const {hand:cards,copies} of holdings(tc)){
    const page=seat=>seats[seat].get(handCode(cards))
    const reader=async seat=>eleven?loadPolicy({score,tc,seat,cards}):events=>decision(page(seat),events)
    const leader=await reader(0),dealer=await reader(1)
    const first=(actor?dealer:leader)([])
    check(first)
    mass+=first.reach
    maxError=Math.max(maxError,Math.abs(first.reach-copies/9139))
    assert.ok(Math.abs(first.own-1)<1e-8)
    const prefix=gate?['accept']:[]
    if(gate) check(leader(prefix))
    if(!eleven) check(dealer(['raise']))
    for(let i=0;i<13;i++) {
      if(i>=9 && cards.includes(i) || cards.filter(c=>c===i).length===(tc===i?3:4)) continue
      check(dealer([...prefix,'up:'+i]))
    }
    totalHands+=2
  }
  assert.ok(Math.abs(mass-1)<1e-6,key)
  positions++
}
assert.ok(maxError<1e-8)
if(!sample) assert.equal(positions,1296)
console.log({positions,totalHands,menus,maxError})
