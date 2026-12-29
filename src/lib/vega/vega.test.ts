import { choice, gradeChoices, pricesFor, totals, type DealRecord } from './match.ts'
import { equity, equityRelease } from './equity.ts'
import { playQuality, luckRank, bins, deals } from './ratings.ts'
import { counts, release } from './deal-counts.ts'

const pure=(move:string):Menu=>({...menu,actions:[{move,weight:1,win:null}],total:1})
import {test} from 'node:test'
import assert from 'node:assert/strict'
import { assessment,chartRow,departure } from './analysis.ts'
import { opening } from './opening.ts'
import { startDeal,observe,move,moveCode } from './table.ts'
import { checkedSetup,fromLab } from './setup.ts'
import { buildStudySpotString } from '../study-link.ts'
import { localFrame } from '../scorebook.ts'
import { Page,dealValue,attachOffers,comparison,decision,sample,readOffer,type Menu } from './reader.mjs'
import type {SessionPayload} from '../session-api.ts'
import {decisionCost,focusDecision,type Decision} from '../practice-review.ts'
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
const menu:Menu={own:1,reach:.0001,actions:[{move:'up:0',win:.5,weight:25},
  {move:'up:1',win:.5,weight:75},{move:'raise',win:.4,weight:0}],
  total:100,ownZero:false,opponentZero:false}
const item:Decision={id:1,code:0,trick:1,action:'play_face_up',analysis:'pending',point:{
  hand:[2,1,0],band:{tc:0,score:[0,0],dealer:1},history:[],dealer:false,vira:'4',playCount:0}}
