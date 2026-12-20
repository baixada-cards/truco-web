import { NextResponse } from 'next/server.js'

import { requireAnonymousSubject } from '../../../../../../src/server/anonymous-subject.ts'
import { mutateSession } from '../../../../../../src/server/game-session.ts'
import { engineErrorResponse } from '../../../../../../src/server/route-error.ts'

export async function POST(
  request: Request,
  { params }: { params: Promise<{ matchId: string }> },
) {
  try {
    const ownerSubject = requireAnonymousSubject(request)
    const { matchId } = await params

    const body = await request.json().catch(() => null)
    const save = typeof body?.checkpoint === 'string' && body.checkpoint.length <= 65536
      ? { checkpoint: body.checkpoint } : undefined
    return NextResponse.json(await mutateSession(matchId, ownerSubject, 'resume', save))
  } catch (error) {
    return engineErrorResponse(error, 'Failed to resume session')
  }
}
