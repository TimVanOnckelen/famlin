// An expected failure with a client-facing code; `code` is also the i18n key.
// Never 401: clients sign out on it.
export class PersonalImmichError extends Error {
  constructor(
    public status: number,
    public code: string,
    public extra: Record<string, unknown> = {}
  ) {
    super(code)
    this.name = 'PersonalImmichError'
  }
}
