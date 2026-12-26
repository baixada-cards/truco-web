import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { allHands, formatRange, parseRange, turnups, type Drill } from '../../lib/practice-drill'
import { PracticeHistory } from './PracticeHistory'
import { manilhaRankFor } from '../../lib/study-link'
import { DrillHands } from './DrillHands'

import { checkedSetup,type Setup } from '../../lib/vega/setup'
type Props = {value:Setup; change:(next:Setup)=>void}

export function PracticeSetup({value,change}:Props) {
  const t=useTranslations('Live.drill')
  const you=useTranslations('Common')('you')
  const {score,repeat,drill}=value
  const {dealer,vira,range,history=''}=drill
  const [editor,setEditor]=useState<'cards'|'history'|null>(null)
  const setup=useMemo(()=>checkedSetup(value),[value])
  const update=(patch:Partial<Drill>)=>change({...value,drill:{...drill,...patch}})
  const points=score.split('x').map(Number) as [number,number]
  const patterns=parseRange(range,vira)!
  return <>
    <div className="roster-opening spot-score" role="group" aria-label={t('score')}>
      {points.map((n,i)=><label key={i}>
        <em>{i?t('other'):you}</em><b>{n}</b>
        <select value={n} aria-label={i?t('vegaScore'):t('yourScore')} onChange={e=>{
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
    <label className="roster-line"><span>{t('after')}</span>
      <select value={repeat?'fixed':'match'} onChange={e=>change({...value,repeat:e.target.value==='fixed'})}>
        <option value="fixed">{t('fixed')}</option><option value="match">{t('continue')}</option>
      </select>
    </label>
    {repeat && <>
      <label className="roster-line"><span>{t('vira')}</span>
        <select value={vira} onChange={e=>update({vira:e.target.value,range:formatRange(patterns,e.target.value)})}>
          {turnups.map(v=><option key={v.rank} value={v.rank}>{v.rank} → {t('manilha')} {manilhaRankFor(v.rank)}</option>)}
        </select>
      </label>
      <button type="button" className="roster-line drill-range" aria-haspopup="dialog" onClick={()=>setEditor('cards')}>
        <span>{t('hands')}</span><b>{range===allHands?t('all'):range}</b><i aria-hidden>›</i>
      </button>
      {editor==='cards' && <DrillHands vira={vira} range={range} cancel={()=>setEditor(null)}
        apply={range=>{update({range});setEditor(null)}}/>}
      <button type="button" className="roster-line drill-range" aria-haspopup="dialog" onClick={()=>setEditor('history')}>
        <span>{t('handHistory')}</span>
        <b>{!history?t('beginning'):setup?t('moves',{n:setup.line.length}):t('editMoves')}</b><i aria-hidden>›</i>
      </button>
      {editor==='history' && <PracticeHistory value={value} cancel={()=>setEditor(null)}
        apply={history=>{update({history});setEditor(null)}}/>}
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
    onCancel={e=>{e.preventDefault();if(e.target===e.currentTarget)close()}}>
    <button type="button" className="roster-back" onClick={close}>← {t('cancel')}</button>
    <h2 className="roster-heading">{t('edit')}</h2>
    <PracticeSetup value={value} change={change}/>
    <button type="button" className="paper-action" disabled={value.repeat && !checkedSetup(value)}
      onClick={()=>apply(value)}>{start}</button>
  </dialog>
}
