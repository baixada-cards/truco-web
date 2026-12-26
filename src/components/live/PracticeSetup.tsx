import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { allHands, formatRange, parseRange, turnups, type Drill } from '../../lib/practice-drill'
import { classLabels, nextLegalRaiseTarget, walkLine } from '../../lib/study-data'
import { serializeStudyString } from '../../lib/study-string'
import { manilhaRankFor } from '../../lib/study-link'
import { DrillHands } from './DrillHands'

import { checkedSetup,type Setup } from '../../lib/vega/setup'
type Props = {value:Setup; change:(next:Setup)=>void}

export function PracticeSetup({value,change}:Props) {
  const t=useTranslations('Live.drill')
  const coach=useTranslations('Live.coach')
  const you=useTranslations('Common')('you')
  const locale=useLocale()
  const {score,repeat,drill}=value
  const {dealer,vira,range,history=''}=drill
  const [advanced,setAdvanced]=useState(!!history || range!==allHands)
  const [editing,setEditing]=useState(false)
  const [down,setDown]=useState(false)
  const setup=useMemo(()=>checkedSetup(value),[value])
  const tc=turnups.find(v=>v.rank===vira)!.tc
  const labels=classLabels(tc,vira)
  const update=(patch:Partial<Drill>)=>change({...value,drill:{...drill,...patch}})
  const points=score.split('x').map(Number) as [number,number]
  const ctx={dealer,score:points}
  const line=setup?.line??[]
  const walk=walkLine(line,ctx)
  const target=nextLegalRaiseTarget(line,ctx)
  const lastRaise=walk.steps.filter(x=>x.code>=27 && x.code<=30).at(-1)
  const canRaise=target && lastRaise?.seat!==walk.toAct
  const patterns=parseRange(range,vira)!
  function notation(next:number[]) {
    return serializeStudyString({mao:points[1-dealer],pe:points[dealer],tc,viraRankLabel:vira,ctx,line:next,
      drafts:[{role:dealer?'mão':'pé',slots:patterns[0],pinned:true}]})
  }
  function setLine(next:number[]) {
    update({history:notation(next).split(': ')[1]??''})
    setDown(false)
  }
  const add=(code:number)=>setLine([...line,code])
  return <>
    <div className="roster-opening spot-score">
      {points.map((n,i)=><label key={i}>
        {n}<em>{i?t('other'):you}</em>
        <select value={n} aria-label={i?t('other'):you} onChange={e=>{
          points[i]=Number(e.target.value)
          change({...value,score:points.join('x')})
        }}>{Array.from({length:12},(_,j)=><option key={j}>{j}</option>)}</select>
      </label>)}
    </div>
    <label className="roster-line"><span>{t('position')}</span>
      <select value={dealer} onChange={e=>update({dealer:e.target.value==='0'?0:1})}>
        <option value="1">{t('lead')}</option><option value="0">{t('deal')}</option>
      </select>
    </label>
    <label className="roster-line drill-repeat"><span>{t('repeat')}</span>
      <input type="checkbox" checked={repeat} onChange={e=>change({...value,repeat:e.target.checked})}/>
    </label>
    {repeat && <>
      <label className="roster-line"><span>{t('vira')}</span>
        <select value={vira} onChange={e=>update({vira:e.target.value,range:formatRange(patterns,e.target.value)})}>
          {turnups.map(v=><option key={v.rank} value={v.rank}>{v.rank} → {t('manilha')} {manilhaRankFor(v.rank)}</option>)}
        </select>
      </label>
      <button type="button" className="roster-line drill-range" aria-expanded={advanced}
        onClick={()=>setAdvanced(!advanced)}><span>{t('advanced')}</span>
        <b>{advanced?'':history || (range===allHands?t('all'):range)}</b><i aria-hidden>{advanced?'−':'+'}</i>
      </button>
      <div className="practice-fold" data-open={advanced} aria-hidden={!advanced}>
        <div>{advanced && <>
          <button type="button" className="roster-line drill-range" onClick={()=>setEditing(true)}>
            <span>{t('hands')}</span><b>{range===allHands?t('all'):range}</b><i aria-hidden>›</i>
          </button>
          {editing && <DrillHands vira={vira} range={range} cancel={()=>setEditing(false)}
            apply={range=>{update({range});setEditing(false)}}/>}
          <div className="spot-history">
            <label>{t('history')}<input value={history} maxLength={128} spellCheck={false}
              placeholder="4 r r6 a 6 / 2" onChange={e=>update({history:e.target.value})}/></label>
            {history && <button type="button" onClick={()=>setup?setLine(line.slice(0,-1)):update({history:''})}>
              {setup?t('undo'):t('reset')}</button>}
          </div>
          {setup && <div className="spot-moves">
            <strong>{walk.toAct===0?you:t('other')}</strong>
            {walk.stage.kind==='play' && labels.map((label,i)=>
              <button type="button" key={i} onClick={()=>add(i+(down && walk.stage.kind==='play' && walk.stage.trick>1?13:0))}>{label}</button>)}
            {walk.stage.kind==='play' && walk.stage.trick>1 &&
              <button type="button" aria-pressed={down} onClick={()=>setDown(!down)}>{t('down')}</button>}
            {walk.stage.kind==='eleven' && <button type="button" onClick={()=>add(33)}>{coach('accept_eleven')}</button>}
            {walk.stage.kind==='raise-answer' && <button type="button" onClick={()=>add(31)}>{coach('accept_raise')}</button>}
            {canRaise && <button type="button" onClick={()=>add(27+[3,6,9,12].indexOf(target))}>{coach('raise')} {target}</button>}
            {patterns.length===1 && <a href={'/'+locale+'/lab/study?s='+encodeURIComponent(notation(line))+'&seat='+dealer}>{t('lab')} →</a>}
          </div>}
          {history && setup && <small className="spot-limit">{t('scripted')}</small>}
        </>}</div>
      </div>
      {!setup && <p role="alert" className="spot-error">{t('invalidLine')}</p>}
    </>}
  </>
}

export function EditPractice({initial,close,apply}:{initial:Setup;close:()=>void;apply:(setup:Setup)=>void}) {
  const [value,change]=useState(initial)
  const ref=useRef<HTMLDialogElement>(null)
  const t=useTranslations('Live.drill')
  const start=useTranslations('Live.roster')('practice')
  useEffect(()=>{
    const sheet=ref.current!
    sheet.showModal()
    return ()=>sheet.close()
  },[])
  return <dialog ref={ref} className="roster spot-dialog ts-atlas-paper" aria-label={t('edit')}
    onCancel={e=>{e.preventDefault();close()}}>
    <button type="button" className="roster-back" onClick={close}>← {t('cancel')}</button>
    <PracticeSetup value={value} change={change}/>
    <button type="button" className="paper-action" disabled={value.repeat && !checkedSetup(value)}
      onClick={()=>apply(value)}>{start}</button>
  </dialog>
}
