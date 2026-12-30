import { replaySpot } from './replay-spot.ts'
import { checkedSetup, fromLab } from './vega/setup.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import { eloRivals, estimateElo } from './truco-elo.ts'
import type { SessionPayload } from './session-api.ts'
import { decisionKind, ledger, playbackFrames, replayStats, replayHands, replaySummary, scoreChange } from './replay.ts'
import { countAction, emptyBehavior, localFrame, type Frame, makeScorebookMatch, scorebookOpponent, summarizeScorebook, visibleFrame, type Outcome, type ScorebookMatch, type ScorebookOpponent } from './scorebook.ts'

function match(opponent: ScorebookOpponent | null, outcome: Outcome | null, index: number): ScorebookMatch {
  return {
    version: 1, id: String(index), opponent, opponentVersion: opponent ? '1' : null,
    botKind: opponent === 'solver' ? 'solver' : 'heuristic', botProfile: null, humanPlayer: 0,
    source: opponent === 'solver' ? 'hosted' : 'local', score: outcome === 'win' ? [12, 5] : outcome === 'loss' ? [5, 12] : [3, 5],
    outcome, updatedAt: index, frameCount: 1, behavior: emptyBehavior(),
  }
}

test('persona results are chronological; incomplete and solver challenges do not change their win rate', () => {
  const summary = summarizeScorebook([
    match('bento', 'loss', 5), match('bento', 'win', 2), match('bento', 'win', 4),
    match('bento', null, 6), match('bento', 'win', 3), match('bento', 'loss', 1),
    match('zeca', 'win', 7), match('solver', 'loss', 8), match(null, 'loss', 9),
  ])
  const bento = summary.opponents.bento
  assert.deepEqual(bento.lastFive, ['loss', 'win', 'win', 'win', 'loss'])
  assert.equal(bento.bestWinStreak, 3)
  assert.deepEqual(bento.currentStreak, { outcome: 'loss', count: 1 })
  assert.equal(summary.overall.wins, 4)
  assert.equal(summary.overall.losses, 2)
  assert.equal(summary.overall.winRate, 4 / 6)
  assert.equal(summary.opponents.solver.winRate, 0)
  assert.equal(summary.opponents.helena.winRate, null)
})

test('practice has its own results, streaks and actions, separate from legacy and new challenges', () => {
  const practice = { ...match('solver', 'win', 2), practice: true }
  practice.behavior.raises = 2
  const summary = summarizeScorebook([match('solver', 'loss', 1), practice, match('solver', 'loss', 3)])
  assert.deepEqual(summary.opponents.solver.lastFive, ['loss', 'loss'])
  assert.equal(summary.opponents.solver.currentStreak?.count, 2)
  assert.equal(summary.opponents.solver.behavior.raises, 0)
  assert.equal(summary.practice.behavior.raises, 2)
  assert.equal(summary.practice.winRate, 1)
  assert.equal(summary.overall.winRate, null)
})

test('rolling chart drops results older than its last ten completed matches', () => {
  const results = Array.from({ length: 11 }, (_, index) => match('bento', index === 0 ? 'loss' : 'win', index))
  const { rolling, bestWinStreak } = summarizeScorebook(results).opponents.bento
  assert.equal(rolling[0].rate, 0)
  assert.equal(rolling[9].rate, .9)
  assert.equal(rolling[10].rate, 1)
  assert.equal(bestWinStreak, 10)
})

test('legacy bot kinds remain separate and recorded actions capture only aggregate behavior', () => {
  assert.equal(scorebookOpponent('heuristic'), null)
  assert.equal(scorebookOpponent('bento'), 'bento')
  let behavior = emptyBehavior()
  behavior = countAction(behavior, { type: 'raise', to: 3 })
  behavior = countAction(behavior, { type: 'raise', to: 6 })
  behavior = countAction(behavior, { type: 'accept_raise' })
  behavior = countAction(behavior, { type: 'fold' })
  behavior = countAction(behavior, { type: 'play_face_down', card_id: 'private-id' })
  behavior = countAction(behavior, { type: 'play_face_up', card_id: 'other-id' })
  assert.deepEqual(behavior, { actions: 6, trucoCalls: 1, raises: 2, accepted: 1, folded: 1, hiddenPlays: 1, cardsPlayed: 2 })
})

