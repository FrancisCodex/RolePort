import { useRef } from "react";

/*
 * Guards an AI action against running twice: a double click, Ctrl+Enter or a second dropped file
 * before React has re-rendered the button as disabled. `pending` state lags a render behind, so
 * a ref decides. Each start is a billed request on a hosted provider.
 */
export function useOneAtATime() {
  const running = useRef(false);
  return {
    /** Runs `fn` unless a run is already going; a call while busy is ignored (resolves undefined). */
    async run<T>(fn: () => Promise<T>): Promise<T | undefined> {
      if (running.current) return undefined;
      running.current = true;
      try {
        return await fn();
      } finally {
        running.current = false;
      }
    },
    /** Whether a run is going right now. */
    get busy() {
      return running.current;
    },
  };
}
