import {strict as assert} from 'node:assert'
import {readFile} from 'node:fs/promises'
import {opening} from '../src/lib/vega/opening.ts'
import {startDeal,observe,move,scriptedReply,playLocal} from '../src/lib/vega/table.ts'
import {loadPolicy} from '../src/lib/vega/assets.ts'
import {departure} from '../src/lib/vega/analysis.ts'
let response
const network=globalThis.fetch
const bytes=await readFile(new URL('../public/offline/engine.wasm',import.meta.url))
globalThis.fetch=(url,options)=>url==='/offline/engine.wasm'?Promise.resolve(new Response(bytes)):network(url,options)
globalThis.self={postMessage:m=>{response=m}}
await import('../public/offline/worker.js')
async function run(request){
 await self.onmessage({data:{id:0,request}})
 assert.equal(response.error,undefined)
 return response.record
}
let seed=97420
const random=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor(seed/2**32*n)}
let count=0,missing=0
for(const score of [0,10,11]) {
 const setup=opening({vira:'4',dealer:1,range:'? ? ?'},[score,score])
 for(let i=0;i<20;i++) {
   const matchId='local-'+i
   const record=await run({op:'create',matchId,seed:42,options:{botKind:'solver',startingDealer:1,openingScore:{0:score,1:score},openingDeal:setup.deal()}})
   const start=startDeal(record.session,true)
   if(!score){
     // Chained counters are legal physical actions, even if pruned.
     const seeded=await playLocal(record,structuredClone(start),run,undefined,[27,28,31,29])
     assert.deepEqual(seeded.session.observation.line,[27,28,31,29,31])
   }
   const policies=await Promise.all([loadPolicy(start.player),loadPolicy(start.bot)])
   for(let k=0;k<75;k++){
     const deal=structuredClone(start)
     let next=record
     while(next.session.publicView.hand_in_progress){
       const {session}=next
       const seat=session.publicView.current_player
       const d=seat?deal.bot:deal.player
       const lookup=policies[seat]
       const row=lookup(d.line.map(move))
       count++
       if(!row){
         missing++
         assert.ok(departure(d,lookup),'unexplained missing row at '+d.line.join())
         assert.ok([31,0,1,2,3,4,5,6,7,8,9,10,11,12].includes(scriptedReply(session)))
       }
       const legal=session.legalActions.filter(a=>!['fold','concede_hand','fold_eleven'].includes(a.type))
       const action=legal[random(legal.length)]
       observe(deal,session,action)
       next=await run({op:seat?'solver':'action',matchId,seed:0,previous:next,action})
     }
   }
 }
 console.log({score,count,missing})
}