test('hosted summary and visible replay omit private card identities, metadata, and model details', () => {
  const session = {
    matchId: 'hosted', botKind: 'solver', humanPlayer: 1, botPlayer: 0, botProfile: null,
    botModel: 'private-model', playerView: { hand: ['private-hand'] },
    state: { current_hand: { state: { hand_value: 3, turnup: { rank: 'K', suit: 'SPADES', id: 'private-turnup-id' },
      completed_rounds: [{ plays: [
        { player: 0, visibility: 'down', card: { rank: 'A', suit: 'CLUBS', id: 'private-hidden-card' } },
        { player: 1, visibility: 'up', card: { rank: '7', suit: 'HEARTS', id: 'private-play-id' } },
      ] }], current_round: { plays: [] } } } },
    publicView: { score: { 0: 10, 1: 12 }, winner: 1 },
  } as unknown as SessionPayload
  const action = { type: 'play_face_down', card_id: 'private-action-id' } as const
  const frame = visibleFrame(session, action)
  const record = makeScorebookMatch(session, 'hosted', 10, 1, undefined, action)
  assert.deepEqual(record.score, [12, 10])
  assert.equal(record.outcome, 'win')
  assert.equal(record.behavior.hiddenPlays, 1)
  assert.deepEqual(frame.rounds[0][0], { player: 0, visibility: 'down', card: undefined })
  assert.deepEqual(frame.rounds[0][1].card, { rank: '7', suit: 'HEARTS' })
  assert.doesNotMatch(JSON.stringify([record, frame]), /private-/)
})

test('only local replays record the human seat’s remaining faces, without IDs or unfinished hidden plays', () => {
  const visible = { rank: '3', suit: 'SPADES', id: 'private-visible-id' }
  const secret = { rank: 'private-rank', suit: 'DIAMONDS', id: 'private-hidden-id' }
  const session = {
    humanPlayer: 1, botPlayer: 0,
    playerView: { player: 1, hand: { hand: [visible] } },
    state: { current_hand: { state: {
      dealer: 0, hands: [[secret], [visible]],
      completed_rounds: [{ winner: 1, plays: [{ player: 0, visibility: 'down', card: secret }] }],
      current_round: { plays: [] },
    } } },
    publicView: { score: { 0: 1, 1: 3 }, hand: { pending_raise: { to: 6, raised_by: 0 } } },
  } as unknown as SessionPayload
  const hosted = visibleFrame(session)
  const saved = localFrame(session, { type: 'raise', to: 3 })
  assert.equal(hosted.remaining, undefined)
  assert.deepEqual(saved.remaining, [{ rank: '3', suit: 'SPADES' }])
  assert.deepEqual(saved.winners, [1])
  assert.equal(saved.dealer, 0)
  assert.equal(saved.raiseTo, 3)
  assert.equal(saved.pendingRaise, 6)
  assert.equal(saved.raisedBy, 0)
  assert.doesNotMatch(JSON.stringify([saved, hosted]), /private-/)
  session.publicView.hand_in_progress = false
  assert.deepEqual(localFrame(session).rounds[0][0], {
    player: 0, visibility: 'down', card: { rank: secret.rank, suit: secret.suit },
  })
  assert.equal(visibleFrame(session).rounds[0][0].card, undefined)
  session.playerView.player = 0
  assert.equal(localFrame(session).remaining, undefined)
})

test('hand boundaries survive draws and repeated turnups, decision links stop before the action', () => {
  const deal: Frame = { score: { 0: 0, 1: 0 }, rounds: [], inProgress: true, turnup: { rank: '4', suit: 'SPADES' } }
  const frames: Frame[] = [
    deal, { ...deal, action: 'play_face_up', inProgress: false },
    { ...deal, pendingRaise: 3 }, { ...deal, action: 'raise', pendingRaise: 9 },
    { ...deal, action: 'fold', score: { 0: 6, 1: 0 }, inProgress: false },
    { ...deal, score: { 0: 6, 1: 0 } },
    { ...deal, score: { 0: 6, 1: 9 }, inProgress: false },
  ]
  const hands = replayHands(frames)
  assert.deepEqual(hands.map(h => [h.start, h.end]), [[0, 1], [2, 4], [5, 6]])
  assert.deepEqual(hands[1].decisions, [2, 3])
  assert.deepEqual(hands[1].raises, [2, 3])
  assert.deepEqual(hands[1].fold, [4])
  assert.deepEqual(scoreChange(frames[4], frames[3]), { player: 0, points: 6 })
  assert.equal(scoreChange(frames[5], frames[4]), undefined)
  assert.deepEqual(replaySummary(frames, 1), {
    hands: 3, scores: [[0, 0], [0, 6], [9, 6]], comeback: [0, 6], biggest: 9,
  })
})

