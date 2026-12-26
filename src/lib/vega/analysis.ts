import { holdings } from '../practice-drill.ts'
import { walkLine, type ChartRow } from '../study-data.ts'
import { move, moveCode, type Observation } from './table.ts'
import type { Menu } from './reader.mjs'
import type { Policy } from './assets.ts'
import type { Decision } from '../practice-review.ts'

export type Departure = { at:number; code:number; by:'player'|'opponent'; counter?:boolean }
const priors = new Map<number,Map<string,number>>()
export function chartRow(cards:number[],tc:number,history:number[],menu:Menu|null):ChartRow|undefined {
  if(!menu || menu.translation || menu.reach===undefined || menu.own===undefined || menu.actions.some(a=>a.win===null)) return
  const hand=[...cards].sort((a,b)=>b-a) as ChartRow['hand']
  if(!priors.has(tc)) priors.set(tc,new Map(holdings(tc).map(h=>[h.hand.join(),h.copies/9139])))
  const chance=priors.get(tc)!.get(hand.join())!
  return {hand,w:menu.reach,own_reach:menu.own*chance,
    actions:menu.actions.map(a=>({c:moveCode(a.move,history),p:Number(a.weight)/Number(menu.total),q:2*a.win!-1}))}
}

// Replay only the viewer's own information sets. A newly impossible range
// locates the observation, not the opponent's private reason for deviating.
export function departure(o:Observation,policy:Policy):Departure|undefined {
  const {score,line,seat}=o
  const ctx={score:score as [number,number],dealer:1}
  const {steps,toAct}=walkLine(line,ctx)
  for(let i=0;i<=line.length;i++) {
    if((steps[i]?.seat??toAct)!==seat) {
      // The reviewed tree always defers counters, omits offers beyond
      // a clinching stake, and only hides a second lead after a win.
      // These departures are public even on a transported continuation.
      const c=line[i]
      const raises=c>=27 && c<=30
      const counter=line[i-1]>=27 && line[i-1]<=30
      const plays=line.slice(0,i).filter(x=>x<=26)
      if((raises && (counter || score[1-seat]+[1,3,6,9][c-27]>=12)) ||
         (c===26 && (plays.length!==2 || plays[0]===plays[1] || score.includes(11)))) {
        return {at:i,code:c,by:'opponent',...(raises && counter?{counter:true}:{})}
      }
      continue
    }
    const menu=policy(line.slice(0,i).map(move))
    // An immediate counter is absent from the original policy even
    // when a translated comparison exists for a subsequent decision.
    const counter=line[i]>=28 && line[i]<=30 && line[i-1]===line[i]-1
    if(!menu?.translation && menu?.opponentZero && i>0) {
      let j=i-1
      while(j>0 && steps[j].seat===seat) j--
      return {at:j,code:line[j],by:'opponent'}
    }
    if(counter) return {at:i,code:line[i],by:'player',counter:true}
    if(!menu || menu.translation) continue
    if(i<line.length && menu.ownZero!==true &&
      !menu.actions.some(a=>a.move===move(line[i]) && Number(a.weight)>0))
      return {at:i,code:line[i],by:'player'}
  }
}

export function assessment(item:Decision, menu:Menu|null, version:string, exit?:Departure):Decision {
  const {code,point}=item
  // A reconstruction says what the reference plays, never how well.
  // A prior departure remains observable even if there is no menu.
  if(menu?.translation && code!==undefined) {
    const action=menu.actions.find(a=>a.move===move(code))
    return {...item,translation:menu.translation,analysis:exit?'offPath':'translated',
      referenceFrequency:action?Number(action.weight)/Number(menu.total):undefined}
  }
  if(exit?.by==='opponent' || exit?.counter || menu?.opponentZero || menu?.reach===0)
    return {...item,analysis:'offPath'}
  if(code===undefined || !point || !menu) return {...item,analysis:exit?'offPath':'missing'}
  const conditional=menu.ownZero===true && menu.own===0 && point.history.length>0
  if(!conditional && (exit || menu.ownZero)) return {...item,analysis:'offPath'}
  const row=chartRow(point.hand,point.band.tc,point.history,menu)
  if(!row) {
    if(conditional) return {...item,analysis:'missing'}
    const only=menu.actions.filter(a=>Number(a.weight)>0)
    const follows=only.some(a=>a.move===move(code))
    return {...item,analysis:!follows?'outside':only.length===1?'policy':'strategyMix'}
  }
  // Only values for the actual observation can justify a grade. Conditional
  // values already integrate over compatible opponent hands. They do not
  // need our sequence weight, which is zero after our own deviation.
  if(menu.opponentZero!==false || !Number.isFinite(row.w) || row.w<=0 ||
    (!conditional && (menu.ownZero!==false || menu.own===undefined || !Number.isFinite(menu.own) || menu.own<=0)) ||
    row.actions.length<2 || new Set(row.actions.map(a=>a.c)).size!==row.actions.length ||
    row.actions.some(a=>!Number.isFinite(a.q) || Math.abs(a.q)>1))
    return {...item,analysis:'missing'}
  const evidence={release:version,row,threshold:0,residue:0}
  const a=row.actions.find(a=>a.c===code)
  if(!a) return {...item,analysis:'missing'}
  const loss=(Math.max(...row.actions.map(a=>a.q))-a.q)*50
  if(conditional) {
    // Strip the sampler's completion. Its weights are not trained
    // frequencies and must never exempt a costly action from grading.
    for(const action of row.actions) action.p=0
    return {...item,evidence,analysis:{kind:'conditional',win:50*(1+a.q),loss:loss<0.005?0:loss}}
  }
  const estimate={frequency:a.p,win:50*(1+a.q)}
  // Supported actions in a mix incur no penalty, even if fixed-play EVs differ.
  if(a.p>0 && a.p<0.0025) return {...item,evidence,analysis:'rare'}
  if(a.p>0) return {...item,evidence,analysis:{...estimate,kind:row.actions.filter(x=>x.p>0).length>1?'mix':'best'}}
  if(loss<0.005) return {...item,evidence,analysis:'even'}
  return {...item,evidence,analysis:{...estimate,kind:'loss',loss}}
}
