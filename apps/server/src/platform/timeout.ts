// A time limit on work that can't be aborted, such as a D1 query: the caller stops waiting, the work runs on.

export class TimeoutError extends Error {
  constructor(what: string, ms: number) {
    super(`${what} took longer than ${ms} ms`);
    this.name = "TimeoutError";
  }
}

/** What `work` gives, or a TimeoutError once `ms` have passed without it. */
export async function withTimeout<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(what, ms)), ms);
  });
  try {
    return await Promise.race([work, timedOut]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
