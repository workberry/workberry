/**
 * Unsaved typing, kept outside the components that show it. A half-written comment or log entry
 * then survives its form being unmounted: a tab switch, a list refresh, a ticket changing group.
 */
import { useCallback, useSyncExternalStore } from 'react';

const drafts = new Map<string, unknown>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** `undefined` discards the draft. */
export function setDraft(key: string, value: unknown): void {
  if (value === undefined) drafts.delete(key);
  else drafts.set(key, value);
  emit();
}

/** Changes every draft whose key starts with `prefix`. */
export function updateDrafts<T>(prefix: string, change: (draft: T) => T): void {
  for (const [key, value] of drafts) if (key.startsWith(prefix)) drafts.set(key, change(value as T));
  emit();
}

/** Another person or team is working here now. */
export function clearDrafts(): void {
  drafts.clear();
  emit();
}

export function useDraft<T>(key: string): [T | undefined, (value: T | undefined) => void] {
  const draft = useSyncExternalStore(subscribe, () => drafts.get(key) as T | undefined);
  const set = useCallback((value: T | undefined) => setDraft(key, value), [key]);
  return [draft, set];
}

export const logDraftKey = (issueKey: string) => `log:${issueKey}`;
export const editDraftKey = (worklogId: string) => `edit:${worklogId}`;
/** Apart from `log:`, so that picking another day does not move these to it. */
export const fillDraftKey = (date: string, issueKey: string) => `fill:${date}:${issueKey}`;
export const commentDraftKey = (issueKey: string) => `comment:${issueKey}`;
