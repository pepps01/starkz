// Shared with frontend/src/lib — keep in sync until extracted into a shared package.
import { useCallback, useEffect, useRef, useState } from "react";

export interface PollState<T> {
  /** Latest result for the current key (kept while a refresh fails). */
  data: T | undefined;
  /** Error from the latest attempt, cleared by the next success. */
  error: unknown;
  /** True until the first result (or error) for the current key arrives. */
  loading: boolean;
  /** Fetch again now. */
  reload: () => void;
}

export interface PollOptions<T> {
  /** Refresh interval; 0 fetches once. */
  intervalMs?: number;
  /** Server-rendered data for this key, shown until the first fetch completes. */
  initial?: T;
  /** Changing this value refetches now but keeps showing the current data meanwhile. */
  refresh?: unknown;
}

/**
 * Fetch data for `key` and keep it fresh. A null key disables fetching and returns no
 * data. Changing the key starts over, so data never leaks from one key (e.g. one
 * signed-in user) to the next. The exchange has no push feed yet, so clients poll.
 */
export function usePoll<T>(key: string | null, fetcher: () => Promise<T>, opts: PollOptions<T> = {}): PollState<T> {
  const { intervalMs = 0, initial, refresh } = opts;
  const fetcherRef = useRef(fetcher);
  useEffect(() => {
    fetcherRef.current = fetcher;
  });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const [state, setState] = useState<{ key: string | null; data?: T; error?: unknown; done: boolean }>(() => ({
    key: initial !== undefined ? key : null,
    data: initial,
    done: initial !== undefined,
  }));

  useEffect(() => {
    if (key === null) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";
    const run = async (force: boolean) => {
      if (force || !hidden()) {
        try {
          const data = await fetcherRef.current();
          if (!cancelled) setState({ key, data, done: true });
        } catch (error) {
          if (!cancelled) setState((s) => ({ key, data: s.key === key ? s.data : undefined, error, done: true }));
        }
      }
      if (!cancelled && intervalMs > 0) timer = setTimeout(() => run(false), intervalMs);
    };
    void run(true);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [key, intervalMs, tick, refresh]);

  const current = state.key === key;
  return {
    data: current ? state.data : undefined,
    error: current ? (state.error ?? null) : null,
    loading: key !== null && !(current && state.done),
    reload,
  };
}
