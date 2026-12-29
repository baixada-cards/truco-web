// Only carry a local Scorebook coordinate. Never accept a destination URL.
export function reviewSource(search: string) {
  const params = new URLSearchParams(search)
  const id = params.get('review')
  if (!id || !/^[\w.-]{1,160}$/.test(id)) return
  const source = new URLSearchParams({ review: id })
  const target = new URLSearchParams({ match: id })
  const review = params.get('fromReview') === '1'
  if (review) {
    source.set('fromReview', '1')
    target.set('review', '1')
  }
  for (const key of review ? ['hand', 'move'] : ['frame']) {
    const value = params.get(key)
    if (!value || !/^\d{1,8}$/.test(value) || (review && !Number(value))) return
    source.set(key, value)
    target.set(key, value)
  }
  return { review, query: source.toString(), hash: target.toString() }
}
