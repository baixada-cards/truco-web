// One instance per action request. Only forward known numeric durations, never
// upstream descriptions, identifiers or arbitrary response headers.
export class MoveTiming {
  private readonly started = performance.now()
  private readonly metrics: string[] = []

  recordEngine(identityMs: number, fetchMs: number, readMs: number, upstream: string | null) {
    this.metrics.push(
      `identity;dur=${identityMs.toFixed(3)}`,
      `upstream;dur=${fetchMs.toFixed(3)}`,
      `read;dur=${readMs.toFixed(3)}`,
    )
    for (const part of upstream?.split(',') ?? []) {
      const metric = part.trim()
      if (/^(rust|load|rules|bot|finish);dur=\d{1,12}(?:\.\d{1,3})?$/.test(metric)) {
        this.metrics.push(metric)
      }
    }
  }

  header() {
    return [`web;dur=${(performance.now() - this.started).toFixed(3)}`, ...this.metrics].join(', ')
  }
}