test('legacy frames and 10–10 openings never invent a starting score or decision', () => {
  const start: Frame = { score: { 0: 10, 1: 10 }, rounds: [] }
  const frames = [start, { score: { 0: 12, 1: 10 }, rounds: [] }]
  assert.deepEqual(replayHands(frames), [{ start: 0, end: 1, raises: [], decisions: [], fold: [] }])
  assert.deepEqual(replaySummary(frames, 0).scores, [[10, 10], [12, 10]])
  assert.equal(scoreChange(start), undefined)
  assert.deepEqual(replayHands([]), [])
})

test('ledger keeps actual points, ties and pre-action positions in player order', () => {
  const deal: Frame = { score: { 0: 4, 1: 10 }, rounds: [], inProgress: true }
  const frames: Frame[] = [
    deal,
    { ...deal, action: 'raise', raiseTo: 3, pendingRaise: 6 },
    { ...deal, action: 'raise', raiseTo: 9, stake: 9 },
    { ...deal, stake: 9, score: { 0: 4, 1: 12 }, winners: [1, null], inProgress: false },
  ]
  const [hand] = ledger(frames, 1)
  assert.deepEqual(hand.score, [12, 4])
  assert.deepEqual(hand.award, { player: 1, points: 2 })
  assert.equal(hand.swept, false)
  assert.deepEqual(hand.decisions.map(i => [i, decisionKind(frames[i + 1])]), [[0, 'calls'], [1, 'raised']])
  assert.equal(decisionKind({ ...deal, action: 'raise' }), undefined)
})

test('a drill ending at match point stays out of match results', () => {
  const entry = { ...match('solver', 'win', 1), practice: true,
    drill: { vira: '4', dealer: 1 as const, range: 'mc ? ?', complete: true } }
  const scores = summarizeScorebook([entry])
  assert.deepEqual(scores.drills, { completed: 1, rated: 0, losses: 0 })
  assert.equal(scores.practice.winRate, null)
  assert.equal(scores.overall.winRate, null)
  assert.equal(scores.opponents.solver.winRate, null)
})

test('raw and adjusted rates compare the same complete sample and keep drills separate',()=>{
  const hand={before:.5,dealt:.75,after:1,graded:0,cost:0,decisions:1,spot:'',score:[0,0] as [number,number],dealer:1 as const,vira:'4'}
  const played={...match('zeca','win',1),analysis:{release:'v',hands:[hand]}}
  const summary=summarizeScorebook([played,match('zeca','loss',2),
    {...played,id:'3',analysis:{release:'v',hands:[null]}},
    {...played,id:'4',practice:true,drill:{dealer:1,vira:'4',range:'? ? ?',complete:true}},
    {...played,id:'5',outcome:null}])
  assert.deepEqual(summary.overall.adjusted,{count:1,raw:1,rate:.75,luck:.25,cost:0,graded:0,decisions:1,conditional:0})
  assert.equal(summary.practice.adjusted,undefined)
})

test('an old checkpoint with a response and the next lead plays one card at a time', () => {
  const deal: Frame = { score: {0:6,1:1}, turnup: {rank:'7',suit:'HEARTS'}, dealer:1,
    inProgress:true, currentPlayer:0, rounds:[], winners:[], remaining:[{rank:'Q',suit:'DIAMONDS'}] }
  const next: Frame = { ...deal, action:'play_face_up', remaining:[], winners:[1], rounds:[
    [{player:0,visibility:'up',card:deal.remaining![0]}, {player:1,visibility:'up',card:{rank:'K',suit:'HEARTS'}}],
    [{player:1,visibility:'up',card:{rank:'A',suit:'SPADES'}}],
  ] }
  const replay=playbackFrames([deal,next],0)
  assert.deepEqual(replay.map(f=>f.rounds.flat().length),[0,1,2,3])
  assert.deepEqual(replay.map(f=>f.currentPlayer),[0,1,1,0])
  assert.deepEqual(replay.map(f=>f.checkpoint),[0,undefined,undefined,1])
  assert.deepEqual(replay[1].winners,[])
  assert.deepEqual(replay[2].winners,[1])
  assert.deepEqual(replay[1].remaining,[])
  assert.deepEqual(ledger(replay,0)[0].decisions,[0])
  assert.equal(next.rounds.flat().length,3)
})

