import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'

import type { SessionFailureState } from '../../lib/use-live-game-session'
import { isBotKind } from '../../lib/live-bot-selection'
import './LiveSessionFailureNote.css'

type LiveSessionFailureNoteProps = {
  mainMenu?: () => void
  failure: SessionFailureState
  hasSession: boolean
  isStartDisabled?: boolean
  onRetry: () => void
  onStartFresh: () => void
  onDismiss: () => void
  onResumeMatch?: (matchId: string) => void
  onReplaceMatch?: (matchId: string) => void
  // Bring-your-own-key, shown inline when the shared key is exhausted so the fix
  // is one step away instead of buried in Settings.
  apiKeyValue?: string
  onApiKeyChange?: (value: string) => void
  onUseApiKey?: () => void
}

function copyKeyForFailure(failure: SessionFailureState) {
  switch (failure.code) {
    case 'MATCH_EXPIRED':
    case 'MATCH_NOT_FOUND':
    case 'MATCH_FORBIDDEN':
      return 'MATCH_REPLACEMENT_UNAVAILABLE'
    case 'ENGINE_REJECTED_REQUEST':
    case 'VEGA_DATA_UNAVAILABLE':
    case 'VEGA_VERSION_CHANGED':
    case 'LOCAL_STORAGE_UNAVAILABLE':
    case 'LOCAL_ENGINE_UNAVAILABLE':
    case 'ENGINE_TIMEOUT':
    case 'ENGINE_UNAVAILABLE':
    case 'SESSION_LIMIT_REACHED':
    case 'RATE_LIMITED':
    case 'MATCH_CHANGED':
    case 'BOT_PROVIDER_UNAVAILABLE':
    case 'BOT_MODEL_REQUIRED':
    case 'BOT_MODEL_UNAVAILABLE':
    case 'LLM_PROVIDER_EXHAUSTED':
      return failure.code
    default:
      return 'UNKNOWN'
  }
}

function shouldUseInlineCopy(failure: SessionFailureState, hasSession: boolean) {
  return hasSession && (
    (failure.code === 'MATCH_CHANGED' && failure.retryAction === 'refresh-match') || failure.code === 'ENGINE_REJECTED_REQUEST' ||
    failure.code === 'UNKNOWN'
  )
}

function retryLabelKey(failure: SessionFailureState) {
  switch (failure.retryAction) {
    case 'continue-match':
      return 'retryNextHand'
    case 'start-match':
      return 'tryAgain'
    default:
      return 'retryLoading'
  }
}

