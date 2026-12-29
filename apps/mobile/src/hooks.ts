import type { PunchKind } from '@workberry/core/workday';
import { useCallback, useEffect, useState } from 'react';
import { Linking } from 'react-native';
import { usePunch } from './api';

/** Pull to refresh. The spinner belongs to the person's own pull, never to a refresh in the background. */
export function usePull(refresh: () => Promise<unknown>): { refreshing: boolean; onRefresh: () => void } {
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = () => {
    setRefreshing(true);
    void refresh().finally(() => setRefreshing(false));
  };
  return { refreshing, onRefresh };
}

/** The current time, kept fresh while a screen is open. */
export function useNow(intervalMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const handle = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(handle);
  }, [intervalMs]);
  return now;
}

/** What was typed, once the typing pauses, so not every letter is a question to Jira. */
export function usePaused(text: string, ms = 350): string {
  const [paused, setPaused] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setPaused(text), ms);
    return () => clearTimeout(timer);
  }, [text, ms]);
  return paused;
}

/**
 * Notes a punch and opens the time clock, where it is made. Without a `clockUrl` it was made
 * already, at `time`, or the team has no such page.
 */
export function usePunchNow(): { punch: (clockUrl: string | null, kind: PunchKind, time?: string) => void; isPending: boolean; error: Error | null } {
  const { mutate, isPending, error } = usePunch();
  const punch = useCallback(
    (clockUrl: string | null, kind: PunchKind, time?: string) => {
      mutate({ kind, ...(time ? { time } : {}) });
      if (clockUrl) void Linking.openURL(clockUrl).catch(() => undefined);
    },
    [mutate],
  );
  return { punch, isPending, error };
}
