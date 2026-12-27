'use client'

import { type ReactNode, useEffect, useId, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { finishAnalysis } from '../../lib/offline-store'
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

function Coverage({sample}:{sample: Pick<Report,'graded'|'decisions'>}) {
  const t=useTranslations('Live.analysis')
  return <small>{t('partial',{n:sample.graded,total:sample.decisions})}</small>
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
  const gradeTone=points===undefined?undefined:points>=90?'gain':'loss'
  const coverage=t('partial',{n:report.graded,total:report.decisions})
  const luck=!rank?'—':rank.side==='typical'?t('typical'):t(rank.side,{pct:pct(rank.percent/100,locale)})
  const context=!rank?t('noRank'):rank.side==='typical'?t('typicalNote'):
    t(rank.side==='top'?'topNote':'bottomNote',{pct:pct(rank.percent/100,locale)})
  return <Metrics left={partial?{
    label:t('graded'),value:t('count',{n:report.graded,total:report.decisions}),
    explanation:<>{report.graded>0 && report.cost===0 && t('noLoss')+' '}{t('incomplete',{n:report.decisions-report.graded})}</>,
  }:{
    label:t('quality'),value,description:coverage,tone:gradeTone,
    explanation:<>
      {points===undefined?t('noQuality'):points===100?t('noLoss'):t('qualityNote',{pct:value})}
      {report.decisions>0 && <div className={styles.coverage}><Coverage sample={report}/></div>}
    </>,
  }} right={{label:t('luck'),value:luck,explanation:context}}/>
}

// One optional chart inside the replay's stats sheet. All measurements
// below the chart are for the selected hand unless explicitly labeled.
function Review({report,initialHand}:{report:Report;initialHand:number}) {
  const t=useTranslations('Live.analysis')
  const log=useTranslations('Live.handLog')
  const locale=useLocale()
  const {hands}=report
  const [index,select]=useState(Math.min(initialHand,hands.length-1))
  const hand=hands[index]
  // The horizontal scale counts hands, regardless of how many plays each took.
  // A one-hand match can show all three observations without mixing scales.
  const single=hands.length===1
  const values=single?[hand.before,hand.dealt,hand.after]:[hands[0].before,...hands.map(h=>h.after)]
  const step=100/(values.length-1)
  const selected=single?1:index+1
  const x=selected*step
  const heading=t(single?'heading':'trend')
  return <details className={styles.sheet} onToggle={e=>{
    if(e.currentTarget.open) e.currentTarget.scrollIntoView({block:'nearest'})
  }}>
    <summary>{heading}</summary>
    <section className={styles.chart} aria-label={heading}>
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
      <div className={styles.sequence}>
        {(['before','dealt','after'] as const).map(k=><span key={k}>{t(k)} <b>{pct(hand[k],locale)}</b></span>)}
      </div>
      <details className={styles.breakdown} onToggle={e=>{
        if(e.currentTarget.open) e.currentTarget.scrollIntoView({block:'nearest'})
      }}>
        <summary>{t('decisions')}</summary>
        <div>{hand.score.join(' × ')}<b>{log('vira')} {hand.vira}</b></div>
        <div>{t('adjusted')} <b data-tone={tone(hand.after-hand.dealt)}>{pp(hand.after-hand.dealt,locale)}</b></div>
        <div>{t('luck')} <b>{pp(hand.dealt-hand.before,locale)}</b></div>
        {hands.length>1 && <>
          <div>{t('totalCost')} <b>{report.graded?pp(-report.cost,locale):'—'}</b></div>
          <Coverage sample={report}/>
          <hr/>
        </>}
        <div>{t('cost')} <b>{hand.graded?pp(-hand.cost,locale):'—'}</b></div>
        <div>{t('other')} <b>{pp(hand.after-hand.dealt+hand.cost,locale)}</b></div>
        <Coverage sample={{graded:hand.graded,decisions:hand.decisions}}/>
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
        <p>{t('explain')}</p>
        <p>{t('caveat')}</p>
        {!!hand.conditional?.length && <p>{t('conditionalKey')}</p>}
      </details>
    </div>
  </details>
}

export function MatchReview({id,archive,replayHand}:{id:string;archive?:MatchAnalysis;replayHand?:number}) {
  const t=useTranslations('Live.analysis')
  const [rank,setRank]=useState<LuckRank>()
  const [attempt,retry]=useState(0)
  const [state,set]=useState<MatchAnalysis|'loading'|'failed'|undefined>(!archive && localVega?'loading':undefined)
  useEffect(()=>{
    const saved=archive && !attempt
    if(!saved && !localVega) return
    let active=true
    // Load the aggregate table only for a completed match. A missing chunk
    // must never prevent review of the original analysis.
    const table=import('../../lib/vega/deal-counts').catch(()=>undefined)
    Promise.all([saved ? archive : finishAnalysis(id),table]).then(([result,data])=>{
      if(!active) return
      const report=totals(result)
      setRank(report && data && data.release===result?.release?luckRank(report.hands,data.counts):undefined)
      set(result)
    }).catch(()=>{if(active)set('failed')})
    return ()=>{active=false}
  },[archive,id,attempt])
  const current=attempt?state:archive??state
  if(!current) return null
  if(current==='loading') return <small className={styles.wait}>{t('waiting')}</small>
  const report=current==='failed'?undefined:totals(current)
  if(!report) return <button type="button" className={styles.open} onClick={()=>{set('loading');retry(attempt+1)}}>{t('retry')}</button>
  return <div className={styles.summary}>
    <Result report={report} rank={rank}/>
    {replayHand!==undefined && <Review initialHand={replayHand} report={report}/>}
  </div>
}
