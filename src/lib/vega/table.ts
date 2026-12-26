import { walkLine } from '../study-data.ts'
import { classOf } from '../study-link.ts'
import { turnups } from '../practice-drill.ts'
import type { LocalRecord } from '../offline-store.ts'
import type { SessionAction, SessionCard, SessionPayload } from '../session-api.ts'
import { loadPolicy, release, type Holding } from './assets.ts'
import { SessionRequestError } from '../session-error.ts'
import { sample } from './reader.mjs'

export function move(code:number) {
  if(code<13) return 'up:'+code
  if(code<26) return 'down:'+(code-13)
  return ['down','raise','raise','raise','raise','call','fold','accept','pass'][code-26]
}
export function moveCode(name:string,history:number[]) {
  if(name.startsWith('up:')) return Number(name.slice(3))
  if(name.startsWith('down:')) return Number(name.slice(5))+13
  if(name==='raise') return 27+history.filter(c=>c>=27 && c<=30).length
  const id=['call','fold','accept','pass'].indexOf(name)
  if(id<0) throw Error('Unknown policy action')
  return 31+id
}

function cards(session:SessionPayload,seat:0|1) {
  const state=session.state.current_hand!.state
  return (state as typeof state & {hands:Record<number,SessionCard[]>}).hands[seat]
}

function code(session:SessionPayload,action:SessionAction) {
  if('card_id' in action) {
    const card=cards(session,session.publicView.current_player!).find(c=>c.id===action.card_id)!
    return classOf(card,session.state.current_hand!.state.turnup.rank)+(action.type==='play_face_down'?13:0)
  }
  if(action.type==='raise') return 27+[3,6,9,12].indexOf(action.to)
  return { accept_raise:31,fold:32,accept_eleven:33,fold_eleven:34,concede_hand:35 }[action.type]
}
export type Observation=Holding & {line:number[]}
export type Deal={player:Observation; bot:Observation; version?:string; practice:boolean; scripted?:boolean}
export function startDeal(s:SessionPayload,practice:boolean):Deal {
  const st=s.state.current_hand!.state
  const score=[st.score[st.dealer===0?1:0],st.score[st.dealer]]
  const tc=turnups.find(v=>v.rank===st.turnup.rank)!.tc
  function view(seat:0|1) {
    return {score,tc,seat:Number(seat===st.dealer),line:[],
      cards:cards(s,seat).map(c=>classOf(c,st.turnup.rank))}
  }
  return {player:view(s.humanPlayer),bot:view(s.botPlayer),practice,version:release}
}
export function observe(deal:Deal,s:SessionPayload,action:SessionAction) {
  const c=code(s,action)
  const hidden=c>=13 && c<26
  const own=s.publicView.current_player===s.humanPlayer
  deal.player.line.push(hidden && !own?26:c)
  deal.bot.line.push(hidden && own?26:c)
}

type Run=(request:object,signal?:AbortSignal)=>Promise<LocalRecord>
export function checkVersion(deal:Deal) {
  if(!release || deal.version!==release)
    throw new SessionRequestError('This hand requires a different Vega release','VEGA_VERSION_CHANGED')
}

export async function playLocal(record:LocalRecord,deal:Deal,run:Run,signal?:AbortSignal,prefix:number[]=[],defer=false) {
  const {matchId,humanPlayer,botPlayer}=record.session
  checkVersion(deal)
  async function step(wanted:number,reserved:number[]=[]) {
    signal?.throwIfAborted()
    const session=record.session
    const action=session.legalActions.find(a=>{
      if(wanted!==26) return code(session,a)===wanted
      if(a.type!=='play_face_down') return false
      const rank=code(session,a)%13
      const copies=session.legalActions.filter(m=>m.type==='play_face_down' && code(session,m)%13===rank).length
      return copies>reserved.filter(r=>r===rank).length
    })
    if(!action) throw Error('Illegal move in Vega hand')
    observe(deal,session,action)
    const op=session.publicView.current_player===humanPlayer?'action':'solver'
    record=await run({op,matchId,previous:record,seed:0,action},signal)
  }
  if(prefix.length) deal.scripted=true
  for(const [i,c] of prefix.entries()) {
    const future=c===26?walkLine(prefix,{dealer:1,score:deal.player.score as [number,number]}).steps.slice(i+1)
      .filter(s=>s.seat===deal.bot.seat && s.code<26).map(s=>s.code%13):[]
    await step(c,future)
    if(!record.session.publicView.hand_in_progress) throw Error('History ends the hand')
  }
  if(record.session.publicView.hand_in_progress) {
    const [policy]=await Promise.all([loadPolicy(deal.bot),deal.practice?loadPolicy(deal.player):null])
    while(record.session.publicView.current_player===botPlayer) {
      if(defer && record.session.publicView.hand?.pending_decision) break
      const menu=policy(deal.bot.line.map(move))
      if(menu) await step(moveCode(sample(menu),deal.bot.line))
      else {
        // A user can script Vega into a pruned private continuation.
        // This disclosed rule is never used for a failed asset request,
        // an ordinary match or a fresh unscripted practice hand.
        if(!deal.scripted || !deal.practice) throw Error('No Vega policy at this decision')
        await step(scriptedReply(record.session))
      }
    }
  }
  record.vega=deal
  record.session.observation=deal.player
  return record
}

// Only the bot's own legal menu is needed. The UI must not indicate
// when a particular private holding needed this rule.
export function scriptedReply(session:SessionPayload) {
  if(session.legalActions.some(a=>a.type==='accept_raise')) return 31
  const visible=session.legalActions.filter(a=>a.type==='play_face_up')
  if(!visible.length) throw Error('No legal continuation')
  return Math.max(...visible.map(a=>code(session,a)))
}