test('replay separates opening lead, acceptance, raise and fold without awarding early', () => {
  const f:Frame={score:{0:1,1:1},stake:1,inProgress:true,dealer:1,turnup:{rank:'4',suit:'CLUBS'},
    currentPlayer:1,rounds:[[{player:0,visibility:'up',card:{rank:'A',suit:'SPADES'}}]]}
  const frames=playbackFrames([f,{...f,action:'raise',raiseTo:3,stake:3},
    {...f,action:'raise',raiseTo:6,stake:3,inProgress:false,score:{0:1,1:4}}],1)
  assert.deepEqual(frames.map(f=>f.action??f.reply),[undefined,undefined,'raise','accept','raise','fold'])
  assert.deepEqual(frames.map(f=>f.stake),[1,1,1,3,3,3])
  assert.deepEqual(frames.map(f=>f.score[1]),[1,1,1,1,1,4])
  assert.deepEqual(ledger(frames,1)[0].decisions,[1,3])
  assert.equal(ledger(frames,1)[0].rivalFold,true)
  assert.deepEqual(replayStats(frames, 1), [
    { key: 'won', us: 1, them: 0 },
    { key: 'raises', us: 2, them: 0 },
    { key: 'folds', us: 0, them: 1 },
  ])
})

test('a counter and a fold count separately at the last accepted stake', () => {
  const deal: Frame = { score: {0: 5, 1: 5}, stake: 1, rounds: [], inProgress: true,
    turnup: { rank: 'K', suit: 'DIAMONDS' }, currentPlayer: 0 }
  const frames = playbackFrames([deal,
    { ...deal, action: 'raise', raiseTo: 3, pendingRaise: 6, raisedBy: 1, stake: 3 },
    { ...deal, action: 'fold', inProgress: false, stake: 3, score: {0: 5, 1: 8} },
  ], 0)
  assert.deepEqual(frames.map(f => f.pendingRaise ?? f.stake), [1, 3, 6, 3])
  assert.deepEqual(replayStats(frames, 0), [
    { key: 'won', us: 0, them: 1 },
    { key: 'raises', us: 1, them: 1 },
    { key: 'folds', us: 1, them: 0 },
  ])
  assert.deepEqual(replayStats([{score: deal.score, rounds: []}], 0), [])
})

test('full games include local Vega and pool costs by graded move across analyzed games', () => {
  const hand = {before:.5,dealt:.75,after:1,graded:1,cost:.125,decisions:2,spot:'',score:[0,0] as [number,number],dealer:1 as const,vira:'4'}
  const vega = {...match('solver','win',1),source:'local' as const,analysis:{release:'v',hands:[hand]}}
  const other = {...match('zeca','loss',2),analysis:{release:'v',hands:[{...hand,dealt:.25,after:0,
    cost:.25,graded:3,decisions:3,conditional:[{number:2,loss:.125}]}]}}
  const summary = summarizeScorebook([vega,other,match('bento','win',3),match('solver','loss',4),
    {...vega,id:'5',practice:true}])
  assert.equal(summary.overall.winRate,2/3)
  assert.deepEqual(summary.overall.adjusted,{count:2,raw:.5,rate:.5,luck:0,cost:.375,graded:4,decisions:5,conditional:1})
  assert.equal(summary.practice.adjusted?.count,1)
})

test('replay links use the selected event and rewind a fold without copying the final score', () => {
  const deal: Frame = {
    dealer: 0, score: {0: 5, 1: 6}, inProgress: true, stake: 1, rounds: [],
    turnup: {rank: 'K', suit: 'HEARTS'},
    remaining: [{rank:'4',suit:'DIAMONDS'}, {rank:'7',suit:'SPADES'}, {rank:'A',suit:'HEARTS'}],
  }
  const frames = playbackFrames([
    {...deal, pendingRaise: 3, raisedBy: 1},
    {...deal, action: 'raise', raiseTo: 6, stake: 6, pendingRaise: 9, raisedBy: 1},
    {...deal, action: 'fold', stake: 6, score: {0: 5, 1: 12}, inProgress: false},
  ], 0)
  for (const [index, suffix] of ['', ' : r', ' : r r6', ' : r r6 r9', ' : r r6 r9'].entries()) {
    const spot = replaySpot(frames, 0, index, 0)!
    assert.equal(spot.text, '6x5 vk pe![ah 7 4]' + suffix)
    const setup = fromLab(spot.text, 'pe')!
    assert.equal(setup.score, '5x6')
    assert.equal(setup.drill.dealer, 0)
    assert.ok(checkedSetup(setup))
  }
  assert.equal(replaySpot([{ ...deal, remaining: undefined }], 0, 0, 0), undefined)
})

