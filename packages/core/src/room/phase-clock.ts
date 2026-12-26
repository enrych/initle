/** Room timer lengths for one reduce call. The test time scale divides every timer; it is 1 in production. */
export type PhaseClock = {
  /** `ms` of room time, as it runs under the test time scale. */
  length(ms: number): number;
  /** The moment `ms` of room time after `from`. */
  after(from: number, ms: number): number;
};

/**
 * `timeScale` comes only from the Worker's TEST_TIME_SCALE, never from a client. Anything but a finite number of at
 * least 1 means real time.
 */
export function phaseClock(timeScale: number | undefined): PhaseClock {
  const scale = timeScale !== undefined && Number.isFinite(timeScale) && timeScale >= 1 ? timeScale : 1;
  const length = (ms: number) => Math.round(ms / scale);
  return { length, after: (from, ms) => from + length(ms) };
}
