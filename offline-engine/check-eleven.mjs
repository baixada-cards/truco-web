// Recompose the exported conditional value of a reply by integrating the
// browser's continuation values over every opponent observation.
import { strict as assert } from 'node:assert'
import { loadPolicy } from '../src/lib/vega/assets.ts'
import { holdings } from '../src/lib/practice-drill.ts'
let tested=0,largest=0
for(const score of [[11,11],[11,5],[5,11]]) for(const tc of [0,3,8]) {
  for(const [i,{hand:cards}] of holdings(tc).entries()) {
    if(i%17) continue
    const policy=await loadPolicy({score,tc,seat:1,cards})
    for(let lead=0;lead<13;lead++){
      const events=(score[0]===score[1]?[]:['accept']).concat('up:'+lead)
      const menu=policy(events)
      if(!menu.reach) continue
      for(const a of menu.actions){
        const next=events.concat(a.move)
        if(Number(a.move.slice(3))<=lead) continue
        const row=policy(next)
        assert.ok(row.reach>0)
        const v=row.actions.find(x=>x.weight).win
        const gap=Math.abs(v-a.win)
        largest=Math.max(gap,largest)
        assert.ok(gap<1e-10,JSON.stringify({score,tc,cards,next,v,expected:a.win}))
        tested++
      }
    }
  }
}
assert.ok(tested>1000)
console.log({tested,largest})
