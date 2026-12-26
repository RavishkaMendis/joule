// An error whose message was written for the person using the app. Anything
// else (a database or system error) must not be shown to them as is.

export class UserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UserError';
  }
}

export function problemMessage(error: unknown, fallback: string): string {
  return error instanceof UserError ? error.message : fallback;
}
