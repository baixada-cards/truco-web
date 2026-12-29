import type { EquityHand } from './match.ts'

// The numerator and denominator use exactly the same graded choices. Summing
// before dividing weights each choice by the match equity available there.
// A zero-cost action (including a supported mix) earns full credit.
export function playQuality(hands:EquityHand[]) {
  let available=0,loss=0
  for(const h of hands) {
    // A subset can have zero measured cost even when decisive moves are missing.
    if(h.graded!==h.decisions) return
    if(!h.graded) continue
    if(h.available===undefined || !Number.isFinite(h.available) || h.available<0 ||
      !Number.isFinite(h.cost) || h.cost<0 || h.cost>h.available+1e-9) return
    available+=h.available
    loss+=h.cost
  }
  if(!available) return
  return Math.max(0,1-loss/available)
}

export type LuckRank = {side:'top'|'bottom'; perThousand:number; percent:number} | {side:'typical'}

// Per score, frequencies of the opener's equity in half-percentage-point
// bins, over ten turn-up ranks and every disjoint physical holding pair.
export const bins=200
export const deals=10*65252460

export function luckRank(hands:EquityHand[],counts:number[][]):LuckRank|undefined {
  if(!hands.length) return
  let observed=0
  let distribution=new Float64Array([1])
  for(const {score:[us,them],viewerIsDealer,dealt} of hands) {
    if(viewerIsDealer===undefined || !Number.isFinite(dealt) || dealt<0 || dealt>1) return
    const row=counts[viewerIsDealer?them*12+us:us*12+them]
    if(row?.length!==bins+1) return
    const opener=Math.round(bins*(viewerIsDealer?1-dealt:dealt))
    observed+=viewerIsDealer?bins-opener:opener
    // The same pre-deal baselines cancel on both sides. Convolve independent
    // redeals at the observed scores and seats, never matching the winners.
    const next=new Float64Array(distribution.length+bins)
    for(let j=0;j<=bins;j++) {
      if(!row[j]) continue
      const offset=viewerIsDealer?bins-j:j
      const probability=row[j]/deals
      for(let i=0;i<distribution.length;i++) next[i+offset]+=distribution[i]*probability
    }
    distribution=next
  }
  // Include ties in BOTH tails. A large atom can span the median, in which
  // case neither a top-half nor a bottom-half label would be honest.
  let high=0,low=0
  for(let i=0;i<distribution.length;i++) {
    if(i<=observed) low+=distribution[i]
    if(i>=observed) high+=distribution[i]
  }
  const tail=Math.min(high,low)
  if(tail>.5 || high===low) return {side:'typical'}
  return {side:high<low?'top':'bottom',
    perThousand:tail<.001?0:Math.round(tail*1000),
    percent:Math.max(1,Math.ceil(tail*100-1e-9))}
}
