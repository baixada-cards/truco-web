import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Menu } from './reader.mjs'
import { gradingReliability, holdingChance, rangeReliability, tinyOpponentReach } from './reliability.ts'

const cards=[0,1,2]
const menu:Menu={
  own:1,ownZero:false,opponentZero:false,reach:48/9139,total:100,
  actions:[{move:'fold',weight:40,win:.5},{move:'call',weight:60,win:.5}]
}

test('Nico opening raises in hands 1 and 5 have tiny positive reach at very different call frequencies',()=>{
  // Published continuation values are rounded. Use the observed sequence
  // probability given the holding, before including its deal probability.
  for(const {hand,tc,copies,raiseChance,callWeight,fold,call} of [
    {hand:[0,1,4],tc:6,copies:64,raiseChance:1.445e-7,callWeight:13,fold:.44304,call:.38255},
    {hand:[0,3,11],tc:2,copies:16,raiseChance:3.878e-7,callWeight:54567246,fold:.20899,call:.16785}
  ]) {
    const total=100_000_000
    const response:Menu={...menu,total,reach:Math.fround(raiseChance*copies/9139),actions:[
      {move:'fold',weight:total-callWeight,win:fold},{move:'call',weight:callWeight,win:call}
    ]}
    const result=gradingReliability(response,hand,tc)
    assert.equal(result.kind,'tinyReach')
    assert.ok(Math.abs(result.opponentReach!-raiseChance)<1e-13)
    assert.ok(Math.abs(result.positiveGap!-100*(fold-call))<1e-10)
    assert.equal(result.supportedGap,callWeight===13?0:result.positiveGap)
    assert.equal(response.actions[1].weight,callWeight)
  }
})

test('condition on the physical holding once for ordinary and eleven-point menus',()=>{
  for(const [hand,copies] of [[[0,0,1],12],[[9,10,11],1],[[2,1,0],48]] as const) {
    const prior=holdingChance([...hand],0)
    assert.equal(prior,copies/9139)
    for(const reach of [Math.fround(prior),copies*7140/65252460]) {
      const result=rangeReliability({...menu,reach},[...hand],0)
      assert.equal(result.kind,'reliable')
      assert.ok(Math.abs(result.opponentReach!-1)<1e-7)
    }
    const reach=prior*tinyOpponentReach/2
    assert.equal(gradingReliability({...menu,reach},[...hand],0).kind,'tinyReach')
    assert.equal(gradingReliability({...menu,reach:2*reach},[...hand],0).kind,'reliable')
  }
})

test('only original zero reach establishes an impossible opposing sequence',()=>{
  const translated:Menu={...menu,translation:'counter',opponentZero:null,reach:undefined}
  assert.deepEqual(gradingReliability(translated,cards,0),{kind:'translated'})
  assert.deepEqual(gradingReliability({...menu,opponentZero:true,reach:0},cards,0),
    {kind:'offPath',opponentReach:0})
  for(const data of [null,{...menu,opponentZero:null},{...menu,reach:undefined},
    {...menu,reach:NaN},{...menu,reach:-1},{...menu,reach:1}]) {
    assert.deepEqual(gradingReliability(data,cards,0),{kind:'unknown'})
  }
  const reduced:Menu={ownZero:null,opponentZero:null,total:1,actions:[{move:'up:2',weight:1,win:null}]}
  assert.deepEqual(gradingReliability(reduced,cards,0),{kind:'unknown'})
  const unpriced={...menu,actions:reduced.actions}
  assert.equal(rangeReliability(unpriced,cards,0).kind,'reliable')
  assert.equal(gradingReliability(unpriced,cards,0).kind,'unknown')
})

test('a rare ticket contributes to the diagnostic gap without blocking every grade',()=>{
  const actions=[
    {move:'fold',weight:999,win:.5},{move:'call',weight:1,win:.48},
    {move:'raise',weight:0,win:.3}
  ]
  const mixed={...menu,total:1000,actions}
  for(const order of [actions,[...actions].reverse()]) {
    const result=gradingReliability({...mixed,actions:order},cards,0)
    assert.equal(result.kind,'reliable')
    assert.equal(result.supportedGap,0)
    assert.ok(Math.abs(result.positiveGap!-2)<1e-10)
  }
  const close={...menu,actions:[menu.actions[0],{...menu.actions[1],win:.4995}]}
  assert.equal(gradingReliability(close,cards,0).kind,'reliable')
  const missed={...mixed,actions:actions.map(a=>a.move==='raise'?{...a,win:.6}:a)}
  assert.equal(gradingReliability(missed,cards,0).kind,'conflict')
})

test('the 0.25% boundary uses exact integer tickets even for eleven-point weights',()=>{
  const total=BigInt('400000000000000000000')
  const cutoff=total/BigInt(400)
  for(const weight of [cutoff-BigInt(1),cutoff,cutoff+BigInt(1)]) {
    const result=gradingReliability({...menu,total,actions:[
      {move:'fold',weight:total-weight,win:.5},{move:'call',weight,win:.48}
    ]},cards,0)
    assert.equal(result.kind,weight<cutoff?'reliable':'conflict')
    assert.equal(result.supportedGap,weight<cutoff?0:result.positiveGap)
  }
})

test('malformed ticket counts cannot justify a grade',()=>{
  for(const weight of [-1,0.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1]) {
    const actions=[{...menu.actions[0],weight},menu.actions[1]]
    assert.equal(gradingReliability({...menu,actions},cards,0).kind,'unknown')
  }
  for(const total of [0,-1,100.5,NaN,Infinity,99,101,BigInt(99)]) {
    assert.equal(gradingReliability({...menu,total},cards,0).kind,'unknown')
  }
  const actions=menu.actions.map(a=>({...a,weight:0}))
  assert.equal(gradingReliability({...menu,actions,total:0},cards,0).kind,'unknown')
})

test('completion weights after an own deviation never establish a supported mix',()=>{
  const conditional:Menu={...menu,ownZero:true,own:0,total:2,actions:[
    {move:'fold',weight:1,win:.5},{move:'call',weight:1,win:.2}
  ]}
  assert.deepEqual(gradingReliability(conditional,cards,0),{kind:'reliable',opponentReach:1})
  assert.equal(gradingReliability({...conditional,reach:1e-12},cards,0).kind,'tinyReach')
  assert.equal(gradingReliability({...conditional,own:1},cards,0).kind,'unknown')
})
