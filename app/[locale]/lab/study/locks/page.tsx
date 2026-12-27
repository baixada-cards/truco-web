import { notFound } from 'next/navigation'
import OpeningLab from '../../../../../src/opening/OpeningLab'
import { openingEnabled } from '../../../../../src/server/opening-release'

export const dynamic = 'force-dynamic'

export default function OpeningPage() {
  if (!openingEnabled()) notFound()
  return <OpeningLab />
}
