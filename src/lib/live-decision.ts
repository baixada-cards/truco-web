import type { SessionAction } from './session-api.ts'

type Offer = 'eleven' | { to: number; previous_value: number }

export type DecisionChoice = {
  action: SessionAction
  shortcut: 'raise_stake' | 'accept_raise' | 'decline_raise'
  title: 'playFor3' | 'accept' | 'acceptStake' | 'raiseAgain' | 'foldTitle'
  consequence: 'decidesMatch' | 'winToFinish' | 'playFor' | 'theyDecide' | 'theyWin' | 'nextEleven' | 'theyGet'
  points: number
}

// Explain the current offer using the player's score and legal responses only.
// A refused raise pays the previous stake, even on the last rung of the ladder.
export function decisionChoices(
  offer: Offer,
  score: { hero: number; villain: number },
  actions: SessionAction[],
): DecisionChoice[] {
  const eleven = offer === 'eleven'
  const stake = eleven ? 3 : offer.to
  const cost = eleven ? 1 : offer.previous_value
  const decidesMatch = Math.min(score.hero, score.villain) + stake >= 12
  const theirScoreAfterFold = score.villain + cost
  const accept = actions.find(a => a.type === (eleven ? 'accept_eleven' : 'accept_raise'))
  const raise = actions.find(a => a.type === 'raise')
  const fold = actions.find(a => a.type === (eleven ? 'fold_eleven' : 'fold'))

  // Match the default keyboard order, even when the server lists actions differently.
  const choices: DecisionChoice[] = []
  if (!eleven && raise) choices.push({
    action: raise, shortcut: 'raise_stake', title: 'raiseAgain', consequence: 'theyDecide', points: raise.to,
  })
  if (accept) choices.push({
    action: accept,
    shortcut: 'accept_raise',
    title: eleven ? 'playFor3' : decidesMatch ? 'acceptStake' : 'accept',
    consequence: decidesMatch ? 'decidesMatch' : eleven ? 'winToFinish' : 'playFor',
    points: stake,
  })
  if (fold) choices.push({
    action: fold,
    shortcut: 'decline_raise',
    title: 'foldTitle',
    consequence: theirScoreAfterFold >= 12 ? 'theyWin'
      : score.hero === 11 && theirScoreAfterFold === 11 ? 'nextEleven' : 'theyGet',
    points: cost,
  })
  return choices
}
