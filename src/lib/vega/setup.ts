import { allHands,parseRange,type Drill } from '../practice-drill.ts'
import { parseStudyString } from '../study-string.ts'
import { opening } from './opening.ts'
export type Setup = {score:string;drill:Drill;repeat:boolean}
const pair=(s:string)=>s.split('x').map(Number) as [number,number]

export function fromLab(text:string,role?:string|null):Setup|undefined {
  try {
    const {mao,pe,viraRankLabel:vira,drafts,history}=parseStudyString(text)
    if(!vira || mao==null || pe==null) return
    const who=role==='pe'?'pé':role==='mao'?'mão':drafts?.find(d=>d.pinned)?.role??drafts?.[0]?.role??'mão'
    const dealer=who==='pé'?0:1
    const range=drafts?.find(d=>d.role===who)?.slots.join(' ')??allHands
    if(!parseRange(range,vira)) return
    return {score:(dealer?[mao,pe]:[pe,mao]).join('x'),repeat:true,
      drill:{vira,dealer,range,history:history?.join(' ')??''}}
  } catch { return }
}
export function checkedSetup(value:Setup) {
  try {return opening(value.drill,pair(value.score))} catch {return null}
}
