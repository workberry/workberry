/**
 * "Move to…" for one or many tickets. Pick a target, preview the route each ticket would
 * take (read-only), then execute hop by hop and show per-ticket results.
 */
import type { PathStep, TransitionPlan, TransitionResult } from '@workberry/api-client';
import clsx from 'clsx';
import { ArrowRight, CheckCircle2, CircleAlert, CircleDashed, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useExecuteTransitions, usePlanTransitions, useStatuses } from '../api';
import { LoadError } from './LoadError';
import { errorMessage } from './Toast';

/** What became of one ticket: moved (perhaps not all the way), or left alone and why. */
export interface MoveOutcome {
  key: string;
  /** `there`: it already had the target status. `skipped`: no known route, so nothing was tried. */
  kind: 'moved' | 'there' | 'skipped' | 'failed';
  result?: TransitionResult;
  note?: string | null;
}

function outcomesOf(plans: TransitionPlan[], results: TransitionResult[]): MoveOutcome[] {
  const byKey = new Map(results.map((r) => [r.key, r]));
  return plans.map((p): MoveOutcome => {
    const result = byKey.get(p.key);
    if (result) return { key: p.key, kind: !result.ok ? 'failed' : result.hops.length ? 'moved' : 'there', result };
    return { key: p.key, kind: p.status === 'already' ? 'there' : 'skipped', note: p.note };
  });
}

