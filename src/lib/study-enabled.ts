// Route availability is runtime/server-side. Product links are a separate
// build-time choice so stealth can be reachable without advertising itself.
export const STUDY_LAB_LINKS_ENABLED = process.env.NEXT_PUBLIC_STUDY_LAB_LINKS !== undefined
  ? process.env.NEXT_PUBLIC_STUDY_LAB_LINKS === 'true'
  : process.env.NODE_ENV !== 'production'
