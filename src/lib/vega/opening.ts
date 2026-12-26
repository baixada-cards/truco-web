import { holdings, parseRange, turnups, type Drill } from '../practice-drill.ts'
import { draftMatchesHand, resolveTrick, walkLine } from '../study-data.ts'
import { classOf } from '../study-link.ts'
import { parseStudyString, resolveHistory } from '../study-string.ts'
import type { SessionCard } from '../session-api.ts'

export function draw(n:number) {
  if (!Number.isSafeInteger(n) || n<1 || n>2**32) throw Error('Invalid draw')
  const word=new Uint32Array(1)
  do { crypto.getRandomValues(word) } while (word[0]>=2**32-2**32%n)
  return word[0]%n
}

function counts(hand:number[]) {
  const result=Array<number>(13).fill(0)
  for(const rank of hand) result[rank]++
  return result
}
function choose(n:number,k:number) {
  return k>n?0:k===0?1:k===1?n:k===2?n*(n-1)/2:n*(n-1)*(n-2)/6
}
const ranks=['4','5','6','7','Q','J','K','A','2','3']
const suits=['DIAMONDS','SPADES','HEARTS','CLUBS']
// Use the Lab's public trick resolver to reject finished setups before
// replacing a save. The WASM engine still validates the actual dealt hand.
export function finished(plays:number[]) {
  if(plays.length<4) return false
  if(plays.length>=6) return true
  const first=resolveTrick(plays[0],plays[1])
  const second=resolveTrick(plays[2],plays[3])
  return first==='tie' ? second!=='tie' : second!=='reply'
}
export function opening(drill:Drill, score:[number,number], human:0|1=0) {
  const {vira,range,dealer,history=''}=drill
  const tc=turnups.find(v=>v.rank===vira)?.tc
  const patterns=parseRange(range,vira)
  if(tc===undefined || !patterns || history.length>128) throw Error('Invalid range or turn-up')
  const ctx={dealer,score}
  const line=resolveHistory(parseStudyString(': '+history).history!,ctx,tc,vira)
  const {steps,folded,plays}=walkLine(line,ctx)
  let lastRaise=-1
  for(const [i,{code,seat}] of steps.entries()) {
    const before=walkLine(line.slice(0,i),ctx)
    if(code<27 && before.stage.kind!=='play') throw Error('Answer the offer first')
    if(code>=27 && code<=30) {
      if(lastRaise===seat) throw Error('Cannot raise twice')
      lastRaise=seat
    }
  }
  const required=[[],[]] as number[][]
  for(const {seat,code} of steps) if(code<26) required[seat].push(code%13)
  if(steps.some(s=>s.code===26 && s.seat===human || s.code>=13 && s.code<=26 && s.trick===1)) throw Error('Invalid concealed card')
  if(folded || finished(plays) || required.some(cards=>cards.length>3)) throw Error('Finished hand')
  const mine=counts(required[human])
  const opponent=counts(required[1-human])
  const deck=ranks.flatMap(rank=>suits.map(suit=>({rank,suit})))
  const available=counts(deck.map(c=>classOf(c,vira)))
  available[tc]--
  // Weight physical pairs conditioned on every specified card, never on
  // policy support. A deliberately off-path line must remain playable.
  const choices=holdings(tc).map(({hand,copies})=>{
    const have=counts(hand)
    if(!patterns.some(p=>draftMatchesHand(p,hand)) || have.some((n,i)=>n<mine[i])) return {hand,mass:0}
    let ways=[1,0,0,0]
    for(let i=0;i<13;i++) {
      const n=available[i]-have[i]
      const next=[0,0,0,0]
      for(let a=0;a<=3;a++) for(let k=opponent[i];k+a<=3;k++) next[a+k]+=ways[a]*choose(n,k)
      ways=next
    }
    return {hand,mass:copies*ways[3]}
  }).filter(h=>h.mass)
  const total=choices.reduce((n,h)=>n+h.mass,0)
  if(!total) throw Error('No deal matches the history')
  const deal = () => {
    const turnup={rank:vira,suit:suits[draw(4)]}
    const pool=deck.filter(c=>c.rank!==vira || c.suit!==turnup.suit)
    const take=(cls?:number)=>{
      const valid=pool.filter(c=>cls===undefined || classOf(c,vira)===cls)
      return pool.splice(pool.indexOf(valid[draw(valid.length)]),1)[0]
    }
    let ticket=draw(total)
    const own=choices.find(h=>(ticket-=h.mass)<0)!.hand.map(c=>take(c))
    // Rejection from the remaining 36 cards is expensive for narrow lines.
    // Enumerate compatible strength multisets and draw by multiplicity.
    const left=counts(pool.map(c=>classOf(c,vira)))
    const weights=holdings(tc).map(({hand})=>counts(hand).reduce((n,k,i)=>
      k<opponent[i]?0:n*choose(left[i],k),1))
    ticket=draw(weights.reduce((a,b)=>a+b,0))
    const other=holdings(tc)[weights.findIndex(n=>(ticket-=n)<0)].hand.map(c=>take(c))
    const hands:Record<number,SessionCard[]>={}
    for(const seat of [0,1]) hands[seat]=(seat===human?own:other)
      .sort((a,b)=>classOf(a,vira)-classOf(b,vira)).map((card,i)=>({...card,id:'p'+seat+'c'+i}))
    return [turnup,hands] as const
  }
  return {line,steps,deal,total}
}
