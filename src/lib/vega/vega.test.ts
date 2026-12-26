import {test} from 'node:test'
import assert from 'node:assert/strict'
import { assessment,chartRow,departure } from './analysis.ts'
import { opening } from './opening.ts'
import { startDeal,observe,move,moveCode } from './table.ts'
import { checkedSetup,fromLab } from './setup.ts'
import { buildStudySpotString } from '../study-link.ts'
import { localFrame } from '../scorebook.ts'
import { Page,sample,type Menu } from './reader.mjs'
import type {SessionPayload} from '../session-api.ts'
import type {Decision} from '../practice-review.ts'
import {turnups} from '../practice-drill.ts'

test('condition on sets of physical cards once, including repeated range patterns',()=>{
  for(const {rank:vira} of turnups) {
    for(const dealer of [0,1] as const) {
      const setup=opening({vira,range:'? ? ? | ? ? ?',dealer},[3,4])
      assert.equal(setup.total,65252460)
      const [turned,hands]=setup.deal()
      const keys=[turned,...hands[0],...hands[1]].map(c=>c.rank+c.suit)
      assert.equal(new Set(keys).size,7)
    }
  }
  const drill={dealer:1 as const,vira:'4',range:'mc ? ? | mh ? ?',history:'4 r r6 a 6 / 2'}
  const setup=opening(drill,[0,0])
  assert.deepEqual(setup.steps.map(s=>s.seat),[0,1,0,1,1,1])
  assert.ok(setup.total>0)
  const [,hands]=setup.deal()
  assert.ok(hands[0].some(c=>c.rank==='4'))
  assert.ok(hands[1].some(c=>c.rank==='6'))
  assert.ok(hands[1].some(c=>c.rank==='2'))
  assert.throws(()=>opening({...drill,history:'4 r 7'},[0,0]))
  assert.throws(()=>opening({...drill,history:'4 r r6 a 6 / 2'},[11,0]))
  assert.throws(()=>opening({...drill,history:'4*'},[0,0]))
  assert.throws(()=>opening({...drill,range:'mc ? ?',history:'4 mc / 2'},[0,0]))
})
test('role scores are ordered by the viewer in Practice and by opener in the Lab',()=>{
  const setup=fromLab('3x8 v4 pe![mc ? ?] : 4 r r6 a 6 / 2')
  assert.equal(setup?.score,'8x3')
  assert.equal(setup?.drill.dealer,0)
  assert.deepEqual(checkedSetup(setup!)?.line,[0,27,28,31,1,7])
})
test('the observation, Lab link and scorebook never name a concealed opponent card',()=>{
  const other={id:'b',rank:'5',suit:'CLUBS'}
  const session={humanPlayer:0,botPlayer:1,state:{current_hand:{state:{
    score:{0:0,1:3},dealer:1,turnup:{rank:'4'},completed_rounds:[],
    current_round:{plays:[{player:1,card:other,visibility:'down'}]},
    hands:{0:[{rank:'6'},{rank:'7'},{rank:'3'}],1:[other,{rank:'4'},{rank:'Q'}]}
  }}},publicView:{current_player:1,hand_in_progress:false,score:{0:0,1:3}},playerView:{}} as unknown as SessionPayload
  const deal=startDeal(session,true)
  deal.player.line.push(1,3)
  observe(deal,session,{type:'play_face_down',card_id:'b'})
  assert.equal(deal.player.line.at(-1),26)
  assert.equal(deal.bot.line.at(-1),25)
  session.observation=deal.player
  const spot=buildStudySpotString(session)
  assert.ok(spot.ok && spot.text.endsWith('?*') && !spot.text.includes('5c'))
  assert.equal(localFrame(session).rounds[0][0].card,undefined)
})
const menu:Menu={own:1,reach:.012,actions:[{move:'up:0',win:.48,weight:25},
  {move:'up:1',win:.5,weight:75},{move:'raise',win:.4,weight:0}],
  total:100,ownZero:false,opponentZero:false}
const item:Decision={id:1,code:0,trick:1,action:'play_face_up',analysis:'pending',point:{
  hand:[2,1,0],band:{tc:0,score:[0,0],dealer:1},history:[],dealer:false,vira:'4',playCount:0}}
test('grade the pre-action viewer policy, never charge a supported mix or invent an EV',()=>{
  const result=assessment(item,menu,'v')
  assert.deepEqual(result.analysis,{kind:'mix',frequency:.25,win:48})
  const loss=assessment({...item,code:27},menu,'v').analysis
  assert.ok(typeof loss==='object' && loss.kind==='loss' && Math.abs(loss.loss-10)<1e-12)
  assert.equal(assessment(item,null,'v').analysis,'missing')
  assert.equal(assessment(item,{...menu,opponentZero:true},'v').analysis,'offPath')
  assert.equal(assessment(item,{...menu,ownZero:true,own:0},'v').analysis,'offPath')
  assert.equal(chartRow([0,1,2],0,[],menu)?.own_reach,48/9139)
  const rare={...menu,actions:[{move:'up:0',win:.48,weight:1},{move:'up:1',win:.5,weight:999}],total:1000}
  assert.equal(assessment(item,rare,'v').analysis,'rare')
})
test('first observable deviation survives later replies, null coverage stays distinct',()=>{
  const o={score:[0,0],tc:0,seat:0,cards:[0,1,2],line:[27,31]}
  assert.deepEqual(departure(o,()=>menu),{at:0,code:27,by:'player'})
  assert.equal(departure(o,()=>null),undefined)
  assert.deepEqual(departure({...o,seat:1,line:[0]},()=>({...menu,opponentZero:true})),{at:0,code:0,by:'opponent'})
  assert.equal(departure({...o,line:[0]},()=>menu),undefined)
})
test('integer sampling, every price step, and malformed assets',()=>{
  const large=BigInt('1000000000000000000000000')
  assert.equal(sample({...menu,actions:[{move:'call',weight:large,win:null}],total:large}),'call')
  assert.throws(()=>new Page(new ArrayBuffer(20),0,[0,1,2],[0,0]))
  for(const c of [0,12,13,25,27,28,29,30,31,32,33,34]){
    const prior=[27,28,29].slice(0,c-27)
    assert.equal(moveCode(move(c),prior),c)
  }
})
test('only still-live histories can become starting positions',()=>{
  const check=(history:string)=>opening({history,vira:'4',range:'? ? ?',dealer:1},[0,0])
  for(const line of ['7 4 / Q 6','7 4 / Q Q','4 4 / Q 6','7 4 / 6 Q / 2 3','r f'])
    assert.throws(()=>check(line),/Finished hand/)
  for(const line of ['7 4 / 6 Q','4 4 / 6 6','4 7 / 6 Q / 2']) assert.ok(check(line).total)
})

test('unsupported public offers and discards mark the first observable step',()=>{
  const o={score:[0,0],tc:0,seat:0,cards:[0,1,2],line:[27,28,31]}
  const raise={...menu,actions:[{move:'raise',win:.5,weight:1}],total:1}
  assert.deepEqual(departure(o,()=>raise),{at:1,code:28,by:'opponent'})
  assert.deepEqual(departure({...o,line:[1,1,26],seat:1},()=>menu),{at:2,code:26,by:'opponent'})
  assert.equal(departure({...o,line:[2,1,26],seat:1},()=>menu),undefined)
})
