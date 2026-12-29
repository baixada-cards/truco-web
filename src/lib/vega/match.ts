import { classOf } from '../study-link.ts'
import { classLabels } from '../study-data.ts'
import { turnups } from '../practice-drill.ts'
import { actionCode, reviewSpot } from '../learn.ts'
import type { SessionPayload, SessionAction, SessionCard } from '../session-api.ts'
import type { Position } from '../practice-page.ts'
import { decisionCost } from '../practice-review.ts'
import { assessment, departure } from './analysis.ts'
import { loadPolicy, type Policy } from './assets.ts'
import { move } from './table.ts'
import { equity, equityRelease } from './equity.ts'
import { comparison, type PerformanceData } from './performance.ts'
import { dealValue } from './reader.mjs'

type Score = [number,number]
type Choice = { history:number[]; code:number; action:SessionAction['type'] }
// Remains in the local engine save while evaluation is outstanding. Neither
// private deal data nor subsequent plays belong in a decision's Lab link.
export type DealRecord = {
  score:Score; dealer:0|1; hero:0|1; vira:string; tc:number; cards:number[][]
  choices:Choice[]; after:number
}
export type Exclusion = { number:number; reason:'own'|'opponent'|'translated'|'tinyReach'|'conflict'|'missing'; card?:string; priorCard?:string; tied?:boolean }
export type EquityHand = {
  // Earlier local saves lack these inputs. Never infer them from the outcome.
  available?:number; viewerIsDealer?:boolean
  performanceData?: PerformanceData
  excluded?: Exclusion[]
  conditional?: { number:number; card?:string; priorCard?:string; loss:number }[]
  before:number; dealt:number; after:number; cost:number; graded:number; decisions:number
  spot:string; dealer:0|1; score:Score; vira:string
}
export type MatchAnalysis = { release:string; hands:(EquityHand|null)[] }

function baseline(score:Score,hero:number,dealer:number) {
  if(score[hero]>=12) return 1
  if(score[1-hero]>=12) return 0
  const v=equity[score[1-dealer]*12+score[dealer]][0]
  return hero===dealer?1-v:v
}

// Capture before the worker advances. A persona can reply and then lead
// within one worker operation. The only intervening bids possible are a
// response to our raise and a new pending offer at the end of those plays.
export function choice(session:SessionPayload,action:SessionAction,previous?:Choice):Choice {
  const st=session.state.current_hand!.state
  const code=actionCode(session,action)??35
  if(session.observation) return {history:[...session.observation.line],action:action.type,code}
  const history=previous?[...previous.history,previous.code]:[]
  if(!history.length && (st.score[0]===11)!==(st.score[1]===11) && !st.pending_decision) history.push(33)
  const plays=[...st.completed_rounds.flatMap(r=>r.plays),...st.current_round.plays]
  const count=history.filter(c=>c<27).length
  const pending=st.pending_raise
  // An immediate counter leaves the original card turn pending. If a
  // card intervened, the previous offer must already have been accepted.
  if(previous?.action==='raise' && (!pending || plays.length>count)) history.push(31)
  for(const p of plays.slice(count)) {
    if(p.player===session.humanPlayer) throw Error('Incomplete decision history')
    history.push(p.visibility==='down'?26:classOf(p.card,st.turnup.rank))
  }
  if(pending) history.push(27+[3,6,9,12].indexOf(pending.to))
  return {history,code,action:action.type}
}

export function capture(session:SessionPayload,score:Score,choices:Choice[]):DealRecord {
  const st=session.state.current_hand!.state
  const {dealer,turnup:{rank:vira}}=st
  const tc=turnups.find(t=>t.rank===vira)!.tc
  const hands=(st as typeof st & {hands:Record<number,SessionCard[]>}).hands
  const plays=[...st.completed_rounds.flatMap(r=>r.plays),...st.current_round.plays]
  const cards=[1-dealer,dealer].map(player=>{
    const all=[...hands[player],...plays.filter(p=>p.player===player).map(p=>p.card)]
    return all.map(c=>classOf(c,vira)).sort((a,b)=>a-b)
  })
  const end=session.publicView.score
  return {score,hero:session.humanPlayer,dealer,tc,vira,cards,choices,
    after:baseline([end[0],end[1]],session.humanPlayer,1-dealer)}
}

export function pricesFor(score:Score) {
  if(!score.includes(11)) return equity[score[0]*12+score[1]].slice(1)
  // Eleven starts at three. Passing gives one to the other seat.
  const next=(seat:number,n:number)=>baseline([score[0]+(seat?0:n),score[1]+(seat?n:0)],0,0)
  return [next(0,3),next(1,3),next(score[0]===11?1:0,1)]
}