export function LiveSessionFailureNote({
  mainMenu,
  failure,
  hasSession,
  isStartDisabled = false,
  onRetry,
  onStartFresh,
  onDismiss,
  onResumeMatch,
  onReplaceMatch,
  apiKeyValue,
  onApiKeyChange,
  onUseApiKey,
}: LiveSessionFailureNoteProps) {
  const menu = useTranslations('Live.roster')
  const tCommon = useTranslations('Common')
  const t = useTranslations('Live.failure')
  const tBot = useTranslations('Bot')
  const noteRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (!failure.startFailure) return
    noteRef.current?.focus({ preventScroll: true })
    noteRef.current?.scrollIntoView({ block: 'nearest' })
  }, [failure.startFailure, failure.code])
  const [now, setNow] = useState(Date.now)
  const retryAt = failure.retryAt
  useEffect(() => {
    if (retryAt == null || retryAt <= Date.now()) return
    const interval = window.setInterval(() => {
      setNow(Date.now())
      if (retryAt <= Date.now()) window.clearInterval(interval)
    }, 250)
    return () => window.clearInterval(interval)
  }, [retryAt])
  const retrySeconds = retryAt == null ? 0 : Math.max(0, Math.ceil((retryAt - Math.max(now, Date.now())) / 1000))
  const versionChanged = failure.code === 'VEGA_VERSION_CHANGED'
  const vegaFailure = versionChanged || failure.code === 'VEGA_DATA_UNAVAILABLE'
  const capacity = failure.code === 'SESSION_LIMIT_REACHED'
  const rateLimited = failure.code === 'RATE_LIMITED'
  const copyKey = copyKeyForFailure(failure)
  // When the shared key is exhausted, offer the key inline instead of a retry
  // that would just hit the same 402.
  const showByok = failure.code === 'LLM_PROVIDER_EXHAUSTED' && Boolean(onUseApiKey)
  const trimmedKey = (apiKeyValue ?? '').trim()
  const copyScope = shouldUseInlineCopy(failure, hasSession) ? 'inline' : 'default'
  const label = hasSession ? t('note.inlineLabel') : t('note.stageLabel')
  const stamp = failure.code === 'ENGINE_REJECTED_REQUEST'
    ? t('note.rejectedStamp')
    : t('note.reviewStamp')
  const hasTechnicalDetails = Boolean(
    failure.detail ||
    failure.status != null ||
    failure.code !== 'UNKNOWN',
  )

  return (
    <section
      ref={noteRef}
      tabIndex={-1}
      className={[
        'farol-session-failure',
        hasSession ? 'is-inline' : 'is-stage',
      ].join(' ')}
      role="alert"
      aria-labelledby="live-session-failure-title"
      data-testid="live-session-failure"
    >
      <div data-game-menu="" className="fsfn-note paper">
        {!vegaFailure && (
          <>
            <div className="fsfn-note__folio">
              <span>{label}</span>
              <span>{failure.status ? t('note.statusFolio', { status: failure.status }) : t('note.serviceFolio')}</span>
            </div>

            <div className="fsfn-note__stamp" aria-hidden="true">{stamp}</div>
          </>
        )}

        <h2 id="live-session-failure-title" className="fsfn-note__title">
          {t(`copy.${copyKey}.${copyScope}.title`)}
        </h2>
        <p className="fsfn-note__copy">
          {t(`copy.${copyKey}.${copyScope}.description`)}
        </p>

        {capacity && Boolean(failure.capacityMatches?.length) && (
          <ul className="fsfn-capacity-matches" data-testid="capacity-matches">
            {failure.capacityMatches?.map((match) => (
              <li key={match.match_id}>
                <div>
                  <strong>{t('capacity.score', {
                    you: match.score[String(match.human_player) as '0' | '1'],
                    them: match.score[match.human_player === 0 ? '1' : '0'],
                  })}</strong>
                  <span>{t('capacity.opponent', {
                    opponent: isBotKind(match.bot_kind) ? tBot(`kind.${match.bot_kind}.label`) : match.bot_kind,
                  })}</span>
                  <span>{match.idle_seconds < 60
                    ? t('capacity.idleSeconds', { count: Math.floor(match.idle_seconds) })
                    : t('capacity.idleMinutes', { count: Math.floor(match.idle_seconds / 60) })}</span>
                </div>
                <div className="fsfn-capacity-actions">
                  {onResumeMatch && <button type="button" className="fsfn-button fsfn-button--primary" onClick={() => onResumeMatch(match.match_id)}>{t('capacity.resume')}</button>}
                  {onReplaceMatch && <button type="button" className="fsfn-button fsfn-button--secondary" disabled={isStartDisabled} onClick={() => onReplaceMatch(match.match_id)}>{t('capacity.replace')}</button>}
                </div>
              </li>
            ))}
          </ul>
        )}
        {rateLimited && retryAt != null && retrySeconds > 0 && (
          <p className="fsfn-countdown" data-testid="rate-limit-countdown">{t('rateCountdown', { count: retrySeconds })}</p>
        )}

        {showByok && (
          <div className="fsfn-byok">
            <label className="fsfn-byok__label" htmlFor="fsfn-byok-input">
              {t('byok.label')}
            </label>
            <div className="fsfn-byok__row">
              <input
                id="fsfn-byok-input"
                type="password"
                className="fsfn-byok__input"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                placeholder={t('byok.placeholder')}
                value={apiKeyValue ?? ''}
                onChange={(event) => onApiKeyChange?.(event.target.value)}
                data-testid="live-failure-byok-input"
              />
              <button
                type="button"
                className="fsfn-button fsfn-button--primary"
                disabled={!trimmedKey}
                onClick={onUseApiKey}
                data-testid="live-failure-byok-use"
              >
                {t('byok.action')}
              </button>
            </div>
            <p className="fsfn-byok__hint">{t('byok.hint')}</p>
          </div>
        )}

        {(!versionChanged || !mainMenu || hasSession) && <div className="fsfn-note__actions">
          {failure.retryAction && !versionChanged && !showByok && (
            <button
              type="button"
              className="fsfn-button fsfn-button--primary"
              disabled={retrySeconds > 0 || (failure.retryAction === 'start-match' && isStartDisabled)}
              onClick={onRetry}
            >
              {retryLabelKey(failure) === 'tryAgain'
                ? tCommon('tryAgain')
                : t(retryLabelKey(failure))}
            </button>
          )}
          {!hasSession && !mainMenu && !capacity && !rateLimited && (
            <button
              type="button"
              className="fsfn-button fsfn-button--secondary"
              disabled={isStartDisabled}
              onClick={onStartFresh}
            >
              {t('startFresh')}
            </button>
          )}
          {(hasSession || !mainMenu) && (
            <button type="button" className="fsfn-button fsfn-button--tertiary" onClick={onDismiss}>
              {tCommon('dismiss')}
            </button>
          )}
        </div>}

        {hasTechnicalDetails && (
          <details className="fsfn-details">
            <summary>{t('note.detailsSummary')}</summary>
            <dl>
              {failure.status != null && (
                <>
                  <dt>{t('note.statusLabel')}</dt>
                  <dd>{failure.status}</dd>
                </>
              )}
              <dt>{t('note.codeLabel')}</dt>
              <dd>{failure.code}</dd>
              {failure.detail && (
                <>
                  <dt>{t('note.messageLabel')}</dt>
                  <dd>{failure.detail}</dd>
                </>
              )}
            </dl>
          </details>
        )}
        {mainMenu && <button type="button" className="paper-back" onClick={mainMenu}>← {menu('mainMenu')}</button>}
      </div>
    </section>
  )
}
