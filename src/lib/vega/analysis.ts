import { gradingReliability, holdingChance, meaningfulFrequency, meaningfulWeight } from './reliability.ts'
import { determined, recover } from './recovery.ts'
import { walkLine, type ChartRow } from '../study-data.ts'
import { move, moveCode, type Observation } from './table.ts'
import type { Menu } from './reader.mjs'
import type { Policy } from './assets.ts'
import type { Decision } from '../practice-review.ts'

export type Departure = { at:number; code:number; by:'player'|'opponent'; counter?:boolean }
export function chartRow(cards:number[],tc:number,history:number[],menu:Menu|null):ChartRow|undefined {
  if(!menu || menu.translation || menu.reach===undefined || menu.own===undefined || menu.actions.some(a=>a.win===null)) return
  const hand=[...cards].sort((a,b)=>b-a) as ChartRow['hand']
  const chance=holdingChance(hand,tc)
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

export function assessment(item:Decision, menu:Menu|null, version:string, exit?:Departure, policy?:Policy):Decision {
  // The same observation may be reviewed with a different action.
  // Its previous comparison must not supply evidence for the new choice.
  if(item.evidence || item.recovered || item.translation)
    item={...item,evidence:undefined,recovered:undefined,proof:undefined,translation:undefined,referenceFrequency:undefined}
  const {code,point}=item
  const translated=menu?.translation
  const offPath=!!exit || (!translated && (menu?.ownZero===true || menu?.opponentZero===true || menu?.reach===0))
  const fallback=offPath?'offPath':translated?'translated':'missing'
  if(code===undefined || (code===35 && item.action!=='concede_hand') || !point) return {...item,analysis:fallback}
  // Keep the reference frequency as a separate observation. A translated
  // weight never enters a comparison of the player's available prices.
  if(translated) {
    const action=menu.actions.find(a=>a.move===move(code))
    item={...item,translation:translated,referenceFrequency:action?Number(action.weight)/Number(menu.total):undefined}
  }
  const price=(actions:{c:number;win:number}[],conditional:boolean):Decision=>{
    const win=100*actions.find(a=>a.c===code)!.win
    const loss=100*Math.max(...actions.map(a=>a.win))-win
    return {...item,recovered:{actions,release:version},
      analysis:{kind:conditional?'conditional':'recovered',win,loss:loss<0.005?0:loss}}
  }
  const proof=():Decision=>{
    const actions=determined(point,code)
    return actions?{...price(actions,false),proof:{offPath}}:{...item,analysis:fallback}
  }
  if(translated || !menu || exit?.by==='opponent' || exit?.counter || menu.opponentZero || menu.reach===0)
    return proof()
  const current=gradingReliability(menu,point.hand,point.band.tc)
  if(current.kind==='tinyReach' || current.kind==='conflict') return {...item,analysis:current.kind}
  const recovered=recover(point,code,menu,policy)
  const conditional=recovered?.conditional ?? (menu.ownZero===true && menu.own===0 && point.history.length>0)
  if(!conditional && (exit || menu.ownZero)) return proof()

  // Assess the observation before the chosen move. A recovered reply after
  // a call must include the probability of observing that call as well.
  const source=recovered?.source ?? menu
  const check=source===menu?current:gradingReliability(recovered?.acceptance===undefined ? source :
    {...source,reach:source.reach!*recovered.acceptance},point.hand,point.band.tc)
  if(check.kind==='tinyReach' || check.kind==='conflict') return {...item,analysis:check.kind}
  if(check.kind!=='reliable') return proof()
  if(recovered) return price(recovered.actions,conditional)
  const row=chartRow(point.hand,point.band.tc,point.history,menu)
  if(!row || new Set(row.actions.map(a=>a.c)).size!==row.actions.length)
    return {...item,analysis:'missing'}
  const evidence={release:version,row,threshold:0,residue:meaningfulFrequency}
  const a=row.actions.find(a=>a.c===code)
  if(!a) return proof()
  const loss=(Math.max(...row.actions.map(a=>a.q))-a.q)*50
  if(conditional) {
    // Strip the sampler's completion. Its weights are not trained
    // frequencies and must never exempt a costly action from grading.
    for(const action of row.actions) action.p=0
    return {...item,evidence,analysis:{kind:'conditional',win:50*(1+a.q),loss:loss<0.005?0:loss}}
  }
  const estimate={frequency:a.p,win:50*(1+a.q)}
  // A trace of numerical weight cannot excuse a measured loss. Only
  // substantial support in a consistent mix confers full credit.
  const supported=menu.actions.map(x=>meaningfulWeight(x.weight,menu.total))
  if(supported[row.actions.indexOf(a)]) return {...item,evidence,analysis:{...estimate,
    kind:supported.filter(Boolean).length>1?'mix':'best'}}
  if(loss<0.005) return {...item,evidence,analysis:'even'}
  return {...item,evidence,analysis:{...estimate,kind:'loss',loss}}
}