test('replay links split automatic card replies and conceal the opponent’s down card', () => {
  const remaining = [{rank:'4',suit:'HEARTS'}, {rank:'7',suit:'SPADES'}, {rank:'J',suit:'CLUBS'}]
  const deal: Frame = {dealer: 0, score:{0:3,1:2}, inProgress:true, rounds:[], remaining,
    turnup:{rank:'6',suit:'SPADES'}}
  const first = [{player:1 as const,visibility:'up' as const,card:remaining[0]},
    {player:0 as const,visibility:'up' as const,card:{rank:'Q',suit:'SPADES'}}]
  const second = [{player:0 as const,visibility:'down' as const,card:{rank:'7',suit:'CLUBS'}}]
  const frames = playbackFrames([deal,
    {...deal, action:'play_face_up', remaining:remaining.slice(1), rounds:[first,second]},
    {...deal, action:'play_face_down', remaining:remaining.slice(2), rounds:[first,[...second,{player:1,visibility:'down'}]]},
  ], 1)
  const text = (i:number) => replaySpot(frames,0,i,1)!.text
  assert.equal(text(1),'2x3 v6 mao![7s j 4] : 4')
  assert.equal(text(3),'2x3 v6 mao![7s j 4] : 4 q / ?*')
  assert.equal(text(4),text(3)+' 7s*')
  assert.ok(checkedSetup(fromLab(text(3),'mao')!))
})

test('a practice replay keeps the starting line and never copies a private opponent draft', () => {
  const frame: Frame = {score:{0:0,1:0}, dealer:1, stake:3, inProgress:true,
    turnup:{rank:'6', suit:'HEARTS'}, rounds:[],
    study:{score:[0,0],dealer:1,vira:'6',openingOnly:false,text:'0x0 v6 mao![7s j 4] pe![7c q 2] : r a 4 q / 7c*'}}
  const frames = playbackFrames([frame],0)
  assert.equal(replaySpot(frames,0,0,0)?.text,'0x0 v6 mao![7s j 4] : r a 4 q / ?*')
})

test('at eleven, the opening choice and the first lead are separate study positions', () => {
  const frame: Frame = {score:{0:11,1:9}, dealer:0, stake:3, inProgress:true,
    turnup:{rank:'4',suit:'HEARTS'}, rounds:[], currentPlayer:0,
    study:{score:[9,11],dealer:0,vira:'4',openingOnly:false,text:'9x11 v4 pe![a j 4]'}}
  const frames = playbackFrames([frame,{...frame,action:'accept_eleven',currentPlayer:1,
    study:{...frame.study!,text:'9x11 v4 pe![a j 4] : a'}}],0)
  assert.equal(replaySpot(frames,0,0,0)?.text,'9x11 v4 pe![a j 4]')
  assert.equal(replaySpot(frames,0,1,0)?.text,'9x11 v4 pe![a j 4] : a')
})

test('Truco Elo rates completed full matches against calibrated rivals only', () => {
  const unrated = [
    match('solver', 'win', 1), match('simple', null, 2), match('helena', 'loss', 3),
    match(null, 'win', 4), { ...match('solver', 'loss', 5), source: 'local' as const, practice: true },
    { ...match('simple', 'win', 6), drill: { complete: true } as ScorebookMatch['drill'] },
  ]
  assert.equal(estimateElo(unrated), null)
  const full: ScorebookMatch = { ...match('solver', 'win', 7), source: 'local' }
  assert.deepEqual(estimateElo([...unrated, full]), estimateElo([full]))
  assert.equal(estimateElo([full])?.count, 1)
  assert.deepEqual(eloRivals.map(r => r.rating), [800, 1557, 2067, 2093, 2400])
})

test('Elo accounts for schedule, stays finite on sweeps and narrows with more games', () => {
  const win = match('simple', 'win', 1)
  const loss = match('simple', 'loss', 2)
  const strong = match('bento', 'win', 3)
  const early = estimateElo([win, loss])!
  assert.equal(estimateElo([win])!.rating, 1763)
  assert.ok(estimateElo([strong])!.rating > estimateElo([win])!.rating)
  assert.ok(estimateElo([loss])!.rating < early.rating)
  assert.deepEqual(early, estimateElo([loss, win]))
  const many = Array.from({ length: 500 }, (_, i) => match('simple', i % 2 ? 'win' : 'loss', i))
  const later = estimateElo(many)!
  // A 50% record against Nico alone still leaves substantial uncertainty.
  assert.equal(later.rating, 899)
  assert.ok(later.low < 800 && later.high > 800)
  assert.ok(later.high - later.low < early.high - early.low)
  for (const outcome of ['win', 'loss'] as const) {
    const result = estimateElo(many.map(m => ({ ...m, outcome })))!
    assert.ok(result.low >= 0 && result.low <= result.rating && result.rating <= result.high && result.high <= 3200)
  }
})

