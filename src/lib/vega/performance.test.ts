import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reviewSource } from '../review-source.ts'
import { comparison, reviewedArchive, summarize, type PerformanceData } from './performance.ts'
import { gradeChoices, type DealRecord } from './match.ts'
import { fromLab, checkedSetup } from './setup.ts'

const point = { hand:[7,7,0], dealer:false, history:[], playCount:0,
  vira:'4', band:{score:[0,0] as [number,number],tc:0,dealer:1 as const} }

test('comparison uses distinct ranks and requires every benchmark to be priced', () => {
  const calls:number[]=[]
  const penalty = comparison(point,c=>{calls.push(c); return c})
  assert.deepEqual(calls,[0,7])
  assert.equal(penalty,Math.log1p(7)/2)
  assert.equal(comparison(point,c=>c ? undefined : 0),undefined)
  assert.equal(comparison({...point,history:[27],dealer:true},c=>c===31?3:undefined),Math.log1p(3))
  assert.equal(comparison({...point,band:{...point.band,score:[11,0]}},c=>c===33?0:3),Math.log1p(3)/6)
})

test('sum penalties before scaling, retain negative scores and distinguish zero from no benchmark',()=>{
  const hand = (penalty:number,baseline:number) => {
    const performanceData:PerformanceData={version:1,penalty,baseline,compared:1,moves:[]}
    return {graded:1,decisions:2,performanceData}
  }
  const result=summarize([hand(1,0),null,hand(0,4)],8)
  assert.equal(result.performance,75)
  assert.deepEqual([result.compared,result.graded,result.decisions],[2,2,8])
  assert.equal(summarize([hand(0,0)]).performance,undefined)
  assert.equal(summarize([hand(2,1)]).performance,-100)
  assert.equal(summarize([hand(0,1)]).performance,100)
  assert.equal(summarize([hand(1,1)]).performance,0)
})

test('moves carry the original seat and pre-action history only, ordered by loss',()=>{
  const deal:DealRecord={score:[3,4],dealer:0,hero:0,vira:'4',tc:0,cards:[[],[0,7,7]],after:0,
    choices:[{history:[1],code:0,action:'play_face_up'}]}
  const grade=(loss:number)=>gradeChoices(deal,()=>({total:100,reach:0.00001,own:1,ownZero:false,opponentZero:false,
    actions:[{move:'up:7',weight:100,win:0.5},{move:'up:0',weight:0,win:0.5-loss}]}))
  const report=summarize([grade(0.01),null,grade(0.1)])
  assert.deepEqual(report.moves.map(m=>m.hand),[3,1])
  const first=report.moves[0]
  assert.deepEqual(first.alternatives,[7])
  assert.equal(first.bestWin,0.5)
  assert.equal(first.number,1)
  assert.equal(first.spot.score.join(),'3,4')
  const setup=fromLab(first.spot.text)!
  assert.equal(setup.score,'3x4')
  assert.equal(setup.drill.dealer,0)
  assert.deepEqual(checkedSetup(setup)?.line,[1])
})

test('return from Lab and Practice can only target a saved review or replay coordinate',()=>{
  assert.equal(reviewSource('?review=local-x&frame=0&s=test')?.hash,'match=local-x&frame=0')
  assert.equal(reviewSource('?review=local-x&hand=3&move=1&fromReview=1')?.hash,'match=local-x&review=1&hand=3&move=1')
  assert.equal(reviewSource('?review=//elsewhere&frame=1'),undefined)
  assert.equal(reviewSource('?review=id&frame=-1'),undefined)
})

test('account for every omission without charging or crediting unpriced choices',()=>{
  const data:PerformanceData={version:1,penalty:0,baseline:1,compared:1,moves:[]}
  const result=summarize([{graded:2,decisions:3,performanceData:data,
    excluded:[{number:2,reason:'opponent'}]},null],5)
  assert.equal(result.performance,100)
  assert.deepEqual(result.gaps,[{reason:'incompleteHistory',count:2},{reason:'opponent',count:1},{reason:'noBenchmark',count:1}])
})

test('backfilled grades agree with hand statistics and retain original deal luck and historical record',()=>{
  const report=summarize([])
  const hand={before:.5,dealt:.7,after:1,score:[9,8] as [number,number],dealer:0 as const,
    cost:0,graded:1,decisions:2,spot:'',vira:'4'}
  const archive={release:report.release,hands:[hand]}
  report.regraded=[{cost:.03,graded:2,decisions:2}]
  const revised=reviewedArchive(archive,report)
  assert.deepEqual(revised?.hands,[{...hand,cost:.03,graded:2}])
  assert.equal(hand.graded,1)
  assert.equal(reviewedArchive(archive,{...report,release:'old'}),archive)
})
