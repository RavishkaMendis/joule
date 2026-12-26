// Every network call goes through here. A bare `fetch` on a phone with one
// bar can hang for minutes with a spinner on screen and no way out.

export class TimeoutError extends Error {
  constructor(public readonly timeoutMs: number) {
    super(`Timed out after ${Math.round(timeoutMs / 1000)}s`);
    this.name = 'TimeoutError';
  }
}

/** By what the person is waiting for: a lookup should feel instant, a photo estimate is known to be slow. */
export const TIMEOUT_MS = { lookup: 15_000, ai: 90_000 } as const;

/**
 * `fetchImpl` stays injectable (tests). The timer also covers reading the
 * body when `read` is given — a server can send headers and then stall.
 */
export async function fetchWithTimeout<T = Response>(
  url: string,
  init: RequestInit | undefined,
  timeoutMs: number,
  opts: { fetchImpl?: typeof fetch; read?: (res: Response) => Promise<T> } = {}
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new TimeoutError(timeoutMs));
      controller.abort();
    }, timeoutMs);
  });
  const work = (async () => {
    const res = await (opts.fetchImpl ?? fetch)(url, { ...init, signal: controller.signal });
    return opts.read ? opts.read(res) : (res as unknown as T);
  })();
  // If the timeout wins, `work` later rejects with AbortError; swallow it.
  work.catch(() => undefined);
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
