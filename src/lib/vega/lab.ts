import { finished } from './opening.ts'
import { holdings } from '../practice-drill.ts'
import { draftFitsLine, observedLine, walkLine, type ChartNode, type ChartDoc } from '../study-data.ts'
import { chartRow, departure } from './analysis.ts'
import { openingPages, loadPolicy, mainPages, warmVega } from './assets.ts'
import { comparison, handCode } from './reader.mjs'
import { move, moveCode } from './table.ts'

export async function labManifest() {
  const {ordinary,eleven}=await warmVega()
  const keys=[...Object.keys(ordinary),...Object.keys(eleven.entries)]
  const spots=keys.map(file=>{
    const [mao,pe,tc]=file.split('-').map(Number)
    return {score:[mao,pe] as [number,number],dealer:1,tc,file}
  })
  return {spots}
}

type Spot={score:[number,number];dealer:number;tc:number}
export async function labChart(spot:Spot,line:number[],signal:AbortSignal):Promise<ChartDoc> {
  const {score,tc}=spot
  const hands=holdings(tc).map(h=>h.hand)
  const nodes:ChartNode[]=[]
  const translations:NonNullable<ChartDoc['translations']>={}
  const unpriced:NonNullable<ChartDoc['unpriced']>={}
  for(let i=0;i<=line.length;i++) {
    signal.throwIfAborted()
    const {steps,toAct:seat,plays}=walkLine(line.slice(0,i),spot)
    if(seat===null || finished(plays)) break
    if(steps.some(s=>s.seat===seat && s.code===26)) continue
    const history=observedLine(steps,seat)
    const events=history.map(move)
    const node:ChartNode={history,player:seat,is_dealer:seat===spot.dealer,rows:[]}
    const late=plays.length===5 && history.at(-1)!==26
    const first=i<2 && !score.includes(11)
    const pages=first?(await openingPages(score,tc))[seat]:
      score.includes(11)||late?null:await mainPages(score,tc,seat,hands)
    const valid=hands.filter(cards=>draftFitsLine(cards,seat,history,spot,tc))
    for(let j=0;j<valid.length;j+=6) {
      signal.throwIfAborted()
      const rows=await Promise.all(valid.slice(j,j+6).map(async cards=>{
        const lookup=pages?null:await loadPolicy({score,seat,tc,cards})
        const read=lookup ?? ((h:string[])=>comparison(pages!.get(handCode(cards))!,h))
        const menu=read(events,true)
        const row=chartRow(cards,tc,history,menu)
        if(!row) {
          if(menu?.translation) {
            const translated=translations[history.join('.')]??={}
            const exit=departure({score,seat,tc,cards,line:history},read)
            translated[cards.join()]={kind:menu.translation,reach:exit?'zero':'unknown'}
          }
          const at=unpriced[history.join('.')]??={}
          at[cards.join()] = !menu ? 'missing' : menu.opponentZero || menu.ownZero ? 'offPath'
            : menu.actions.map(a=>({code:moveCode(a.move,history),p:Number(a.weight)/Number(menu.total)}))
        }
        return row
      }))
      for(const row of rows) if(row) node.rows.push(row)
    }
    if(node.rows.length) nodes.push(node)
  }
  return {...spot,nodes,translations,unpriced,format:'vega/v2',max_depth:16}
}
