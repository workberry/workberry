import { endOfWork, formatDateLabel, formatDuration, isValidDate, isValidTime, parseDuration, suggestedStart } from '@workberry/core/time';
import clsx from 'clsx';
import { useEffect, useMemo, useRef, type FormEvent } from 'react';
import { useDraft } from '../lib/drafts';
import { useTick } from '../lib/hooks';

export interface LogFormValues {
  duration: string;
  date: string;
  /** `null` until a start is typed: the form then offers one that follows the clock and the duration. */
  time: string | null;
  comment: string;
}

export type LogEntry = LogFormValues & { time: string };

/**
 * Shows `initial` until something is typed; from then on the draft under `draftKey` is the form.
 * Render it with `key={draftKey}` so that another entry gets its own form.
 */
export function LogForm({
  draftKey,
  initial,
  today,
  timeZone,
  submitLabel,
  busy,
  autoFocus,
  repeat,
  onSubmit,
  onCancel,
}: {
  draftKey: string;
  initial: LogFormValues;
  /** The team's today: the latest day work can be logged on. */
  today: string;
  /** The team's zone, which every time here is in. */
  timeZone: string;
  submitLabel: string;
  busy: boolean;
  autoFocus?: boolean | undefined;
  /** The form stays open for another entry on the same day after a save. */
  repeat?: boolean | undefined;
  /** Resolves true when the entry was saved. */
  onSubmit: (entry: LogEntry, seconds: number) => Promise<boolean>;
  onCancel?: (() => void) | undefined;
}) {
  const [draft, setDraft] = useDraft<LogFormValues>(draftKey);
  const values = draft ?? initial;
  const durationRef = useRef<HTMLInputElement>(null);
  /** Set at once, where `busy` waits for the next render: a second Enter must not save twice. */
  const saving = useRef(false);
  const now = useTick();

  useEffect(() => {
    if (autoFocus) durationRef.current?.focus();
  }, [autoFocus]);

  const parsed = useMemo(() => {
    if (!values.duration.trim()) return { ok: false as const, hint: 'e.g. 2h, 1h 30m, 45m, 1.5' };
    try {
      const seconds = parseDuration(values.duration);
      return { ok: true as const, seconds, hint: `= ${formatDuration(seconds)}` };
    } catch (error) {
      return { ok: false as const, hint: error instanceof Error ? error.message : 'Invalid duration' };
    }
  }, [values.duration]);

  // An entry that already sits in the future (made in Jira) may keep its date.
  const future = values.date > (initial.date > today ? initial.date : today);

  const seconds = parsed.ok ? parsed.seconds : 0;
  const time = values.time ?? suggestedStart(values.date, seconds, timeZone, new Date(now));
  const end = parsed.ok && isValidTime(time) ? endOfWork(time, seconds) : null;

  const update = (patch: Partial<LogFormValues>) => setDraft({ ...values, ...patch });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!parsed.ok || busy || future || saving.current) return;
    saving.current = true;
    const saved = await onSubmit({ ...values, time }, parsed.seconds).finally(() => {
      saving.current = false;
    });
    if (!saved) return;
    setDraft(repeat && values.date !== initial.date ? { ...initial, date: values.date } : undefined);
    if (repeat) durationRef.current?.focus();
  };

  const cancel = () => {
    setDraft(undefined);
    onCancel?.();
  };

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && onCancel) {
          e.stopPropagation();
          cancel();
        }
      }}
      className="flex flex-wrap items-end gap-3"
    >
      <label className="block">
        <span className="label">Duration</span>
        <input
          ref={durationRef}
          value={values.duration}
          onChange={(e) => update({ duration: e.target.value })}
          placeholder="1h 30m"
          className={clsx('input mt-1 w-28 tabular-nums', draft && values.duration && !parsed.ok && 'border-rose-400')}
          autoComplete="off"
          spellCheck={false}
        />
        <span className={clsx('mt-0.5 block h-4 text-[11px]', parsed.ok ? 'text-slate-500' : 'text-slate-400')}>{parsed.hint}</span>
      </label>
      <label className="block">
        <span className="label">Date</span>
        <input
          type="date"
          value={values.date}
          onChange={(e) => update({ date: e.target.value })}
          className={clsx('input mt-1', future && 'border-rose-400')}
          required
        />
        <span className={clsx('mt-0.5 block h-4 text-[11px]', future ? 'text-rose-700' : values.date === today ? 'text-slate-400' : 'font-medium text-amber-700')}>
          {future ? 'In the future' : values.date === today ? 'Today' : isValidDate(values.date) ? formatDateLabel(values.date) : ''}
        </span>
      </label>
      <label className="block">
        <span className="label">Started</span>
        <input type="time" value={time} onChange={(e) => update({ time: e.target.value })} className="input mt-1 w-36 sm:w-32" required />
        <span className="mt-0.5 block h-4 text-[11px] text-slate-500">{end && `to ${end.time}${end.nextDay ? ' next day' : ''}`}</span>
      </label>
      <label className="block min-w-48 flex-1">
        <span className="label">Comment</span>
        <input
          value={values.comment}
          onChange={(e) => update({ comment: e.target.value })}
          placeholder="What did you work on? (optional)"
          className="input mt-1 w-full"
          maxLength={5000}
        />
        <span className="mt-0.5 block h-4" />
      </label>
      <div className="flex items-center gap-2 pb-4">
        <button type="submit" className="btn btn-primary" disabled={!parsed.ok || busy || future}>
          {busy ? 'Saving…' : submitLabel}
        </button>
        {onCancel && (
          <button type="button" className="btn btn-ghost" onClick={cancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
