// Work a message started that something later must wait for: a round's end waits for every entry still being checked,
// so an entry received in time is never lost to a slow check.

export class InFlightWork {
  private running = new Set<Promise<void>>();

  /** Runs `work`, tracked until it settles. */
  async track(work: Promise<void>): Promise<void> {
    this.running.add(work);
    try {
      await work;
    } finally {
      this.running.delete(work);
    }
  }

  /** Settles once every tracked work has, failed ones included. */
  async drain(): Promise<void> {
    await Promise.allSettled([...this.running]);
  }
}
