import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { opening } from '../src/lib/vega/opening.ts'
import { startDeal,playLocal,observe,move,moveCode } from '../src/lib/vega/table.ts'
import { warmVega,loadPolicy } from '../src/lib/vega/assets.ts'
import { departure } from '../src/lib/vega/analysis.ts'
import { sample } from '../src/lib/vega/reader.mjs'

let response,requests=0
const network=globalThis.fetch
const bytes=await readFile(new URL('../public/offline/engine.wasm',import.meta.url))
globalThis.fetch=(url,options)=>{
  if(url==='/offline/engine.wasm') return Promise.resolve(new Response(bytes))
  requests++
  return network(url,options)
}
globalThis.self={postMessage:m=>{response=m}}
await import('../public/offline/worker.js')
async function run(request) {
  await self.onmessage({data:{id:0,request}})
  assert.equal(response.error,undefined)
  return response.record
}
await warmVega()
let count=0,turns=0,missing=0
const times=[]
const scores=['0x0','10x10','9x9','11x11','11x8','3x11']
for(const pair of scores) for(const dealer of [0,1]) {
  const score=pair.split('x').map(Number)
  const setup=opening({vira:'4',dealer,range:'? ? ?'},score)
  assert.equal(setup.total,65252460)
  for(let i=0;i<Number(process.argv[2]??5);i++){
    const matchId='local-'+count++
    let record=await run({op:'create',matchId,seed:0,options:{
      botKind:'solver',startingDealer:dealer,openingScore:{0:score[0],1:score[1]},openingDeal:setup.deal()}})
    const deal=startDeal(record.session,true)
    try {
      record=await playLocal(record,deal,run)
      const warmed=requests
      const read=await loadPolicy(deal.player)
      while(record.session.publicView.hand_in_progress){
        const t=performance.now()
        assert.equal(record.session.publicView.current_player,0)
        const line=deal.player.line
        const row=read(line.map(move))
        if(!row) {
          // A player can force a pruned private continuation. It must
          // have an earlier observable deviation, never a fabricated cost.
          missing++
          assert.ok(departure(deal.player,read),JSON.stringify(deal.player))
        }
        const legal=record.session.legalActions.filter(a=>a.type!=='concede_hand')
        const picked=row && moveCode(sample(row),line)
        let action
        if(i%2===0 && row) action=legal.find(a=>{
          const copy=structuredClone(deal)
          observe(copy,record.session,a)
          return copy.player.line.at(-1)===picked
        })
        else action=legal[(i+turns)%legal.length]
        assert.ok(action)
        observe(deal,record.session,action)
        record=await run({op:'action',matchId,seed:0,previous:record,action})
        record=await playLocal(record,deal,run)
        times.push(performance.now()-t)
        turns++
        assert.equal(requests,warmed)
      }
    } catch(error) {console.error(pair,deal,record.session.legalActions);throw error}
  }
}
times.sort((a,b)=>a-b)
console.log({count,turns,missing,requests,p50:times[Math.floor(turns/2)],p95:times[Math.floor(turns*.95)]})
