import { NextResponse } from 'next/server.js'

import { requireAnonymousSubject } from '../../../../../../src/server/anonymous-subject'
import { mutateSession } from '../../../../../../src/server/game-session'
import { engineErrorResponse } from '../../../../../../src/server/route-error'

export async function POST(
  request: Request,
  { params }: { params: Promise<{ matchId: string }> },
) {
  const { matchId } = await params

  try {
    const ownerSubject = requireAnonymousSubject(request)
    await request.json().catch(() => ({}))

    return NextResponse.json(await mutateSession(matchId, ownerSubject, 'bot-turns'))
  } catch (error) {
    return engineErrorResponse(error, 'Failed to advance bot turns')
  }
}
