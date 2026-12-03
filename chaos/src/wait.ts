// Waits on a condition, never on a fixed sleep (PRD-10 risks): polls until `probe` returns a
// value, or fails at the deadline naming what it was waiting for and the last thing it saw.

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function waitFor<T>(
  what: string,
  probe: () => T | undefined | Promise<T | undefined>,
  options: { timeoutMs: number; intervalMs?: number; now?: () => number } = { timeoutMs: 60_000 },
): Promise<T> {
  const now = options.now ?? Date.now;
  const deadline = now() + options.timeoutMs;
  let last: string | null = null;
  for (;;) {
    try {
      const value = await probe();
      if (value !== undefined) return value;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    if (now() >= deadline) {
      throw new Error(
        `timed out after ${options.timeoutMs} ms waiting for ${what}` +
          (last ? ` (last error: ${last})` : ''),
      );
    }
    await sleep(options.intervalMs ?? 500);
  }
}
