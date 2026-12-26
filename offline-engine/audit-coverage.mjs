// One reproducible physical deal per position, both seats, several legal
// continuations. The WASM worker owns every turn and legality decision.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {loadPolicy} from '../src/lib/vega/assets.ts'
import {turnups} from '../src/lib/practice-drill.ts'
import {move,moveCode,observe,startDeal} from '../src/lib/vega/table.ts'
import {departure,chartRow,assessment} from '../src/lib/vega/analysis.ts'

const bytes=await readFile(new URL('../public/offline/engine.wasm',import.meta.url))
const network=globalThis.fetch
globalThis.fetch=(url,o)=>url==='/offline/engine.wasm'?Promise.resolve(new Response(bytes)):network(url,o)
let response
globalThis.self={postMessage:m=>{response=m}}
await import('../public/offline/worker.js')
async function run(request) {
  await self.onmessage({data:{id:0,request}})
  assert.equal(response.error,undefined)
  return response.record
}

const counts={},reasons={},examples={},grades={},sampler={}
let positions=0,turns=0
function add(group,key){group[key]=(group[key]??0)+1}
function dealFor(index,tc){
  let seed=193811+index
  const rand=n=>Math.floor(n*((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/2**32))
  const deck=['4','5','6','7','Q','J','K','A','2','3'].flatMap(rank=>
    ['DIAMONDS','SPADES','HEARTS','CLUBS'].map(suit=>({rank,suit})))
  const [up]=deck.splice(4*tc+rand(4),1)
  assert.equal(up.rank,turnups[tc].rank)
  const hand=p=>[0,1,2].map(i=>({...deck.splice(rand(deck.length),1)[0],id:'p'+p+'c'+i}))
  return {rand,openingDeal:[up,{0:hand(0),1:hand(1)}]}
}
async function prepare(index){
  const a=Math.floor(index/108), b=Math.floor(index/9)%12,tc=index%9
  const matchId='local-audit-'+index
  const {rand,openingDeal}=dealFor(index,tc)
  const root=await run({op:'create',matchId,seed:index,options:{botKind:'solver',startingDealer:1,openingScore:{0:a,1:b},openingDeal}})
  const base=startDeal(root.session,true)
  assert.deepEqual([...base.player.score,base.player.tc],[a,b,tc])
  return {root,matchId,base,rand}
}
// For this physical deal, branch on every supported play, including tiny
// weights. This catches a missing continuation even on a very rare branch.
let supported=0,leaves=0
async function visit(record,deal,policies){
  const {session}=record
  if(!session.publicView.hand_in_progress){ leaves++; return }
  const seat=session.publicView.current_player
  const o=seat?deal.bot:deal.player
  const read=policies[seat]
  const menu=read(o.line.map(move))
  assert.ok(menu && !menu.translation && !menu.ownZero && !menu.opponentZero,JSON.stringify(o))
  assert.equal(departure(o,read),undefined)
  const active=new Set(menu.actions.filter(a=>Number(a.weight)>0).map(a=>moveCode(a.move,o.line)))
  assert.ok(active.size)
  supported++
  for(const action of session.legalActions) {
    if(action.type==='concede_hand') continue
    const copy=structuredClone(deal)
    observe(copy,session,action)
    if(!active.delete((seat?copy.bot:copy.player).line.at(-1))) continue
    const next=await run({op:seat?'solver':'action',matchId:session.matchId,seed:0,previous:record,action})
    await visit(next,copy,policies)
  }
  assert.equal(active.size,0,JSON.stringify({o,missing:[...active]}))
}

async function audit({root,matchId,base,rand},policies){
  await visit(root,base,policies)
  for(let variant=0;variant<16;variant++){
    const deal=structuredClone(base)
    const departures=[]
    let next=root
    while(next.session.publicView.hand_in_progress){
      const {session}=next
      const seat=session.publicView.current_player
      const o=seat?deal.bot:deal.player
      const read=policies[seat], h=o.line.map(move)
      const raw=read(h), row=read(h,true), exit=departure(o,read)
      const priced=chartRow(o.cards,o.tc,o.line,row)
      const kind=row?.translation??(!row?'absent':row.ownZero?'zeroOwn':row.opponentZero?'zeroOpponent':priced?'valued':'policy')
      add(counts,kind)
      if (!raw) add(sampler,exit ? (row ? 'comparisonOnly' : 'absent') : 'unexplained')
      if (departures[seat]) assert.deepEqual(exit,departures[seat])
      if (exit) departures[seat]=exit
      if (h.some((_,i)=>o.line[i]>=28 && o.line[i]<=30 && o.line[i-1]===o.line[i]-1)) {
        assert.equal(priced,undefined)
        assert.ok(exit)
      }
      turns++
      if(!row){
        const why=!exit?'unexplained':exit.counter?'counter':exit.by
        add(reasons,why)
        examples[why]??=structuredClone(o)
      }
      const legal=session.legalActions.filter(a=>a.type!=='concede_hand')
      const choices=legal.map(a=>{
        const copy=structuredClone(deal)
        observe(copy,session,a)
        return {a,c:(seat?copy.bot:copy.player).line.at(-1)}
      })
      const continuing=choices.filter(({c})=>c!==32 && c!==34)
      const sample=pool=>pool[rand(pool.length)]
      let pick=sample(continuing)
      if(variant<2 && raw){
        const action=sample(raw.actions.filter(a=>Number(a.weight)>0))
        pick=choices.find(({c})=>c===moveCode(action.move,o.line))
        assert.ok(pick,JSON.stringify({o,move:action.move}))
      }else if(variant===2)pick=continuing.find(({c})=>c>=27 && c<=30)??pick
      else if(variant===3)pick=continuing.find(({c})=>c>=13 && c<26)??pick
      const item={code:pick.c,point:{hand:o.cards,band:{tc:o.tc},history:o.line}}
      const grade=assessment(item,row,'audit',exit)
      add(grades,typeof grade.analysis==='string'?grade.analysis:grade.analysis.kind)
      if(row?.translation){
        assert.equal(priced,undefined)
        assert.equal(grade.analysis,exit?'offPath':'translated')
        assert.equal(grade.evidence,undefined)
      }
      if(exit)assert.equal(grade.analysis,'offPath')
      observe(deal,session,pick.a)
      next=await run({op:seat?'solver':'action',matchId,seed:0,previous:next,action:pick.a})
    }
  }
  positions++
}
const all=process.argv.includes('--full')
const indices=all?Array.from({length:1296},(_,i)=>i):[0,9*117,10*117,11*117,11*108+8*9,3*108+11*9]
for(let k=0;k<indices.length;k+=4){
  const cases=[]
  for(const i of indices.slice(k,k+4))cases.push(await prepare(i))
  const policies=await Promise.all(cases.map(({base})=>Promise.all([loadPolicy(base.player),loadPolicy(base.bot)])))
  for(const [i,c] of cases.entries())await audit(c,policies[i])
  if(positions%108===0)console.log({positions,turns,supported,leaves,reasons})
}
console.log(JSON.stringify({positions,turns,supported,leaves,counts,grades,sampler,reasons,examples}))
assert.equal(reasons.unexplained??0,0)
assert.equal(sampler.unexplained??0,0)
