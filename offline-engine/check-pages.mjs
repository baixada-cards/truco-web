// Integration check against the loopback inventory. Corrupt responses must
// fail before decoding, then a good retry of the same observation must work.
import assert from 'node:assert/strict'
import { loadPolicy, openingPages, mainPages, warmVega } from '../src/lib/vega/assets.ts'
import { holdings } from '../src/lib/practice-drill.ts'
import { handCode } from '../src/lib/vega/reader.mjs'

const network=globalThis.fetch
let fault='digest',requests=0
globalThis.fetch=async(url,opts)=>{
  requests++
  const response=await network(url,opts)
  if(!fault) return response
  const data=new Uint8Array(await response.arrayBuffer())
  const headers=new Headers(response.headers)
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
fault=null
await loadPolicy(holding)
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