test('repeat play cannot make one matchup a precise measure of overall strength', () => {
  const games = (rival: ScorebookOpponent, wins: number) =>
    Array.from({ length: 1000 }, (_, i) => match(rival, i * 383 % 1000 < wins ? 'win' : 'loss', i))
  // Interleave results at the benchmark win rates to avoid an artificial losing streak.
  const nico = estimateElo(games('simple', 680))!
  const augusto = estimateElo(games('bento', 319))!
  assert.ok(nico.rating > augusto.rating)
  assert.ok(nico.low < augusto.rating && augusto.high > nico.rating)
  assert.notEqual(nico.suggestions[0], 'simple')
  const varied = estimateElo([...games('simple', 680).slice(340, 840),
    ...games('bento', 319).slice(340, 840).map(m => ({ ...m, id: 'b' + m.id }))])!
  assert.ok(varied.high - varied.low < nico.high - nico.low)
})

test('display bounds preserve ordering for players who seldom beat Nico', () => {
  const score = (wins: number) => estimateElo(
    Array.from({ length: 1000 }, (_, i) => match('simple', i * 383 % 1000 < wins ? 'win' : 'loss', i)))!.rating
  assert.ok(score(10) < score(100) && score(100) < score(250))
})

test('the last change compares the same model before and after only the latest rated game', () => {
  const games = Array.from({ length: 50 }, (_, i) => match(i % 3 ? 'simple' : 'lucia', i % 5 ? 'win' : 'loss', i))
  const previous = estimateElo(games)!
  assert.equal(estimateElo(games.slice(0, 1))!.change, null)
  for (const outcome of ['win', 'loss'] as const) {
    const full = [match('zeca', outcome, 52), ...games, match('simple', null, 53), match('solver', 'win', 54)]
    const result = estimateElo(full)!
    assert.deepEqual(result, estimateElo(full.reverse()))
    assert.equal(result.lastOpponent, 'zeca')
    assert.equal(result.lastOutcome, outcome)
    assert.equal(result.change, result.rating - previous.rating)
    assert.ok(outcome === 'win' ? result.change! > 0 : result.change! < 0)
  }
})

test('Elo follows recent results without changing the lifetime record or aging during a break', () => {
  const series = (improving: boolean) => Array.from({ length: 160 }, (_, i) =>
    match('zeca', ((i < 80 ? i % 4 === 0 : i % 4 !== 0) === improving) ? 'win' : 'loss', i))
  const up = series(true)
  const recent = estimateElo(up)!
  const declining = estimateElo(series(false))!
  assert.deepEqual(recent.games, declining.games)
  assert.equal(recent.games.find(g => g.opponent === 'zeca')!.wins, 80)
  assert.ok(recent.rating > declining.rating)
  assert.equal(recent.twentyAgo, estimateElo(up.slice(0, -20))!.rating)
  assert.equal(estimateElo(up.slice(0, 20))!.twentyAgo, null)
  assert.equal(estimateElo(up.slice(0, 21))!.twentyAgo, estimateElo(up.slice(0, 1))!.rating)
  assert.deepEqual(estimateElo(up.map(m => ({ ...m, updatedAt: m.updatedAt * 86400000 }))), recent)
  assert.deepEqual(estimateElo([...up, { ...match('simple', 'loss', 300), practice: true }]), recent)
})

test('tied timestamps use match ids and grading does not influence Elo', () => {
  const a = match('bento', 'win', 1)
  const b = { ...match('simple', 'loss', 2), updatedAt: a.updatedAt }
  const score = estimateElo([a,b])!
  assert.equal(score.lastOpponent, 'simple')
  assert.deepEqual(estimateElo([b,a]), score)
  const report = { version: 1 as const, release: 'test', decisions: 5, graded: 3,
    compared: 2, moves: [], performance: -15 }
  assert.deepEqual(estimateElo([{ ...a, report },b]), score)
})
