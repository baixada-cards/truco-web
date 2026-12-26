'use client'

import { useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { finishAnalysis } from '../../lib/offline-store'
import { handRanks } from '../../lib/hand-history'
import { totals, type MatchAnalysis } from '../../lib/vega/match'
import { localVega } from '../../lib/vega/assets'
import styles from './MatchReview.module.css'

type Report = NonNullable<ReturnType<typeof totals>>

function pp(n:number,locale:string) {
  const v= Math.abs(n)<.00005 ? 0 : n*100
  return v.toLocaleString(locale,{signDisplay:'exceptZero',minimumFractionDigits:1,maximumFractionDigits:Math.abs(v)<.1?2:1}).replace('-', '−')+' pp'
}
function pct(n:number,locale:string) {
  return n.toLocaleString(locale,{style:'percent',maximumFractionDigits:1})
}

export function AdjustedRate({sample}:{sample:{count:number;raw:number;rate:number}}) {
  const t=useTranslations('Live.analysis')
  const locale=useLocale()
  return <div className={styles.rate}>
    <span>{t('rates',{n:sample.count})}</span>
    <strong>{t('raw')} {pct(sample.raw,locale)}</strong>
    <strong>{t('rate')} {pct(sample.rate,locale)}</strong>
    <small>{t('rateHint')}</small>
  </div>
}

function Summary({report}:{report:Report}) {
  const t=useTranslations('Live.analysis')
  const locale=useLocale()
  const {hands,adjusted,luck,cost,graded,decisions}=report
  const verdict=luck>.05?'favored':luck<-.05?(hands.at(-1)!.after===1?'despite':'against'):'even'
  return <>
    <div className={styles.verdict}>{t(verdict)}</div>
    <dl className={styles.metrics}>
      <div><dt>{t('luck')}</dt><dd>{pp(luck,locale)}</dd></div>
      <div><dt>{t('adjusted')}</dt><dd>{pp(adjusted,locale)}</dd></div>
      <div><dt>{t('cost')}</dt><dd>{graded?pp(-cost,locale):'—'}</dd></div>
    </dl>
    {(graded<decisions || report.conditional>0) && <small>{t('partial',{n:graded,total:decisions})}
      {report.conditional>0 && t('including',{n:report.conditional})}</small>}
  </>
}

function Review({report,close}:{report:Report;close:()=>void}) {
  const t=useTranslations('Live.analysis')
  const log=useTranslations('Live.handLog')
  const common=useTranslations('Common')
  const locale=useLocale()
  const ref=useRef<HTMLDialogElement>(null)
  const [online,setOnline]=useState(()=>navigator.onLine)
  const {hands}=report
  const [index,select]=useState(()=>hands.reduce((best,h,i)=>h.cost>hands[best].cost?i:best,0))
  const hand=hands[index]
  useEffect(()=>{
    const sheet=ref.current!
    sheet.showModal()
    const sync=()=>setOnline(navigator.onLine)
    window.addEventListener('online',sync)
    window.addEventListener('offline',sync)
    return ()=>{
      sheet.close()
      window.removeEventListener('online',sync)
      window.removeEventListener('offline',sync)
    }
  },[])
  const link=process.env.NEXT_PUBLIC_STUDY_LAB_LINKS==='true' ||
    (process.env.NEXT_PUBLIC_STUDY_LAB_LINKS===undefined && process.env.NODE_ENV!=='production')
  const query=new URLSearchParams({s:hand.spot,seat:String(hand.dealer)})
  const step=100/hands.length
  return <dialog ref={ref} className={styles.sheet+' ts-atlas-paper'} aria-label={t('review')}
    onClick={e=>{e.stopPropagation();if(e.target===e.currentTarget)close()}}
    onKeyDown={e=>e.stopPropagation()} onCancel={e=>{e.preventDefault();e.stopPropagation();close()}}>
    <header><h2>{t('review')}</h2><button type="button" aria-label={common('close')} onClick={close}>×</button></header>
    <Summary report={report}/>
    <section className={styles.chart} aria-label={t('heading')}>
      <strong>{t('heading')}</strong>
      <div className={styles.plot}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <rect x={index*step} width={step} height="100" fill="#88552413"/>
          <path d="M0 50H100" stroke="#76543175" strokeDasharray="3 3" vectorEffect="non-scaling-stroke"/>
          {hands.map((h,i)=><g key={i}>
            <path d={`M${i*step} ${100-h.before*100} L${(i+.5)*step} ${100-h.dealt*100}`}
              stroke="#986120" strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>
            <path d={`M${(i+.5)*step} ${100-h.dealt*100} L${(i+1)*step} ${100-h.after*100}`}
              stroke="#23574b" strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>
          </g>)}
        </svg>
        {hands.length>1 && <div className={styles.targets}>
          {hands.map((h,i)=><button type="button" key={i} aria-label={log('number',{n:i+1})}
            aria-pressed={i===index} onClick={()=>select(i)}/>)}
        </div>}
        <span>100%</span><span>50%</span><span>0%</span>
      </div>
      <div className={styles.legend}><span>{t('luck')}</span><span>{t('adjusted')}</span></div>
    </section>
    {hands.length>1 && <div className={styles.pick}>
      <button type="button" aria-label={t('previous')} disabled={!index} onClick={()=>select(index-1)}>←</button>
      <span>{log('number',{n:index+1})} / {hands.length}</span>
      <button type="button" aria-label={t('next')} disabled={index===hands.length-1} onClick={()=>select(index+1)}>→</button>
    </div>}
    <div aria-live="polite" className={styles.detail}>
      <div className={styles.holding}>
        <span>{hand.score.join(' × ')} &nbsp; {log('vira')} {hand.vira}</span>
        <strong>{handRanks(hand.spot).join(' ')}</strong>
      </div>
      <div className={styles.sequence}>
        {(['before','dealt','after'] as const).map(k=><span key={k}>{t(k)} <b>{pct(hand[k],locale)}</b></span>)}
      </div>
      <div>{t('luck')} <b>{pp(hand.dealt-hand.before,locale)}</b></div>
      <div>{t('cost')} <b>{hand.graded?pp(-hand.cost,locale):'—'}</b></div>
      <div>{t('other')} <b>{pp(hand.after-hand.dealt+hand.cost,locale)}</b></div>
      <small>{t('partial',{n:hand.graded,total:hand.decisions})}</small>
      {hand.conditional?.map(item=><p key={item.number} className={styles.reason}>
        <b>{t('move',{n:item.number})}{item.card && ' ('+item.card+')'}</b>{' '}
        {t('conditional',{cost:pp(-item.loss,locale)})}{' '}
        {item.priorCard ? t('afterCard',{card:item.priorCard}) : t('own')}{' '}
        {t(item.loss?'conditionalLoss':'comparison')}
      </p>)}
      {hand.excluded?.map(item=><p key={item.number} className={styles.reason}>
        <b>{t('move',{n:item.number})}{item.card && ' ('+item.card+')'}</b> {item.priorCard ? t('afterCard',{card:item.priorCard}) : t(item.reason)}
        {item.tied && ' '+t('comparison')}
      </p>)}
      {link && (online?<a href={'/'+locale+'/lab/study?'+query} target="_blank" rel="noreferrer">{t('lab')} ↗</a>:<p>{log('offline')}</p>)}
    </div>
    <details><summary>{t('detail')}</summary><p>{t('explain')}</p><p>{t('caveat')}</p>{report.conditional>0 && <p>{t('conditionalKey')}</p>}</details>
  </dialog>
}

export function MatchReview({id,archive}:{id:string;archive?:MatchAnalysis}) {
  const t=useTranslations('Live.analysis')
  const [opened,open]=useState(false)
  const [attempt,retry]=useState(0)
  const [state,set]=useState<MatchAnalysis|'loading'|'failed'|undefined>(!archive && localVega?'loading':undefined)
  useEffect(()=>{
    if(!localVega || (archive && !attempt)) return
    let active=true
    finishAnalysis(id).then(result=>{if(active)set(result)}).catch(()=>{if(active)set('failed')})
    return ()=>{active=false}
  },[archive,id,attempt])
  const current=attempt?state:archive??state
  if(!current) return null
  if(current==='loading') return <small className={styles.wait}>{t('waiting')}</small>
  const report=current==='failed'?undefined:totals(current)
  if(!report) return <button type="button" className={styles.open} onClick={()=>{set('loading');retry(attempt+1)}}>{t('retry')}</button>
  return <div className={styles.summary}>
    {!archive && <Summary report={report}/>}
    <button type="button" className={styles.open} onClick={()=>open(true)}>{t('review')} →</button>
    {opened && <Review report={report} close={()=>open(false)}/>}
  </div>
}