/** `issueKeys` must not change while the dialog is open. */
export function MoveDialog({ issueKeys, onClose, onDone }: { issueKeys: string[]; onClose: () => void; onDone?: (outcomes: MoveOutcome[]) => void }) {
  const statuses = useStatuses(issueKeys);
  const plan = usePlanTransitions();
  const execute = useExecuteTransitions();
  const [target, setTarget] = useState('');
  const [preview, setPreview] = useState<TransitionPlan[] | null>(null);
  const [outcomes, setOutcomes] = useState<MoveOutcome[] | null>(null);
  const busy = execute.isPending;

  // Tickets are on the move: leaving now would hide what happened to them.
  const close = () => {
    if (!busy) onClose();
  };

  // Escape belongs to the topmost layer, so it must not reach the page and close what is behind.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      if (!busy) onClose();
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  }, [busy, onClose]);

  const runPreview = (status: string) => {
    setTarget(status);
    setPreview(null);
    setOutcomes(null);
    if (!status) return;
    plan.mutate({ keys: issueKeys, target: status }, { onSuccess: setPreview });
  };

  const ready = preview?.filter((p) => p.status === 'ready') ?? [];
  const runExecute = () => {
    if (!preview) return;
    const keys = ready.map((p) => p.key);
    execute.mutate(
      { keys, target },
      {
        onSuccess: (results) => {
          const all = outcomesOf(preview, results);
          setOutcomes(all);
          onDone?.(all);
        },
      },
    );
  };

  const many = issueKeys.length > 1;
  const count = (kind: MoveOutcome['kind']) => outcomes?.filter((o) => o.kind === kind).length ?? 0;

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-slate-900/30 p-4 sm:pt-[8vh]" onClick={close} role="presentation">
      <div className="card w-full max-w-2xl p-5" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Move tickets">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold">
              Move {many ? `${issueKeys.length} tickets` : issueKeys[0]}
            </h2>
            <p className="text-sm text-slate-500">
              Pick the status to reach. Routes of up to three hops are planned from the workflow Workberry has seen; nothing moves until you confirm.
            </p>
          </div>
          <button type="button" onClick={close} disabled={busy} className="btn btn-ghost btn-sm" title="Close (Esc)">
            <X className="h-4 w-4" />
          </button>
        </div>

        <label className="mt-4 block text-sm">
          <span className="label">Move to</span>
          <select className="input mt-1 w-full sm:w-64" value={target} onChange={(e) => runPreview(e.target.value)} disabled={!statuses.data || busy} autoFocus>
            <option value="">{statuses.isPending ? 'Loading statuses…' : 'Choose a status…'}</option>
            {statuses.data?.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>

        <LoadError query={statuses} what="the statuses" className="mt-4" />
        {plan.isPending && <p className="mt-4 text-sm text-slate-500">Reading transitions from Jira…</p>}
        {plan.isError && <p className="mt-4 text-sm text-rose-700">Could not plan: {errorMessage(plan.error)}</p>}

        {preview && !outcomes && (
          <div className="mt-4">
            <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
              {preview.map((p) => (
                <li key={p.key} className="flex items-start gap-3 px-3 py-2 text-sm">
                  <PlanIcon status={p.status} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <span className="font-medium whitespace-nowrap text-slate-800">{p.key}</span>
                      <span className="truncate text-slate-500">{p.summary}</span>
                    </div>
                    {p.status === 'already' && <p className="text-xs text-slate-500">Already {p.target}</p>}
                    {p.status === 'ready' && <Route from={p.from} path={p.path} />}
                    {p.status === 'unknown' && <p className="text-xs text-amber-700">{p.note}</p>}
                  </div>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" className="btn btn-primary" onClick={runExecute} disabled={ready.length === 0 || busy}>
                {busy ? 'Moving…' : `Move ${ready.length} ticket${ready.length === 1 ? '' : 's'} to ${target}`}
              </button>
              <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
                Cancel
              </button>
              {preview.length !== ready.length && (
                <span className="text-xs text-slate-500">{preview.length - ready.length} skipped (already there or no route)</span>
              )}
            </div>
            {execute.isError && <p className="mt-2 text-sm text-rose-700">Could not move: {errorMessage(execute.error)}</p>}
          </div>
        )}

        {outcomes && (
          <div className="mt-4">
            <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
              {outcomes.map((o) => (
                <li key={o.key} className="flex items-start gap-3 px-3 py-2 text-sm">
                  <OutcomeIcon kind={o.kind} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <span className="font-medium whitespace-nowrap text-slate-800">{o.key}</span>
                      <span className={clsx('text-xs', OUTCOME_TONE[o.kind])}>
                        {o.kind === 'moved' && `now ${o.result?.to}`}
                        {o.kind === 'there' && `already ${target}, nothing to do`}
                        {o.kind === 'skipped' && 'not moved'}
                        {o.kind === 'failed' && `stopped at ${o.result?.to}`}
                      </span>
                    </div>
                    {o.result && o.result.hops.length > 0 && <Route from={o.result.from} path={o.result.hops} />}
                    {o.result?.error && <p className="text-xs text-rose-700">{o.result.error}</p>}
                    {o.kind === 'skipped' && <p className="text-xs text-amber-700">{o.note ?? `No route to ${target} is known`}</p>}
                  </div>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex items-center gap-3">
              <button type="button" className="btn btn-primary" onClick={onClose}>
                Done
              </button>
              <span className="text-xs text-slate-500">
                {[
                  `${count('moved')} of ${outcomes.length} moved`,
                  count('there') > 0 && `${count('there')} already there`,
                  count('skipped') > 0 && `${count('skipped')} skipped`,
                  count('failed') > 0 && `${count('failed')} failed`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function PlanIcon({ status }: { status: TransitionPlan['status'] }) {
  if (status === 'ready') return <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />;
  if (status === 'already') return <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />;
  return <CircleDashed className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />;
}

const OUTCOME_TONE: Record<MoveOutcome['kind'], string> = {
  moved: 'text-emerald-700',
  there: 'text-slate-500',
  skipped: 'text-amber-700',
  failed: 'text-rose-700',
};

function OutcomeIcon({ kind }: { kind: MoveOutcome['kind'] }) {
  if (kind === 'failed') return <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />;
  if (kind === 'skipped') return <CircleDashed className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />;
  return <CheckCircle2 className={clsx('mt-0.5 h-4 w-4 shrink-0', kind === 'moved' ? 'text-emerald-600' : 'text-slate-400')} />;
}

/** The statuses a ticket passes through, first to last. */
export function Route({ from, path }: { from: string; path: PathStep[] }) {
  return (
    <p className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-slate-600">
      <span className="badge bg-slate-100 text-slate-700">{from}</span>
      {path.map((step) => (
        <span key={`${step.from}-${step.to}`} className="inline-flex items-center gap-1">
          <ArrowRight className="h-3 w-3 text-slate-400" />
          <span className="badge bg-indigo-50 text-indigo-800" title={`Transition “${step.transitionName}”`}>
            {step.to}
          </span>
        </span>
      ))}
      {path.length > 1 && <span className="ml-1 text-slate-400">{path.length} hops</span>}
    </p>
  );
}
