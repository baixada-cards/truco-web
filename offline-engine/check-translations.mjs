// Regression against the authenticated loopback set used by check-pages.mjs.
import assert from 'node:assert/strict'
import {mainPages} from '../src/lib/vega/assets.ts'
import {chartRow,departure} from '../src/lib/vega/analysis.ts'
import {comparison,decision,handCode} from '../src/lib/vega/reader.mjs'
import {holdings} from '../src/lib/practice-drill.ts'
import {move} from '../src/lib/vega/table.ts'
import {draftFitsLine} from '../src/lib/study-data.ts'

const hands=holdings(0).map(h=>h.hand)
function ungraded(row,cards,line,kind){
  assert.equal(row.translation,kind)
  assert.equal(row.ownZero,null)
  assert.equal(row.opponentZero,null)
  assert.equal(row.reach,undefined)
  assert.equal(row.own,undefined)
  assert.equal(chartRow(cards,0,line,row),undefined)
  assert.ok(row.actions.every(a=>a.win===null))
}
for(const points of [0,9,10]){
  const score=[points,points], line=[27,28]
  const pages=await mainPages(score,0,0,hands)
  let immediate=0,earlier=0
  for(const cards of hands){
    const page=pages.get(handCode(cards))
    const read=h=>decision(page,h)
    const result=comparison(page,line.map(move))
    ungraded(result,cards,line,points===0?'counter':'cap')
    const exit=departure({score,seat:0,cards,line,tc:0},read)
    if(exit.at===0) earlier++
    else {
      assert.deepEqual(exit,{at:1,code:28,by:'opponent',counter:true})
      immediate++
    }
  }
  console.log(points,'each, first departure on counter',immediate,'earlier',earlier)
  assert.equal(earlier+immediate,403)
  if(points!==0) continue
  let matched=0
  for(let i=1;i<=12;i++)for(let j=0;j<i;j++){
    const later=[27,31,i,28,31,j,29,31], actual=[27,28,29,31,i,j]
    for(const cards of hands) {
      if(!cards.includes(i)||!draftFitsLine(cards,0,later,{dealer:1,score},0))continue
      const page=pages.get(handCode(cards))
      const read=h=>decision(page,h)
      const row=read(later.map(move))
      const result=comparison(page,actual.map(move))
      if(row?.ownZero!==false || row.opponentZero!==false) {
        assert.equal(result,null)
        continue
      }
      assert.equal(read(actual.map(move)),null)
      ungraded(result,cards,actual,'rejoined')
      for(const a of row.actions) {
        const b=result.actions.find(b=>b.move===a.move)
        assert.equal(BigInt(a.weight)*BigInt(result.total),BigInt(b.weight)*BigInt(row.total))
      }
      assert.equal(departure({score,seat:0,cards,line:actual,tc:0},read).at,1)
      matched++
    }
  }
  assert.ok(matched>0)
  console.log('two deferred counters, exact weight matches',matched)
}