test('grade the pre-action viewer policy, never charge a supported mix or invent an EV',()=>{
  const result=assessment(item,menu,'v')
  assert.deepEqual(result.analysis,{kind:'mix',frequency:.25,win:50})
  const loss=assessment({...item,code:27},menu,'v').analysis
  assert.ok(typeof loss==='object' && loss.kind==='loss' && Math.abs(loss.loss-10)<1e-12)
  assert.equal(assessment(item,null,'v').analysis,'missing')
  assert.equal(assessment(item,{...menu,opponentZero:true},'v').analysis,'offPath')
  assert.equal(assessment(item,{...menu,ownZero:true,own:0},'v').analysis,'offPath')
  assert.equal(chartRow([0,1,2],0,[],menu)?.own_reach,48/9139)
  const rare={...menu,actions:[{move:'up:0',win:.48,weight:1},{move:'up:1',win:.5,weight:999}],total:1000}
  assert.ok(Math.abs(decisionCost(assessment(item,rare,'v').analysis)!-2)<1e-10)
  const conflict={...menu,actions:rare.actions.map((a,i)=>({...a,weight:i?75:25}))}
  for(const code of [0,1,27,35]) {
    const choice:Decision={...item,code,action:code===35?'concede_hand':code===27?'raise':'play_face_up'}
    assert.equal(assessment(choice,conflict,'v').analysis,'conflict')
    assert.equal(assessment(choice,{...menu,reach:1e-12},'v').analysis,'tinyReach')
  }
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
const binding={tc:2,strategy:'ab'.repeat(32)}
const unit=BigInt(100_000_000_000_000), marker=BigInt(1)<<BigInt(63)

function format3Fixture() {
  const header=(size:number,magic:number,count:number)=>{
    const data=new ArrayBuffer(size)
    new Uint32Array(data,0,5).set([magic,0,0x210,count,2<<16])
    new Uint8Array(data,20,32).fill(0xab)
    return new DataView(data)
  }
  const page=header(56+20*3+20*9,0x33414756,3)
  const keys=[1,59,1917]
  keys.forEach((key,i)=>{
    page.setUint32(52+12*i,key,true)
    page.setUint32(60+12*i,24*i+3,true)
  })
  page.setUint32(88,9,true)
  const tickets=[unit-BigInt(1),BigInt(1),BigInt(0),marker,BigInt(0),BigInt(0),marker,marker,marker]
  tickets.forEach((weight,i)=>{
    page.setUint32(92+4*i,[0,1,27][i%3],true)
    page.setBigUint64(128+8*i,weight,true)
    page.setFloat64(200+8*i,i<6?[.49,.5,.48][i%3]:-1,true)
  })
  page.setFloat64(272,48/9139,true)
  page.setFloat64(280,1e-70,true)
  const late=header(52+48*3,0x334c4756,3)
  const parents=[unit,BigInt(0),BigInt(0)]
  const bets=[unit-BigInt(1),marker,BigInt(0)]
  for(let i=0;i<3;i++) {
    late.setUint32(52+4*i,i+1,true)
    late.setBigUint64(76+8*i,parents[i],true)
    late.setBigUint64(100+8*i,bets[i],true)
    late.setFloat64(124+8*i,.44,true)
    late.setFloat64(148+8*i,.45,true)
    late.setFloat64(172+8*i,.01,true)
  }
  return {page,late}
}

test('format 3 preserves tiny positive support, exact tickets and pure or uniform completions',()=>{
  const {page,late}=format3Fixture()
  const reader=attachOffers(new Page(page.buffer,0,[0,1,2],[0,0],binding),late.buffer)
  const first=decision(reader,[])!
  assert.equal(first.total,unit)
  assert.deepEqual(first.actions.map(a=>a.weight),[unit-BigInt(1),BigInt(1),BigInt(0)])
  assert.equal(first.own,1)
  // The original fixture's most frequent action is a full point worse.
  // Retain the exact tickets but withhold grades until the prices agree.
  assert.equal(assessment(item,first,'v').analysis,'conflict')
  first.actions[0].win=.5
  const rare=assessment({...item,code:1},first,'v')
  assert.equal(rare.analysis,'even')
  assert.equal(rare.evidence?.row.actions[1].p,1e-14)
  const pure=reader.lookup(['raise'])!
  assert.equal(pure.ownZero,true)
  assert.equal(pure.own,0)
  assert.equal(pure.reach,1e-70)
  assert.equal(sample(pure),'up:0')
  const reply={...item,point:{...item.point!,history:[27]}}
  assert.equal(assessment(reply,pure,'v').analysis,'tinyReach')
  const conditional=assessment(reply,{...pure,reach:.0001},'v')
  assert.ok(Math.abs(decisionCost(conditional.analysis)!-1)<1e-12)
  assert.deepEqual(conditional.evidence?.row.actions.map(a=>a.p),[0,0,0])
  const uniform=reader.lookup(['raise','fold'])!
  assert.equal(uniform.opponentZero,true)
  assert.deepEqual(uniform.actions.map(a=>[a.weight,a.win]),Array(3).fill([BigInt(1),null]))
  assert.equal(assessment(item,uniform,'v').analysis,'offPath')
  const offers=reader.offers!
  assert.deepEqual(readOffer(offers,0,2).actions.map(a=>a.weight),[unit-BigInt(1),BigInt(1)])
  assert.equal(sample(readOffer(offers,1,2)),'raise')
  assert.equal(sample(readOffer(offers,2,2)),'up:2')
})

test('format 3 sampling honors the last ticket and Practice preserves grading boundaries',t=>{
  const {page}=format3Fixture()
  const first=new Page(page.buffer,0,[0,1,2],[0,0],binding).read(0)
  let ticket=unit-BigInt(2)
  t.mock.method(crypto,'getRandomValues',(words:Uint32Array)=>{
    words[0]=Number(ticket>>BigInt(32))
    words[1]=Number(ticket&BigInt(0xffffffff))
    return words
  })
  assert.equal(sample(first),'up:0')
  ticket+=BigInt(1)
  assert.equal(sample(first),'up:1')
  first.actions[0].win=.5
  const cutoff=unit/BigInt(400)
  first.actions[0].weight=unit-cutoff
  first.actions[1].weight=cutoff
  const mix=assessment({...item,code:1},first,'v').analysis
  assert.ok(typeof mix==='object' && mix.kind==='mix')
  first.actions[2].win=.5-.0000499999
  assert.equal(assessment({...item,code:27},first,'v').analysis,'even')
  first.actions[2].win=.5-.0000500001
  const loss=assessment({...item,code:27},first,'v').analysis
  assert.ok(typeof loss==='object' && loss.kind==='loss')
  first.actions[2].win=null
  const missing=assessment({...item,code:27},first,'v')
  assert.equal(missing.evidence,undefined)
  assert.equal(decisionCost(missing.analysis),undefined)
})

test('format 3 rejects mixed, malformed and mismatched pages before sampling',()=>{
  const {page,late}=format3Fixture()
  const open=(data:ArrayBuffer=page.buffer,bind=binding)=>new Page(data,0,[0,1,2],[0,0],bind)
  assert.throws(()=>new Page(page.buffer,0,[0,1,2],[0,0]))
  assert.throws(()=>open(page.buffer,{...binding,tc:1}))
  assert.throws(()=>open(page.buffer,{...binding,strategy:'cd'.repeat(32)}))
  assert.throws(()=>open((page.buffer).slice(0,-4)))
  assert.throws(()=>attachOffers(open(),page.buffer))
  late.setBigUint64(100,unit+BigInt(1),true)
  assert.throws(()=>attachOffers(open(),late.buffer))
  page.setBigUint64(136,marker,true)
  assert.throws(()=>open())
  page.setBigUint64(136,BigInt(1),true)
  page.setUint32(64,1,true)
  assert.throws(()=>open())
  page.setUint32(64,59,true)
  page.setFloat64(280,NaN,true)
  assert.throws(()=>open())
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
  assert.deepEqual(departure(o,()=>raise),{at:1,code:28,by:'opponent',counter:true})
  assert.deepEqual(departure({...o,line:[1,1,26],seat:1},()=>menu),{at:2,code:26,by:'opponent'})
  assert.equal(departure({...o,line:[2,1,26],seat:1},()=>menu),undefined)
})

function fixture(seat:number,cards:number[],lookup:(events:string[])=>Menu|null) {
  return {seat,cards,caps:[4,4],lookup} as unknown as Page
}
function weights(masses:Record<string,number>):Menu {
  const actions=Object.entries(masses).map(([move,weight])=>({move,weight,win:.5}))
  return {...menu,actions,total:actions.reduce((n,a)=>n+a.weight,0)}
}
test('immediate counter conditions subsequent plays on having called',()=>{
  const page=fixture(0,[2,1,0],events=>{
    if(events.length===2) return weights({'up:0':1,'up:1':3})
    return events[2]==='up:0'?weights({call:1,fold:1}):weights({call:1,fold:0})
  })
  const answer=comparison(page,['raise','raise'])!
  assert.deepEqual(answer.actions.map(a=>[a.move,a.weight]),[['fold',BigInt(1)],['call',BigInt(7)]])
  const next=comparison(page,['raise','raise','call'])!
  assert.deepEqual(next.actions.map(a=>[a.move,a.weight]),[['up:0',BigInt(1)],['up:1',BigInt(6)]])
  for(const row of [answer,next]){
    assert.equal(row.translation,'counter')
    assert.equal(row.opponentZero,null)
    assert.equal(row.ownZero,null)
    assert.equal(chartRow([2,1,0],0,[],row),undefined)
    assert.equal(assessment(item,row,'v').analysis,'translated')
  }
})

test('0–0 vira 6, dealer A 7♥ 7♣: preserve the fold frequency with no endorsement',()=>{
  const cards=[6,11,12],seat=1,score=[0,0]
  const immediate=[7,6,8,27,28], later=[7,6,8,27,31,11,12,28]
  const page=fixture(seat,cards,h=>{
    if(h.length===1) return weights({'up:6':1})
    if(h.length===3) return weights({raise:1})
    if(h.length===5) return weights({'up:11':1})
    if(h.length===6) return weights({'up:12':1})
    if(h.length===8) return {...weights({fold:3446587,call:7481837}),opponentZero:true,reach:0}
    return null
  })
  const read=(h:string[])=>comparison(page,h)
  for(const line of [immediate,later]){
    const row=read(line.map(move))!
    assert.equal(Number(row.actions[0].weight)/Number(row.total),3446587/10928424)
    const exit=departure({cards,seat,score,tc:2,line},read)!
    assert.equal(exit.at,line.length-1)
    assert.equal(exit.by,'opponent')
    const point={...item.point!,hand:cards,band:{...item.point!.band,tc:2},
      history:line,dealer:true,vira:'6',playCount:line.filter(c=>c<27).length}
    const result=assessment({...item,point,action:'fold',code:32},row,'v',exit)
    assert.equal(result.analysis,'offPath')
    assert.equal(result.evidence,undefined)
    assert.equal(result.referenceFrequency,line===immediate?3446587/10928424:undefined)
    assert.equal(result.translation,line===immediate?'counter':undefined)
    assert.equal(decisionCost(assessment({...item,point,code:31,action:'accept_raise'},row,'v',exit).analysis),undefined)
  }
})

test('compare a final lead in canonical card order only after both cards are public',()=>{
  const page=fixture(0,[2,1,4],()=>null)
  const key=[2,0,1,3,5].reduce((v,c)=>32*v+c,1)
  const buffer=new ArrayBuffer(28)
  new Uint32Array(buffer).set([key,0,4,1])
  new Float32Array(buffer).set([.6,.5,.2],4)
  attachOffers(page,buffer)
  const original=decision(page,[2,0,1,3,5].map(move))!
  assert.equal(original.actions[1].win,.5)
  const copy=comparison(page,[2,0,1,5,3].map(move))!
  assert.equal(copy.translation,'cardOrder')
  assert.deepEqual(copy.actions.map(a=>a.weight),[1,3])
  assert.ok(copy.actions.every(a=>a.win===null))
  assert.equal(copy.reach,undefined)
  assert.equal(comparison(page,[2,0,1,5,0].map(move)),null)
})

test('a late offer is compared before the winning card without inferring original reach',()=>{
  const page=fixture(0,[2,1,4],h=>h.join()==='up:2,up:0,up:1,raise'?weights({fold:2,call:3}):null)
  const row=comparison(page,[2,0,1,5,27].map(move))!
  assert.equal(row.translation,'earlierOffer')
  assert.equal(row.opponentZero,null)
  assert.equal(assessment(item,row,'v').analysis,'translated')
})

test('a hidden lead is a forced win after a tie, not after a strict first win',()=>{
  const page=fixture(1,[0,1,2],()=>null)
  const read=(line:number[])=>comparison(page,line.map(move))
  assert.equal(read([0,0,26])?.translation,'hiddenLead')
  assert.equal(read([2,0,26]),null)
  const row=read([0,0,26,27,28])!
  assert.equal(row.translation,'counter')
  assert.equal(sample(row),'call')
  assert.deepEqual(read([0,0,26,27,28,31]),decision(page,[0,0,26,27,28,31].map(move)))
})

test('three deferred counters require every turn and positive support on both sides',()=>{
  // Opener wins the first trick, dealer wins the second and leads next.
  const actual=[27,28,29,30,31,2,0,1,3]
  const virtual=[27,31,2,28,31,0,29,31,1,30,31,3]
  const read=(row:Menu)=>fixture(1,[0,3,4],events=>events.join()===virtual.map(move).join()?row:null)
  const supported=weights({'up:4':1})
  const page=read(supported)
  assert.equal(comparison(page,actual.slice(0,5).concat(2).map(move)),null)
  assert.equal(comparison(page,actual.map(move))?.translation,'rejoined')
  for(const change of [{opponentZero:true},{ownZero:true},{opponentZero:null}]) {
    assert.equal(comparison(read({...supported,...change}),actual.map(move)),null)
  }
})

test('a deal averages the full reference mix, settles folds at the prior stake and masks down cards',()=>{
  const hands=[[0,1,2],[3,4,5]]
  const first=(h:string[])=>h.length===0?{...menu,actions:[
    {move:'raise',weight:25,win:null},{move:'up:0',weight:75,win:null}]}:
    pure(h.length===3?'up:1':'up:2')
  const second=(h:string[])=>pure(h[0]==='raise'?'fold':h.length===1?'up:3':h.length===2?'down:4':'up:5')
  const observed:string[][]=[]
  const value=dealValue(hands,[0,0],[h=>{observed.push([...h]);return first(h)},second],[.6,.3])
  assert.ok(Math.abs(value-.375)<1e-12)
  assert.ok(observed.some(h=>h.includes('down')))
  assert.ok(!observed.flat().includes('down:4'))
  assert.throws(()=>dealValue(hands,[0,0],[()=>({...menu,translation:'counter'}),second],[.6,.3]))
})
test('eleven pass rotates seats, accept settles at three and iron has no gate',()=>{
  assert.equal(equity.length,144)
  assert.ok(Math.abs(equity[0][0]-0.4906099945930)<1e-10)
  const cards=[[0,1,2],[3,4,5]]
  const pass=()=>pure('pass')
  for(const score of [[10,11],[11,10]] as [number,number][]) {
    const value=dealValue(cards,score,[pass,pass],pricesFor(score))
    assert.ok(Math.abs(value-.55314886724)<1e-10)
  }
  assert.equal(dealValue(cards,[11,10],[h=>pure(h.length?'up:1':'accept'),()=>pure('up:4')],pricesFor([11,10])),0)
  assert.equal(dealValue(cards,[11,11],[()=>pure('up:0'),()=>pure('up:4')],pricesFor([11,11])),0)
})
test('realized opposing cards cannot affect cost, graded count or Lab spot',()=>{
  const hand:DealRecord={dealer:1,hero:0,score:[0,0],after:.6,vira:'4',tc:0,
    cards:[[0,1,2],[5,6,7]],choices:[{history:[],code:27,action:'raise'}]}
  const first=gradeChoices(hand,()=>menu)
  assert.ok(Math.abs(first.cost-.1)<1e-10)
  assert.equal(first.graded,1)
  assert.equal(first.available,.5)
  hand.cards[1]=[10,11,12]
  assert.deepEqual(gradeChoices(hand,()=>menu),first)
  assert.equal(gradeChoices(hand,()=>({...menu,translation:'counter'})).graded,0)
  assert.equal(gradeChoices(hand,()=>({...menu,opponentZero:true})).graded,0)
  hand.choices[0].code=0
  const mixed=gradeChoices(hand,()=>menu)
  assert.equal(mixed.cost,0)
  assert.equal(mixed.available,.5)
})
test('persona decisions preserve pending offers and hide opposing discards',()=>{
  const st={turnup:{rank:'4'},score:{0:0,1:1},completed_rounds:[],current_round:{plays:[
    {player:0,visibility:'up'},{player:1,visibility:'up',card:{rank:'3'}},{player:1,visibility:'down',card:{rank:'5',suit:'CLUBS'}}]},
    pending_raise:{to:6,previous_value:3}}
  const session={humanPlayer:0,state:{current_hand:{state:st}}} as unknown as SessionPayload
  const c=choice(session,{type:'fold'},{history:[],code:0,action:'play_face_up'})
  assert.deepEqual(c.history,[0,8,26,28])
})
test('unpriced hands suppress totals and adjusted gains can be negative even in a win',()=>{
  const h={before:.47,dealt:.99,after:.36,graded:1,decisions:2,cost:.44,spot:'',dealer:1 as const,score:[10,10] as [number,number],vira:'4'}
  assert.equal(totals({hands:[h,null],release:'v'}),undefined)
  const r=totals({hands:[h,{...h,before:.36,dealt:1,after:1,cost:0}],release:'v'})!
  assert.ok(Math.abs(r.adjusted+.63)<1e-12)
  assert.equal(r.cost,.44)
  assert.equal(r.graded,2)
})

test('eleven grades a later choice after a tied deviation without inventing a frequency',()=>{
  const hand:DealRecord={dealer:0,hero:0,score:[10,11],after:1,vira:'4',tc:0,
    cards:[[0,1,8],[6,9,10]],choices:[
      {history:[33,8],code:10,action:'play_face_up'},
      {history:[33,8,10],code:9,action:'play_face_up'}]}
  const opening:Menu={...menu,total:1,actions:[{move:'up:9',win:.913,weight:1},{move:'up:10',win:.913,weight:0}]}
  const last:Menu={...opening,ownZero:true,own:0,actions:[{move:'up:6',win:.91,weight:0},{move:'up:9',win:.913,weight:1}]}
  const result=gradeChoices(hand,events=>events.length===2?opening:last)
  assert.equal(result.graded,2)
  assert.equal(result.cost,0)
  assert.deepEqual(result.excluded,[])
  assert.deepEqual(result.conditional,[{number:2,card:'5♦',priorCard:'5♠',loss:0}])
  const h={...result,before:.4,dealt:1,after:1,score:hand.score,dealer:hand.dealer,vira:hand.vira}
  const report=totals({release:'v',hands:[h]})!
  assert.equal(report.conditional,1)
  assert.equal(report.graded,2)
  assert.equal(report.adjusted,0)
  for(const blocked of [{opponentZero:true},{reach:0},{opponentZero:null},{reach:undefined},
    {reach:NaN},{ownZero:null},{own:undefined},{own:1},{translation:'counter' as const},
    {actions:last.actions.slice(0,1)},{actions:[...last.actions,last.actions[1]]},
    ...[null,NaN,Infinity,1.1,-.01].map(win=>({actions:[{...last.actions[0],win},last.actions[1]]}))]) {
    const comparison=gradeChoices(hand,events=>events.length===2?opening:{...last,...blocked})
    assert.equal(comparison.graded,1)
    assert.equal(comparison.excluded.length,1)
    assert.equal(comparison.conditional.length,0)
  }
})

test('ordinary conditional costs use the original decision values, never the sampling fallback',()=>{
  const hand:DealRecord={dealer:1,hero:0,score:[10,10],after:1,vira:'4',tc:0,
    cards:[[4,8,12],[5,6,6]],choices:[
      {history:[12,27],code:31,action:'accept_raise'}]}
  const opening:Menu={...menu,total:1,actions:[{move:'up:4',weight:1,win:.76},{move:'up:12',weight:0,win:.6}]}
  const response:Menu={ownZero:true,own:0,opponentZero:false,reach:.00001867,total:2,
    actions:[{move:'fold',weight:1,win:.36632967},{move:'call',weight:1,win:.27891314}]}
  const point={...item.point!,hand:[12,8,4],history:[12,27]}
  const call:Decision={...item,point,code:31,action:'accept_raise'}
  const exit={at:0,code:12,by:'player' as const}
  const priced=assessment(call,response,'v',exit)
  assert.ok(typeof priced.analysis==='object' && priced.analysis.kind==='conditional')
  assert.ok(Math.abs(priced.analysis.loss-8.741653)<1e-8)
  assert.equal('frequency' in priced.analysis,false)
  assert.deepEqual(priced.evidence?.row.actions.map(a=>a.p),[0,0])
  assert.deepEqual(response.actions.map(a=>a.weight),[1,1])
  const free=assessment({...call,code:32,action:'fold'},response,'v',exit)
  assert.equal(decisionCost(free.analysis),0)
  assert.equal(focusDecision([free,priced]),1)
  for(const by of ['opponent','player'] as const) {
    const blocked=assessment(call,response,'v',{...exit,by,counter:by==='player'})
    assert.equal(decisionCost(blocked.analysis),undefined)
  }
  const read=(events:string[])=>events.length?response:opening
  const graded=gradeChoices(hand,read)
  assert.equal(graded.graded,1)
  assert.equal(graded.conditional.length,1)
  assert.ok(Math.abs(graded.cost*100-priced.analysis.loss)<1e-10)
  hand.cards[1]=[0,0,1]
  assert.deepEqual(gradeChoices(hand,read),graded)
})


const rated={
  score:[10,10] as [number,number],viewerIsDealer:false,dealer:1 as const,vira:'4',spot:'',
  before:.472,dealt:.997,after:.366,graded:1,decisions:1,available:.8,cost:.4,
}

test('quality normalizes the sum of losses by available win chance, never by outcome',()=>{
  const small={...rated,available:.2,cost:.01}
  assert.equal(playQuality([rated]),.5)
  assert.equal(playQuality([small]),.95)
  assert.equal(playQuality([rated,small]),.59)
  assert.equal(playQuality([{...rated,after:1,dealt:0},small]),.59)
  assert.equal(playQuality([{...rated,cost:0}]),1)
  assert.equal(playQuality([{...rated,cost:.8}]),0)
  const missing={...rated,graded:0,available:0,cost:0}
  assert.equal(playQuality([missing,rated]),undefined)
  assert.equal(playQuality([{...rated,graded:24,decisions:35,cost:0}]),undefined)
  assert.equal(playQuality([missing]),undefined)
  assert.equal(playQuality([{...rated,available:0,cost:0}]),undefined)
  assert.equal(playQuality([rated,{...rated,available:undefined}]),undefined)
  assert.equal(playQuality([{...rated,available:NaN}]),undefined)
})

test('luck ranks independent redeals at the same scores, including ties and swapping dealer equity',()=>{
  const row=new Array(bins+1).fill(0)
  row[0]=deals*.7
  row[bins]=deals*.3
  const opener={...rated,score:[2,8] as [number,number],dealt:1}
  const dealer={...opener,score:[8,2] as [number,number],dealt:0,viewerIsDealer:true}
  const table:number[][]=[]
  table[2*12+8]=row
  assert.deepEqual(luckRank([opener],table),{side:'top',percent:30,perThousand:300})
  assert.deepEqual(luckRank([dealer],table),{side:'bottom',percent:30,perThousand:300})
  assert.deepEqual(luckRank([opener,opener],table),{side:'top',percent:9,perThousand:90})
  assert.deepEqual(luckRank([opener,{...dealer,dealt:1}],table),{side:'top',percent:21,perThousand:210})
  assert.deepEqual(luckRank([opener,dealer],table),{side:'typical'})
  assert.equal(luckRank([{...dealer,viewerIsDealer:undefined}],table),undefined)
  assert.equal(luckRank([opener,rated],table),undefined)
  assert.equal(luckRank([],table),undefined)
})

test('every score has a release-matched physical deal distribution with the correct expected equity',()=>{
  assert.equal(release,equityRelease)
  assert.equal(counts.length,144)
  for(const [i,row] of counts.entries()){
    assert.equal(row.length,bins+1)
    assert.ok(row.every(v=>Number.isSafeInteger(v) && v>=0))
    assert.equal(row.reduce((a,b)=>a+b),deals)
    const mean=row.reduce((sum,n,j)=>sum+n*j,0)/(bins*deals)
    assert.ok(Math.abs(mean-equity[i][0])<=.5/bins,'score '+i)
  }
  assert.deepEqual(luckRank([rated],counts),{side:'top',percent:3,perThousand:27})
  assert.deepEqual(luckRank([rated,{...rated,score:[10,11],viewerIsDealer:true,dealt:1}],counts),
    {side:'top',percent:1,perThousand:2})
})

test('conceding is priced identically in Practice and Scorebook, with both Nico raises screened',()=>{
  const point={...item.point!,hand:[3,2,2],history:[4],dealer:true,vira:'7',
    band:{dealer:1,tc:3,score:[4,0] as [number,number]}}
  const offer={...menu,total:1,actions:[
    {move:'raise',weight:1,win:.24246},{move:'up:2',weight:0,win:.23}]}
  const decision=assessment({...item,point,action:'concede_hand',code:35},offer,'v')
  const deal:DealRecord={score:point.band.score,dealer:1,hero:1,tc:3,vira:'7',cards:[[],[2,2,3]],after:0,
    choices:[{action:'concede_hand',code:35,history:[4]}]}
  const graded=gradeChoices(deal,()=>offer)
  assert.equal(graded.graded,1)
  assert.equal(graded.available,.24246)
  assert.ok(Math.abs(graded.cost*100-2.097)<.001)
  assert.equal(graded.cost,decisionCost(decision.analysis)!/100)
  assert.equal(decision.recovered?.release,'v')
  for(const [tc,cards,score,weight,reach] of [
    [6,[0,1,4],[0,0],13,1.445e-7*64/9139],
    [2,[0,3,11],[5,1],54567246,3.878e-7*16/9139],
  ] as const) {
    const response={...menu,total:1e8,reach,actions:[
      {move:'fold',weight:1e8-weight,win:.44},{move:'call',weight,win:.38}]}
    for(const code of [31,32]){
      const result=gradeChoices({...deal,tc,vira:tc===6?'K':'6',score:[...score],cards:[[],[...cards]],
        choices:[{action:code===31?'accept_raise':'fold',code,history:[27]}]},()=>response)
      assert.equal(result.graded,0)
      assert.equal(result.available,0)
      assert.equal(result.excluded[0].reason,'tinyReach')
    }
  }
})

test('a frequency rounded up to 0.25% does not excuse a lower-value play',()=>{
  const total=BigInt('400000000000000000000')
  const weight=total/BigInt(400)-BigInt(1)
  const below={...menu,total,actions:[
    {move:'up:0',weight,win:.48},{move:'up:1',weight:total-weight,win:.5}]}
  const result=assessment(item,below,'v')
  assert.ok(typeof result.analysis==='object' && result.analysis.kind==='loss')
  assert.ok(Math.abs(result.analysis.loss-2)<1e-10)
  assert.equal(assessment({...item,code:35},below,'v').analysis,'missing')
})

test('8–11 at eleven, K♦ 3♠ 6♠ with vira 5♠ has a certain last reply on a zero-reach line',()=>{
  const history=[33,0,10,5,8,2]
  const point={...item.point!,band:{score:[11,8] as [number,number],dealer:1,tc:1},
    hand:[10,8,5],dealer:true,history,vira:'5',playCount:5}
  const zero:Menu={...menu,ownZero:true,own:0,opponentZero:true,reach:0,actions:[
    {move:'up:8',weight:1,win:null},{move:'down:8',weight:1,win:null}],total:2}
  const choice:Decision={...item,point,code:8,card:'3♠'}
  const result=assessment(choice,zero,'v')
  const best=equity[11*12+11][0]
  assert.deepEqual(result.proof,{offPath:true})
  assert.deepEqual(result.analysis,{kind:'recovered',win:best*100,loss:0})
  assert.equal(result.evidence,undefined)
  for(const [code,action] of [[21,'play_face_down'],[35,'concede_hand']] as const){
    const skipped=assessment({...choice,code,action},zero,'v')
    assert.deepEqual(skipped.analysis,{kind:'recovered',win:0,loss:best*100})
  }
  const deal:DealRecord={score:point.band.score,dealer:1,hero:1,tc:1,vira:'5',
    cards:[[0,2,8],[5,8,10]],after:best,choices:[{history,code:8,action:'play_face_up'}]}
  const graded=gradeChoices(deal,events=>events.length===history.length?zero:null)
  assert.equal(graded.graded,1)
  assert.equal(graded.cost,0)
  assert.equal(graded.available,best)
  deal.choices[0]={history,code:35,action:'concede_hand'}
  const cost=gradeChoices(deal,events=>events.length===history.length?zero:null).cost
  assert.ok(Math.abs(cost-best)<1e-15)
})

test('a proof uses neither translated tickets nor a guessed range and never overrides unreliable prices',()=>{
  const point={...item.point!,hand:[7,5,3],dealer:true,history:[33,0,3,5,8,6],
    band:{dealer:1,tc:0,score:[11,8] as [number,number]}}
  const choice={...item,point,code:7}
  const actions=[{move:'up:7',weight:1,win:null},{move:'down:7',weight:0,win:null}]
  for(const weight of [0,1]){
    const translated:Menu={...menu,translation:'cardOrder',total:1,actions:[
      {...actions[0],weight},{...actions[1],weight:1-weight}],opponentZero:null,ownZero:null,reach:undefined}
    const result=assessment(choice,translated,'v')
    assert.equal(result.referenceFrequency,weight)
    assert.deepEqual(result.proof,{offPath:false})
    assert.equal(decisionCost(result.analysis),0)
    assert.equal(result.evidence,undefined)
    const exit={at:3,by:'opponent' as const,code:5}
    assert.deepEqual(assessment(choice,translated,'v',exit).proof,{offPath:true})
  }
  assert.equal(assessment(choice,{...menu,reach:1e-12,actions,total:1},'v').analysis,'tinyReach')
  const conflict={...menu,total:2,actions:[{...actions[0],win:1},{...actions[1],weight:1,win:0}]}
  assert.equal(assessment(choice,conflict,'v').analysis,'conflict')
})
