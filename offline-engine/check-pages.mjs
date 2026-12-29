// Integration check against the loopback inventory. Corrupt responses must
// fail before decoding, then a good retry of the same observation must work.
import assert from 'node:assert/strict'
import { loadPolicy, openingPages, mainPages, warmVega } from '../src/lib/vega/assets.ts'
import { holdings } from '../src/lib/practice-drill.ts'
import { labChart } from '../src/lib/vega/lab.ts'
import { handCode } from '../src/lib/vega/reader.mjs'

const network=globalThis.fetch
let fault='digest',requests=0
globalThis.fetch=async(url,opts)=>{
  requests++
  const response=await network(url,opts)
  if(!fault) return response
  const data=new Uint8Array(await response.arrayBuffer())
  const headers=new Headers(response.headers)
  if(fault==='short') {
    fault=null
    return new Response(data.slice(0,-1),{status:response.status,headers})
  }
  if(fault==='digest') data[0]^=1
  if(fault==='range') headers.set('Content-Range','bytes 1-10/20')
  return new Response(data,{status:response.status,headers})
}
await assert.rejects(warmVega(),/Invalid Vega asset/)
fault=null
const catalog=await warmVega()
const holding={score:[0,0],seat:0,tc:0,cards:[0,1,2]}
for(const f of ['range','digest']) {
  fault=f
  await assert.rejects(loadPolicy(holding),/Invalid Vega asset/)
}
fault='short'
const before=requests
await loadPolicy(holding)
// The index retries once. Format 3 pages can span multiple checked ranges.
if(catalog.format===2) assert.equal(requests-before,4)
else assert.ok(requests-before>=4)

const spot={score:[0,0],dealer:1,tc:0}
const line=[27,28,29,31,1,0]
const signal=new AbortController().signal
const start=requests
// Both holdings have a supported rejoined row in their respective reference policy.
const cards=catalog.format===2?[11,9,1]:[12,9,1]
const focused=await labChart(spot,line,signal,[cards,[]])
if(catalog.format===2) assert.equal(requests-start,3)
else assert.ok(requests-start>=3)
const key=line.join('.'),id=cards.join()
assert.deepEqual(focused.translations[key][id],{kind:'rejoined',reach:'zero'})
assert.deepEqual(Object.keys(focused.unpriced[key]),[id])
const complete=await labChart(spot,line,signal)
assert.deepEqual(focused.nodes,complete.nodes)
assert.deepEqual(focused.unpriced[key][id],complete.unpriced[key][id])
assert.deepEqual(focused.translations[key][id],complete.translations[key][id])
const partial=await labChart(spot,line,signal,[cards.slice(0,2),[]])
assert.equal(partial.unpriced[key],undefined)
assert.deepEqual(partial.nodes,complete.nodes)
let matches=0, bytes=0
for(const score of [[0,0],[9,9],[10,10]]){
  const key=score.concat(0).join('-')
  bytes+=catalog.openings.entries[key][1]
  const compact=await openingPages(score,0)
  for(const seat of [0,1]) {
    const hands=holdings(0).map(h=>h.hand)
    const full=await mainPages(score,0,seat,hands)
    for(const cards of hands){
      const id=handCode(cards)
      const a=compact[seat].get(id),b=full.get(id)
      for(const events of seat ? [['raise'],...Array.from({length:13},(_,i)=>['up:'+i])] : [[]]) {
        const expected=b.lookup(events)
        assert.deepEqual(a.lookup(events),expected)
        if(expected) matches++
      }
    }
  }
}
console.log({matches,bytes,requests})

// Exercise the real Lab path, including an opponent's concealed play,
// a raised stake and a completely finished input with no next action.
const {move}=await import('../src/lib/vega/table.ts')
const {chartRow}=await import('../src/lib/vega/analysis.ts')
for(const [score,line] of [
  [[0,0],[0,27,28,31,2,7]],
  [[10,10],[2,3,26]],
  [[10,10],[2,3,7,0]],
  [[11,8],[33,0,2,7]],
  [[11,11],[1,2,3]],
]){
  const chart=await labChart({score,dealer:1,tc:0},line,new AbortController().signal)
  assert.ok(chart.nodes.length>1)
  if(line.includes(28)) {
    const rows=chart.unpriced['0.27.28']
    assert.ok(Object.values(rows).some(Array.isArray))
    for(const list of Object.values(rows).filter(Array.isArray))
      assert.ok(Math.abs(list.reduce((n,a)=>n+a.p,0)-1)<1e-10)
  }
  for(const node of chart.nodes){
    const sample=node.rows[Math.floor(node.rows.length/2)]
    const read=await loadPolicy({score,tc:0,cards:sample.hand,seat:node.player})
    assert.deepEqual(chartRow(sample.hand,0,node.history,read(node.history.map(move))),sample)
  }
  console.log('Lab',score,line,chart.nodes.map(n=>n.rows.length))
}
