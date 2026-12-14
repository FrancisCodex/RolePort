/*
 * Two requests for the same AI work at once (two tabs, a retry while the first is still going,
 * an AI agent working alongside the open page) would each pay for the same answer. While one is
 * running, the same work joins it and gets its result instead of asking the model again.
 *
 * Per process on the server, per tab in Lite. Keys name the user and the item.
 */
const running = new Map<string, Promise<unknown>>();

export function onePerItem<T>(key: string, run: () => Promise<T>): Promise<T> {
  const existing = running.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const started = run().finally(() => running.delete(key));
  running.set(key, started);
  return started;
}
