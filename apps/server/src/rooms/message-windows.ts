// Messages counted per key in fixed windows, in the Room's memory: one Durable Object sees every message of its room,
// so it needs no shared counter. Hibernation, which clears the counts, only follows a quiet spell.

export class MessageWindows {
  private windows = new Map<string, { start: number; count: number }>();

  constructor(
    private readonly windowMs: number,
  ) {}

  /** Counts one message for `key` at `now`: how many it has sent in the current window, this one included. */
  count(key: string, now: number): number {
    let window = this.windows.get(key);
    if (!window || now - window.start >= this.windowMs) this.windows.set(key, (window = { start: now, count: 0 }));
    return ++window.count;
  }

  forget(key: string): void {
    this.windows.delete(key);
  }
}
