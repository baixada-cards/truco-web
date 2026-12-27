import { Suspense } from 'react'
import { notFound } from 'next/navigation'

import { openingEnabled } from '../../../../src/server/opening-release'
import StudyLab from '../../../../src/StudyLab'
import {
  studyLabRouteEnabled,
  studyManifestUrl,
} from '../../../../src/server/study-lab-config'

export const dynamic = 'force-dynamic'

export default function StudyPage() {
  if (!studyLabRouteEnabled()) {
    notFound()
  }

  return (
    <Suspense fallback={null}>
      <StudyLab openingLocks={openingEnabled()} manifestUrl={studyManifestUrl()} />
    </Suspense>
  )
}
