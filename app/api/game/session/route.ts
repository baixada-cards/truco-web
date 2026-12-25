import { randomInt } from 'node:crypto'
import { isDrill, sampleHand } from '../../../../src/lib/practice-drill.ts'
import { NextResponse } from 'next/server.js'

import { isLlmBotKind, validateLlmBotSelection } from '../../../../src/lib/live-bot-selection.ts'
import { defaultOpening, isPracticeOpening } from '../../../../src/lib/practice-openings.ts'
import type { BotKind } from '../../../../src/lib/session-api.ts'
import {
  resolveAnonymousSubject,
  setAnonymousSubjectCookie,
  withAnonymousSubjectHeader,
} from '../../../../src/server/anonymous-subject.ts'
import { jsonEngineRequest } from '../../../../src/server/engine-service.ts'
import { loadSessionPayload } from '../../../../src/server/game-session.ts'
import { engineErrorResponse } from '../../../../src/server/route-error.ts'

type LlmProviderCatalogResponse = {
  provider: 'openai' | 'anthropic' | 'openrouter'
  enabled: boolean
  default_model?: string | null
  models: Array<{ id: string }>
  note?: string | null
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      humanPlayer?: 0 | 1
      startingDealer?: 0 | 1
      practiceOpening?: unknown
      drill?: unknown
      botKind?: BotKind
      botProfile?: 'conservative' | 'balanced' | 'aggressive' | 'tricky'
      botModel?: string
      // Bring-your-own-key: forwarded to the engine as `api_key`. Never logged
      // here; it transits to the engine in plaintext.
      apiKey?: string
      seed?: number
      requestId?: string
      replaceMatchId?: string
    }
    const anonymousSubject = resolveAnonymousSubject(request)
    const humanPlayer = body.humanPlayer === 1 ? 1 : 0
    const startingDealer =
      body.startingDealer === 0 || body.startingDealer === 1
        ? body.startingDealer
        : Math.random() < 0.5
          ? 0
          : 1

    if (isLlmBotKind(body.botKind)) {
      const providers = await jsonEngineRequest<LlmProviderCatalogResponse[]>('/engine/llm-providers')
      const validationIssue = validateLlmBotSelection({
        botKind: body.botKind,
        botModel: body.botModel,
        providers,
      })

      if (validationIssue) {
        return NextResponse.json(
          {
            code: validationIssue.code,
            message: validationIssue.message,
            details: {
              provider: body.botKind,
              requested_model: body.botModel ?? null,
            },
          },
          { status: validationIssue.status },
        )
      }
    }

    // Never forward arbitrary scores. Older clients and competitive Vega
    // games omit the Practice choice and still start tied at ten.
    const startingScore = { '0': 0, '1': 0 }
    if (body.botKind === 'solver') {
      const { practiceOpening = defaultOpening } = body
      if (!isPracticeOpening(practiceOpening)) {
        return NextResponse.json({ code: 'INVALID_START_REQUEST', message: 'Unsupported Practice score' }, { status: 400 })
      }
      const [you, vega] = practiceOpening.split('x').map(Number)
      startingScore[humanPlayer] = you
      startingScore[humanPlayer === 0 ? 1 : 0] = vega
    }

    const { drill } = body
    if (drill !== undefined && (body.botKind !== 'solver' || !isDrill(drill) ||
      drill.dealer !== body.startingDealer || !isPracticeOpening(body.practiceOpening))) {
      return NextResponse.json({ code: 'INVALID_START_REQUEST', message: 'Invalid drill' }, { status: 400 })
    }
    const created = await jsonEngineRequest<{
      match_id: string
      human_player: 0 | 1
      bot_player: 0 | 1
      state: unknown
      public_view: { hand: unknown; winner: 0 | 1 | null }
    }>(drill ? '/bot-matches/seeded' : '/bot-matches', {
      method: 'POST',
      json: {
        ...(drill ? {
          dealer: drill.dealer, vira_rank: drill.vira, hero_hand: sampleHand(drill, randomInt),
          villain_hand: null, history: [],
        } : { starting_dealer: startingDealer, start_hand: true, seed: body.seed }),
        score: startingScore,
        human_player: humanPlayer,
        bot_kind: body.botKind,
        bot_profile: body.botProfile,
        bot_model: body.botModel,
        api_key: body.apiKey,
        owner_subject: anonymousSubject.subject,
        request_id: body.requestId,
        replace_match_id: body.replaceMatchId,
      },
    })

    // The previous engine release ignores start_hand. Its create response
    // contains no hand, so only then do we use the legacy separate deal.
    if (!drill && created.public_view.hand === null && created.public_view.winner === null) {
      await jsonEngineRequest(`/matches/${created.match_id}/start-hand/random`, {
        method: 'POST',
        headers: withAnonymousSubjectHeader(undefined, anonymousSubject.subject),
      })
    }

    const response = NextResponse.json(
      await loadSessionPayload(
        created.match_id,
        { ownerSubject: anonymousSubject.subject },
      ),
    )
    setAnonymousSubjectCookie(response, anonymousSubject.subject)
    return response
  } catch (error) {
    return engineErrorResponse(error, 'Failed to create session')
  }
}
