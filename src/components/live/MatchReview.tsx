'use client'

import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { finishAnalysis } from '../../lib/offline-store'
import { handRanks } from '../../lib/hand-history'
import { totals, type MatchAnalysis } from '../../lib/vega/match'
import type { OpponentSummary } from '../../lib/scorebook'
import { luckRank, playQuality, type LuckRank } from '../../lib/vega/ratings'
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

function tone(value:number) {
  if(Math.abs(value)<.00005) return 'neutral'
  return value>0?'gain':'loss'
}

type Metric = {label:string; value:string; explanation:ReactNode; tone?:string; description?:string}

function Metrics({left,right}:{left:Metric;right:Metric}) {
  const [reading,read]=useState<0|1>()
  const note=useId()
  const metrics=[left,right]
  return <div className={styles.reading} onKeyDown={e=>{
    if(reading!==undefined && e.key==='Escape') {
      e.preventDefault()
      e.stopPropagation()
      read(undefined)
    }
  }}>
    <div className={styles.metrics}>
      {([0,1] as const).map(i=>
        <button key={i} type="button" aria-expanded={reading===i} aria-controls={note}
          aria-description={metrics[i].description} onClick={()=>read(reading===i?undefined:i)}>
          <span>{metrics[i].label}</span>
          <strong data-tone={metrics[i].tone}>{metrics[i].value}</strong>
        </button>)}
    </div>
    <div id={note} className={styles.note} hidden={reading===undefined} role="status">
      {reading!==undefined && metrics[reading].explanation}
    </div>
  </div>
}

function Result({report,rank}:{report:Report;rank?:LuckRank}) {
  const t=useTranslations('Live.analysis')
  const locale=useLocale()
  const quality=playQuality(report.hands)
  const partial=report.graded<report.decisions
  // Reserve 100% for a match without a measured loss. The color boundary
  // is a display convention, never an input to the score or to grading.
  const points=quality===undefined?undefined:quality===1?100:Math.min(99,Math.round(quality*100))
  const value=points===undefined?'—':pct(points/100,locale)
  const gradeTone=points===undefined || partial?undefined:points>=90?'gain':'loss'
  const coverage=t('partial',{n:report.graded,total:report.decisions})
  const luck=!rank?'—':rank.side==='typical'?t('typical'):t(rank.side,{pct:pct(rank.percent/100,locale)})
  const context=!rank?t('noRank'):rank.side==='typical'?t('typicalNote'):
    t(rank.side==='top'?'topNote':'bottomNote',{n:rank.perThousand})
  return <Metrics left={{
    label:t('quality'),value:value+(quality!==undefined && partial?'*':''),description:coverage,tone:gradeTone,
    explanation:<>
      {points===undefined?t('noQuality'):t('qualityNote',{pct:value})}
      {report.decisions>0 && <div className={styles.coverage}>
        {partial && points!==undefined?'* ':''}<Coverage sample={report}/>
      </div>}
    </>,
  }} right={{
    label:t('luck'),value:luck,
    explanation:<>{context} {rank && t('rankNote')}</>,
  }}/>
}

function Summary({report}:{report:Report}) {
  const t=useTranslations('Live.analysis')
  const locale=useLocale()
  const start=report.hands[0].before
  const end=report.hands.at(-1)!.after
  return <Metrics left={{label:t('adjusted'),value:pp(report.adjusted,locale),tone:tone(report.adjusted),
    explanation:t('adjustedNote',{start:pct(start,locale),end:pct(end,locale),change:pp(end-start,locale)})}}
    right={{label:t('luck'),value:pp(report.luck,locale),explanation:t('luckNote')}}/>
}