export function gradeChoices(deal:DealRecord,read:Policy) {
  const {dealer,hero,tc,vira,score,choices}=deal
  const seat=Number(hero===dealer)
  const hand=[...deal.cards[seat]].reverse()
  const point:Position={hand,band:{score,tc,dealer},dealer:!!seat,history:[],vira,playCount:0}
  const excluded:Exclusion[]=[]
  const conditional:NonNullable<EquityHand['conditional']>=[]
  const labels=classLabels(tc,vira)
  const performanceData:PerformanceData={version:1,penalty:0,baseline:0,compared:0,moves:[]}
  let cost=0,available=0,graded=0,largest=-1
  let spot=reviewSpot(point,true,true)!
  for(const [id,{code,history,action}] of choices.entries()) {
    const o={score:[score[1-dealer],score[dealer]],tc,seat,cards:hand,line:history}
    const exit=departure(o,read)
    const card=code<13?labels[code]:undefined
    const priorCard=exit?.by==='player' && exit.code<13 ? labels[exit.code] : undefined
    const current={...point,history}
    const menu=read(history.map(move),true)
    const assess=(c:number,kind:Choice['action'])=>assessment(
      {id,code:c,action:kind,point:current,trick:1,analysis:'pending'},menu,equityRelease,exit,read)
    const {analysis,evidence,recovered,proof}=assess(code,action)
    const pp=decisionCost(analysis)
    const best=recovered ? Math.max(...recovered.actions.map(a=>a.win)) :
      evidence ? (1+Math.max(...evidence.row.actions.map(a=>a.q)))/2 : undefined
    if(pp===undefined || best===undefined) {
      const reason=analysis==='tinyReach' || analysis==='conflict'?analysis:
        exit?.by==='opponent' || menu?.opponentZero || menu?.reach===0?'opponent':
        exit || menu?.ownZero?'own':menu?.translation?'translated':'missing'
      excluded.push({number:id+1,reason,card,priorCard:reason==='own'?priorCard:undefined})
      continue
    }
    const blind=comparison(current,c=>c===code?pp:decisionCost(assess(c,
      c===31?'accept_raise':c===33?'accept_eleven':c===34?'fold_eleven':'play_face_up').analysis))
    if(blind!==undefined) {
      performanceData.penalty+=Math.log1p(pp)
      performanceData.baseline+=blind
      performanceData.compared++
    }
    if(pp>0) {
      const actions=recovered?.actions ?? evidence!.row.actions.map(a=>({c:a.c,win:(1+a.q)/2}))
      const text=reviewSpot(current,true,true)
      if(text) performanceData.moves.push({number:id+1,cost:pp,bestWin:best,code,proof,
        alternatives:actions.filter(a=>(best-a.win)*100<0.005).map(a=>a.c),
        conditional:typeof analysis==='object' && analysis.kind==='conditional',
        spot:{text,vira,score:[score[hero],score[1-hero]],dealer,openingOnly:false}})
    }
    const loss=pp/100
    if(typeof analysis==='object' && analysis.kind==='conditional')
      conditional.push({number:id+1,card,priorCard,loss})
    if(loss>largest) {
      spot=reviewSpot(current,true,true)!
      largest=loss
    }
    // Every priced choice gets the same baseline as its Practice loss.
    // No opponent cards, subsequent plays or observed result enter the grade.
    available+=best
    graded++
    cost+=loss
  }
  return {cost,available,graded,decisions:choices.length,spot,excluded,conditional,performanceData}
}

export async function evaluateDeal(deal:DealRecord):Promise<EquityHand> {
  const {dealer,hero,tc,vira,score,cards}=deal
  const seat=Number(hero===dealer)
  const ordered:Score=[score[1-dealer],score[dealer]]
  const reads=await Promise.all(cards.map((hand,i)=>loadPolicy({score:ordered,tc,cards:hand,seat:i})))
  const value=dealValue(cards,ordered,reads,pricesFor(ordered))
  return {before:baseline(score,hero,dealer),dealt:seat?1-value:value,after:deal.after,
    dealer,viewerIsDealer:hero===dealer,score:[score[hero],score[1-hero]],vira,...gradeChoices(deal,reads[seat])}
}

export function totals(report?:MatchAnalysis) {
  const hands=report?.hands.filter((h):h is EquityHand=>h!==null)
  if(!hands?.length || hands.length!==report?.hands.length) return
  const sum=(value:(h:EquityHand)=>number)=>hands.reduce((s,h)=>s+value(h),0)
  const luck=sum(h=>h.dealt-h.before)
  const gain=hands.at(-1)!.after-hands[0].before
  return {hands,luck,adjusted:gain-luck,cost:sum(h=>h.cost),conditional:sum(h=>h.conditional?.length??0),graded:sum(h=>h.graded),decisions:sum(h=>h.decisions)}
}
