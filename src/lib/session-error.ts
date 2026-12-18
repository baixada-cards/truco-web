export class SessionRequestError extends Error {
  code?: string
  status?: number
  details?: Record<string, unknown>

  constructor(
    message: string,
    code?: string,
    status?: number,
    details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'SessionRequestError'
    this.code = code
    this.status = status
    this.details = details
  }
}