function Review({report,close,initialHand=0}:{report:Report;close:()=>void;initialHand?:number}) {
  const t=useTranslations('Live.analysis')
  const log=useTranslations('Live.handLog')
  const common=useTranslations('Common')
  const locale=useLocale()
  const ref=useRef<HTMLDialogElement>(null)
  const [online,setOnline]=useState(()=>navigator.onLine)
  const {hands}=report
  const [index,select]=useState(Math.min(initialHand,hands.length-1))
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
  // The horizontal scale counts hands, regardless of how many plays each took.
  // A one-hand match can show all three observations without mixing scales.
  const single=hands.length===1
  const values=single?[hand.before,hand.dealt,hand.after]:[hands[0].before,...hands.map(h=>h.after)]
  const step=100/(values.length-1)
  const selected=single?1:index+1
  const x=selected*step
  const heading=t(single?'heading':'trend')
  return <dialog ref={ref} className={styles.sheet+' ts-atlas-paper'} aria-label={t('review')}
    onClick={e=>{e.stopPropagation();if(e.target===e.currentTarget)close()}}
    onKeyDown={e=>e.stopPropagation()} onCancel={e=>{e.preventDefault();e.stopPropagation();close()}}>
    <header><h2>{t('review')}</h2><button type="button" aria-label={common('close')} onClick={close}>×</button></header>
    <Summary report={report}/>
    <section className={styles.chart} aria-label={heading}>
      <strong>{heading}</strong>
      <div className={styles.plot}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 50H100" stroke="#76543175" strokeDasharray="3 3" vectorEffect="non-scaling-stroke"/>
          <path d={`M${x} ${100-values[selected]*100}V100`} stroke="#842e1e85" strokeDasharray="2 2" vectorEffect="non-scaling-stroke"/>
          <polyline points={values.map((value,i)=>`${i*step},${100-value*100}`).join(' ')}
            fill="none" stroke="#23574b" strokeLinejoin="round" strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>
        </svg>
        {values.map((value,i)=><i key={i} data-selected={i===selected} aria-hidden="true"
          style={{left:i*step+'%',bottom:value*100+'%'}}/>)}
        {!single && <div className={styles.targets}>
          {hands.map((h,i)=><button key={i} type="button" aria-label={log('number',{n:i+1})}
            aria-description={pct(h.after,locale)} aria-pressed={i===index}
            style={{left:i?(i+.5)*step+'%':0,right:i===hands.length-1?0:(hands.length-i-1.5)*step+'%'}} onClick={()=>select(i)}/>)}
        </div>}
        <span>100%</span><span>50%</span><span>0%</span>
        <div className={styles.axis}>
          {x>=25 && <span>{t('start')}</span>}
          <b style={{left:'clamp(26px, '+x+'%, 100% - 26px)'}}>{single?t('dealt'):log('number',{n:index+1})}</b>
          {x<=75 && <span>{t('finish')}</span>}
        </div>
      </div>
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
      <div>{t('adjusted')} <b data-tone={tone(hand.after-hand.dealt)}>{pp(hand.after-hand.dealt,locale)}</b></div>
      <div>{t('luck')} <b>{pp(hand.dealt-hand.before,locale)}</b></div>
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

export function MatchReview({id,archive,replayHand}:{id:string;archive?:MatchAnalysis;replayHand?:number}) {
  const t=useTranslations('Live.analysis')
  const [opened,open]=useState(false)
  const [rank,setRank]=useState<LuckRank>()
  const [attempt,retry]=useState(0)
  const [state,set]=useState<MatchAnalysis|'loading'|'failed'|undefined>(!archive && localVega?'loading':undefined)
  useEffect(()=>{
    const saved=archive && !attempt
    if(saved ? replayHand===undefined : !localVega) return
    let active=true
    // Load the aggregate table only for a completed match. A missing chunk
    // must never prevent review of the original analysis.
    const table=archive && replayHand===undefined?undefined:import('../../lib/vega/deal-counts').catch(()=>undefined)
    Promise.all([saved ? archive : finishAnalysis(id),table]).then(([result,data])=>{
      if(!active) return
      const report=totals(result)
      setRank(report && data && data.release===result?.release?luckRank(report.hands,data.counts):undefined)
      set(result)
    }).catch(()=>{if(active)set('failed')})
    return ()=>{active=false}
  },[archive,id,attempt,replayHand])
  const current=attempt?state:archive??state
  if(!current) return null
  if(current==='loading') return <small className={styles.wait}>{t('waiting')}</small>
  const report=current==='failed'?undefined:totals(current)
  if(!report) return <button type="button" className={styles.open} onClick={()=>{set('loading');retry(attempt+1)}}>{t('retry')}</button>
  return <div className={styles.summary}>
    {(!archive || replayHand!==undefined) && <Result report={report} rank={rank}/>}
    <button type="button" className={styles.open} onClick={()=>open(true)}>{t('review')} →</button>
    {opened && <Review initialHand={replayHand} report={report} close={()=>open(false)}/>}
  </div>
}
