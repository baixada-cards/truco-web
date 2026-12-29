import { holdings } from '../practice-drill.ts'
import type { Menu } from './reader.mjs'

const priors = new Map<number,Map<string,number>>()

export function holdingChance(cards:number[],tc:number):number {
  if(!priors.has(tc)) priors.set(tc,new Map(holdings(tc).map(h=>[h.hand.join(),h.copies/9139])))
  return priors.get(tc)!.get([...cards].sort((a,b)=>b-a).join()) ?? 0
}

// Teaching safeguards for fixed-policy comparisons. These cutoffs are
// sensitivity checks, not bounds on error or claims about equilibrium.
export const tinyOpponentReach = 1e-6
export const materialGapPP = 0.1
export const meaningfulFrequency = 0.0025

type RangeReliability = {
  kind:'offPath'|'translated'|'unknown'|'tinyReach'|'reliable'
  opponentReach?:number
}

// Ordinary and eleven-point exports include the viewer's deal prior in
// reach. Remove it to measure the probability of the observed opposing
// sequence given this holding, independently of our own play.
export function rangeReliability(menu:Menu|null,cards:number[],tc:number):RangeReliability {
  if(!menu) return {kind:'unknown'}
  if(menu.translation) return {kind:'translated'}
  if(menu.opponentZero || menu.reach===0) return {kind:'offPath',opponentReach:0}
  if(menu.opponentZero!==false || menu.reach===undefined) return {kind:'unknown'}
  const reach=menu.reach/holdingChance(cards,tc)
  // Ordinary pages round the joint mass to float32.
  if(!Number.isFinite(reach) || reach<=0 || reach>1+1e-7) return {kind:'unknown'}
  const opponentReach=Math.min(1,reach)
  return {kind:opponentReach<tinyOpponentReach?'tinyReach':'reliable',opponentReach}
}

export type GradingReliability = {
  kind:RangeReliability['kind']|'conflict'
  opponentReach?:number
  supportedGap?:number
  positiveGap?:number
}

function validTickets(value:number|bigint) {
  return (typeof value==='bigint' || Number.isSafeInteger(value)) && value>=0
}

// For validated menus, keep the grading and conflict checks on the same
// side of the boundary even when the displayed frequency rounds to 0.25%.
export function meaningfulWeight(weight:number|bigint,total:number|bigint) {
  return BigInt(weight)*BigInt(1/meaningfulFrequency)>=BigInt(total)
}

// Screen the entire menu before looking at the player's choice. Compare
// the best value with each action played at least 0.25% of the time. Keep
// the full positive-weight gap for diagnostics. A zero-own-reach menu
// only has completion weights, so there is no supported mix to check.
export function gradingReliability(menu:Menu|null,cards:number[],tc:number):GradingReliability {
  const range=rangeReliability(menu,cards,tc)
  if(!menu || (range.kind!=='reliable' && range.kind!=='tinyReach')) return range
  // A known tiny range remains tiny even when its menu lacks prices.
  const incomplete=range.kind==='tinyReach'?range:{...range,kind:'unknown' as const}
  const {actions,own,ownZero,total}=menu
  if(ownZero===null || own===undefined || !Number.isFinite(own) || own<0 || ownZero!==(own===0) ||
    actions.length<2 || new Set(actions.map(a=>a.move)).size!==actions.length ||
    actions.some(a=>a.win===null || !Number.isFinite(a.win) || a.win<0 || a.win>1))
    return incomplete
  if(ownZero) return range
  if(!validTickets(total) || total<=0 || actions.some(a=>!validTickets(a.weight)) ||
    actions.reduce((sum,a)=>sum+BigInt(a.weight),BigInt(0))!==BigInt(total))
    return incomplete
  const positive=actions.filter(a=>a.weight>0)
  // Compare integer tickets exactly, including eleven-point denominators.
  const supported=positive.filter(a=>meaningfulWeight(a.weight,total))
  if(!supported.length) return incomplete
  const best=Math.max(...actions.map(a=>a.win!))
  const positiveGap=100*(best-Math.min(...positive.map(a=>a.win!)))
  const supportedGap=100*(best-Math.min(...supported.map(a=>a.win!)))
  const kind=range.kind==='reliable' && supportedGap>=materialGapPP?'conflict':range.kind
  return {...range,kind,supportedGap,positiveGap}
}
