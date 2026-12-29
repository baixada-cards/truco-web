import assert from 'node:assert/strict'
import { test } from 'node:test'
import { replayDeal } from './replay-spot.ts'
import { playbackFrames, replayHands } from './replay.ts'
import type { Frame, ReplayPlay } from './scorebook.ts'

const own = [{rank:'4',suit:'DIAMONDS'}, {rank:'7',suit:'SPADES'}, {rank:'J',suit:'CLUBS'}]
const start: Frame = {score:{0:3,1:2}, inProgress:true, rounds:[], remaining:own,
  turnup:{rank:'6',suit:'SPADES'}, stake:1}
const up = (player:0|1, rank:string):ReplayPlay => ({player,visibility:'up',card:{rank,suit:'HEARTS'}})
const review = (saved:Frame[], hero:0|1=0) => {
  const frames = playbackFrames(saved, hero)
  return replayDeal(frames, replayHands(frames)[0], hero)
}

test('legacy offers use the next rung and keep an immediate counter separate from acceptance', () => {
  const saved: Frame[] = [start,
    {...start,action:'raise',stake:3,pendingRaise:6,raisedBy:1},
    {...start,action:'fold',stake:3,score:{0:3,1:5},inProgress:false}]
  assert.deepEqual(review(saved), {
    score:[3,2], dealer:1, hero:0, tc:2, vira:'6', cards:[[0,4,10],[]], after:0,
    choices:[{history:[],code:27,action:'raise'},{history:[27,28],code:32,action:'fold'}]
  })
  const bad = [...saved]
  bad[1] = {...bad[1],pendingRaise:9}
  assert.deepEqual(review(bad)?.choices, [{history:[],code:27,action:'raise'}])
})

test('the first card proves an unrecorded automatic acceptance', () => {
  const saved: Frame[] = [start, {...start, action:'raise', stake:3},
    {...start,action:'play_face_up',stake:3,remaining:own.slice(1),rounds:[[{player:0,visibility:'up',card:own[0]}]]}]
  assert.deepEqual(review(saved)?.choices, [
    {history:[],code:27,action:'raise'}, {history:[27,31],code:0,action:'play_face_up'}
  ])
  assert.deepEqual(review(saved.slice(0,2))?.choices, [{history:[],code:27,action:'raise'}])
})

test('a hidden opponent play stays unknown even when the final frame reveals the card', () => {
  const first:ReplayPlay[] = [{player:0,visibility:'up',card:own[0]},up(1,'Q')]
  const second:ReplayPlay[] = [{player:1,visibility:'down',card:{rank:'3',suit:'CLUBS'}}]
  const saved:Frame[] = [start,
    {...start,action:'play_face_up',remaining:own.slice(1),rounds:[first,second]},
    {...start,action:'play_face_down',remaining:own.slice(2),rounds:[first,[...second,{player:0,visibility:'down'}]]},
    {...start,action:'concede_hand',remaining:own.slice(2),rounds:[first,[...second,{player:0,visibility:'down'}]],
      inProgress:false,score:{0:3,1:3}}]
  const result = review(saved)!
  assert.deepEqual(result.choices, [
    {history:[],code:0,action:'play_face_up'}, {history:[0,3,26],code:23,action:'play_face_down'}
  ])
  assert.deepEqual(result.cards, [[0,4,10],[]])
  second[0].card = {rank:'7',suit:'CLUBS'}
  assert.deepEqual(review(saved), result)
})

test('the original hand can come from three shown cards or from a partial remaining hand', () => {
  const first:ReplayPlay[] = [up(1,'4'),up(0,'Q')]
  const second:ReplayPlay[] = [up(0,'5'),up(1,'K')]
  const third:ReplayPlay[] = [up(1,'2'),up(0,'3')]
  const base:Frame = {...start, remaining:undefined, rounds:[[first[0]]]}
  const saved: Frame[] = [base,
    {...base,action:'play_face_up',rounds:[first,[second[0]]]},
    {...base,action:'play_face_up',rounds:[first,second,[third[0]]]},
    {...base,action:'play_face_up',rounds:[first,second,third],inProgress:false}]
  const result = review(saved)!
  assert.equal(result.dealer,0)
  assert.deepEqual(result.cards,[[],[1,3,8]])
  assert.deepEqual(result.choices.map(c=>c.history),[[0],[0,3],[0,3,1,5,7]])
  assert.equal(review(saved.slice(0,3)),undefined)
  saved[2] = {...saved[2],remaining:[third[1].card!]}
  assert.deepEqual(review(saved.slice(0,3))?.cards,result.cards)
})

test('an unresolved own discard ends the verified prefix, unless the other own cards identify it', () => {
  const first:ReplayPlay[] = [up(1,'5'),{player:0,visibility:'up',card:own[0]}]
  const second:ReplayPlay[] = [up(1,'J'),{player:0,visibility:'down'}]
  const base:Frame = {...start,rounds:[[first[0]]]}
  const saved:Frame[] = [base,
    {...base,action:'play_face_up',remaining:undefined,rounds:[first,[second[0]]]},
    {...base,action:'play_face_down',remaining:undefined,rounds:[first,second],inProgress:false}]
  assert.deepEqual(review(saved)?.choices, [{history:[1],code:0,action:'play_face_up'}])
  saved[2] = {...saved[2],remaining:[own[2]]}
  assert.deepEqual(review(saved)?.choices.at(-1), {history:[1,0,4],code:23,action:'play_face_down'})
  saved[2] = {...saved[2],remaining:undefined,rounds:[first,[second[0],{...second[1],card:own[1]}]]}
  assert.deepEqual(review(saved)?.choices.at(-1), {history:[1,0,4],code:23,action:'play_face_down'})
})

test('a pinned viewer draft can recover an eleven decision without disclosing a rival draft', () => {
  const gate:Frame = {...start, dealer:0, score:{0:11,1:9},remaining:undefined,
    study:{text:'9x11 v6 pe![7s j 4] mao![7c q 2]',vira:'6',dealer:0,score:[11,9],openingOnly:true}}
  assert.deepEqual(review([gate,{...gate,action:'fold_eleven',inProgress:false}]),{
    score:[11,9],dealer:0,hero:0,vira:'6',tc:2,cards:[[],[0,4,10]],after:0,
    choices:[{history:[],code:34,action:'fold_eleven'}]
  })
})

test('a deferred opponent decision at eleven precedes the first graded lead', () => {
  const gate:Frame = {...start, dealer:1, score:{0:7,1:11}, currentPlayer:1}
  const accept:Frame = {...gate, stake:3, currentPlayer:0}
  const lead:Frame = {...accept, action:'play_face_up', remaining:own.slice(1), rounds:[[up(0,'4')]]}
  assert.deepEqual(review([gate,accept,lead])?.choices,[{history:[33],code:0,action:'play_face_up'}])
  const together:Frame = {...accept,currentPlayer:0,dealer:0,rounds:[[up(1,'6')]]}
  assert.deepEqual(playbackFrames([{...gate,dealer:0},together],0).map(f=>f.reply),[undefined,'accept_eleven',undefined])
  const pass:Frame = {...gate,score:{0:8,1:11},inProgress:false}
  assert.equal(playbackFrames([gate,pass],0).at(-1)?.reply,'fold_eleven')
})
