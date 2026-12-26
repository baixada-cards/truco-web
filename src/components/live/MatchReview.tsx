'use client'

import { useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { finishAnalysis } from '../../lib/offline-store'
import { handRanks } from '../../lib/hand-history'
import { totals, type MatchAnalysis } from '../../lib/vega/match'
import type { OpponentSummary } from '../../lib/scorebook'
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

function Coverage({sample}:{sample: Pick<Report,'graded'|'decisions'|'conditional'>}) {
  const t=useTranslations('Live.analysis')
  return <small>{t('partial',{n:sample.graded,total:sample.decisions})}
    {sample.conditional>0 && t('including',{n:sample.conditional})}</small>
}

export function AdjustedRate({sample,total}:{sample:OpponentSummary['adjusted'];total:number}) {
  const t=useTranslations('Live.analysis')
  const locale=useLocale()
  if(!sample) return <p className={styles.absent}>{t('noAnalysis')}</p>
  return <section className={styles.rate} aria-label={t('luck')}>
    <header><h3>{t('luck')}</h3><small>{t('rates',{n:sample.count,total})}</small></header>
    <dl>
      <div><dt>{t('raw')}</dt><dd>{pct(sample.raw,locale)}</dd></div>
      <div><dt>{t('averageLuck')}</dt><dd>{pp(sample.luck,locale)}</dd></div>
      <div><dt>{t('rate')}</dt><dd>{pct(sample.rate,locale)}</dd></div>
    </dl>
    <details>
      <summary>{t('calculation')}</summary>
      <p>{t('rateHint')}</p>
      {sample.decisions>0 && <>
        <p><b>{t('perMove')} {sample.graded ? pp(-sample.cost/sample.graded,locale) : '—'}</b></p>
        <Coverage sample={sample}/>
        <p>{t('costHint')}</p>
        {sample.conditional>0 && <p>{t('conditionalKey')}</p>}
      </>}
    </details>
  </section>
}

function Summary({report}:{report:Report}) {
  const t=useTranslations('Live.analysis')
  const locale=useLocale()
  const {hands,adjusted,luck}=report
  const verdict=luck>.05?'favored':luck<-.05?(hands.at(-1)!.after===1?'despite':'against'):'even'
  return <>
    <div className={styles.verdict}>{t(verdict)}</div>
    <dl className={styles.metrics}>
      <div><dt>{t('luck')}</dt><dd>{pp(luck,locale)}</dd></div>
      <div><dt>{t('adjusted')}</dt><dd>{pp(adjusted,locale)}</dd></div>
    </dl>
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
  const [index,select]=useState(0)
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
  const compact=hands.length>4
  const stride=Math.ceil(hands.length/10)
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
            {i>0 && <path d={`M${i*step} 0V100`} stroke="#70472133" vectorEffect="non-scaling-stroke"/>}
            <path d={`M${i*step} ${100-h.before*100} L${(i+.5)*step} ${100-h.dealt*100}`}
              stroke="#986120" strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>
            <path d={`M${(i+.5)*step} ${100-h.dealt*100} L${(i+1)*step} ${100-h.after*100}`}
              stroke="#23574b" strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>
          </g>)}
        </svg>
        <div className={styles.targets}>
          {compact && <span aria-hidden="true">{t('deals')}</span>}
          {hands.map((_,i)=>{
            const label=log('number',{n:i+1})
            const visible=!compact || i===index || (i%stride===0 && Math.abs(index-i)>=stride)
            return <button type="button" key={i} aria-label={label} aria-pressed={i===index}
              onClick={()=>select(i)}>
              {visible && <span>{compact?i+1:label}</span>}
            </button>
          })}
        </div>
        <span>100%</span><span>50%</span><span>0%</span>
      </div>
      <div className={styles.legend}><span>{t('dealPhase')}</span><span>{t('playPhase')}</span></div>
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
      <div>{t('adjusted')} <b>{pp(hand.after-hand.dealt,locale)}</b></div>
      <details className={styles.breakdown}>
        <summary>{t('decisions')}</summary>
        {hands.length>1 && <>
          <div>{t('totalCost')} <b>{report.graded?pp(-report.cost,locale):'—'}</b></div>
          <Coverage sample={report}/>
          <hr/>
        </>}
        <div>{t('cost')} <b>{hand.graded?pp(-hand.cost,locale):'—'}</b></div>
        <div>{t('other')} <b>{pp(hand.after-hand.dealt+hand.cost,locale)}</b></div>
        <Coverage sample={{graded:hand.graded,decisions:hand.decisions,conditional:hand.conditional?.length??0}}/>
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
        <p>{t('caveat')}</p>
        {report.conditional>0 && <p>{t('conditionalKey')}</p>}
      </details>
      {link && (online?<a href={'/'+locale+'/lab/study?'+query} target="_blank" rel="noreferrer">{t('lab')} ↗</a>:<p>{log('offline')}</p>)}
    </div>
    <details><summary>{t('detail')}</summary><p>{t('explain')}</p></details>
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
