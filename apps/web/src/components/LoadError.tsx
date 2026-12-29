import type { UseQueryResult } from '@tanstack/react-query';
import { isUnreachable } from '@workberry/api-client';
import clsx from 'clsx';
import { errorMessage } from './Toast';

/**
 * Says what could not be loaded and offers another try; renders nothing when all is well.
 * Over data that is already on screen, a lost connection is left to the notice in the shell.
 */
export function LoadError({ query, what, className }: { query: Pick<UseQueryResult, 'data' | 'error' | 'isFetching' | 'refetch'>; what: string; className?: string }) {
  if (!query.error || (query.data !== undefined && isUnreachable(query.error))) return null;
  return (
    <div role="alert" className={clsx('flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800', className)}>
      <span className="min-w-0">
        Could not load {what}. {errorMessage(query.error)}
      </span>
      <button type="button" className="btn btn-sm" onClick={() => void query.refetch()} disabled={query.isFetching}>
        Try again
      </button>
    </div>
  );
}
