/** The viewer's own meetings: where they come from, and whether they may be logged. */
import type { MeetingPreview, MeetingSettings, MeetingSource } from '@workberry/api-client';
import { formatDateLabel, localDate, localTime } from '@workberry/core/time';
import clsx from 'clsx';
import { CalendarDays, Check, FileDown, Link2, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useChangeMeetingRule, useMe, useMeetingSettings, usePatchMeetingSettings, usePreviewMeetings, useRemoveMeetings, useSetMeetingCalendar } from '../../api';
import { fileToBase64 } from '../../lib/files';
import { relativeTime, todayLocal } from '../../lib/format';
import { plural } from '../../lib/planView';
import { LoadError } from '../LoadError';
import { TicketChooser } from '../meetings/TicketChooser';
import { leftOutWords } from '../meetings/words';
import { errorMessage, useToast } from '../Toast';

const MAX_BYTES = 10 * 1024 * 1024;

export function MeetingsCard() {
  const settings = useMeetingSettings();
  const timeZone = useMe().data?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const section = useRef<HTMLElement>(null);
  /** Opened from "Add a newer file" elsewhere. */
  const asked = window.location.hash === '#meetings';
  const [adding, setAdding] = useState(asked);
  const loaded = settings.isSuccess;
  useEffect(() => {
    if (asked && loaded) section.current?.scrollIntoView({ block: 'start' });
  }, [asked, loaded]);

  return (
    <section ref={section} id="meetings" className="card scroll-mt-20 p-5">
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <CalendarDays className="h-[18px] w-[18px] text-sky-700" aria-hidden />
        My meetings
      </h2>
      <p className="mt-1 text-sm text-slate-500">See and join your meetings on Today. Only you see them, and logging them in Jira is up to you.</p>
      <LoadError query={settings} what="your meetings" className="mt-3" />
      {settings.data &&
        (settings.data.calendar && !adding ? (
          <Connected settings={settings.data} calendar={settings.data.calendar} timeZone={timeZone} onAdd={() => setAdding(true)} />
        ) : (
          <Add settings={settings.data} timeZone={timeZone} onDone={() => setAdding(false)} />
        ))}
    </section>
  );
}

// ---- Adding a calendar -------------------------------------------------------------------------------

function Add({ settings, timeZone, onDone }: { settings: MeetingSettings; timeZone: string; onDone: () => void }) {
  const { calendar, canLink } = settings;
  const [from, setFrom] = useState<'file' | 'link'>(calendar?.source ?? 'file');
  const [source, setSource] = useState<MeetingSource | null>(null);
  const [url, setUrl] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [logging, setLogging] = useState(false);
  const preview = usePreviewMeetings();
  const save = useSetMeetingCalendar();
  const toast = useToast();

  const look = (body: MeetingSource) => {
    setProblem(null);
    setSource(body);
    preview.mutate(body, { onError: (e) => setProblem(errorMessage(e)) });
  };
  const choose = async (file: File | undefined) => {
    if (!file) return;
    preview.reset();
    if (file.size > MAX_BYTES) return setProblem(`“${file.name}” is larger than 10 MB, so it is not a calendar export.`);
    try {
      look({ file: { name: file.name, data: await fileToBase64(file) } });
    } catch (e) {
      setProblem(errorMessage(e));
    }
  };
  const start = () => {
    preview.reset();
    setSource(null);
    setProblem(null);
  };

  if (preview.data && source)
    return (
      <Review
        preview={preview.data}
        timeZone={timeZone}
        busy={save.isPending}
        // Asked once; a newer file keeps what they chose.
        choice={!calendar && <LoggingChoice logging={logging} onChange={setLogging} />}
        onCancel={start}
        onUse={() =>
          save.mutate(calendar ? source : { ...source, logging }, {
            onSuccess: () => {
              toast.push('success', calendar ? 'Your meetings are up to date' : 'Your meetings are on', 'You see them on Today');
              onDone();
            },
            onError: (e) => toast.push('error', 'Could not add your meetings', errorMessage(e)),
          })
        }
      />
    );

  return (
    <div className="mt-4 space-y-4 text-sm">
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1" role="group" aria-label="Where your meetings come from">
        {(['file', 'link'] as const).map((one) => (
          <button
            key={one}
            type="button"
            aria-pressed={from === one}
            onClick={() => {
              setFrom(one);
              start();
            }}
            className={clsx('flex items-center justify-center gap-1.5 rounded-md px-2 py-2 font-medium', from === one ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900')}
          >
            {one === 'file' ? <FileDown className="h-4 w-4" /> : <Link2 className="h-4 w-4" />}
            {one === 'file' ? 'Calendar file' : 'Private link'}
          </button>
        ))}
      </div>
      {from === 'file' ? (
        <>
          <Steps>
            {[
              <>
                In Google Calendar, open <b>Settings</b> and click your calendar’s name.
              </>,
              <>
                Click <b>Export calendar</b>. It saves a file to your Downloads.
              </>,
              'Drop that file here, still zipped or not.',
            ]}
          </Steps>
          <DropFile problem={problem} busy={preview.isPending} onFile={(file) => void choose(file)} />
          <p className="text-xs text-slate-500">Meetings that repeat carry on by themselves. For new, moved or cancelled ones you add a newer file, about once a week.</p>
          <Kept />
        </>
      ) : !canLink ? (
        <p className="rounded-md bg-amber-50 p-3 text-amber-900">Links are stored encrypted. Set APP_SECRET in the env file to use one, or add a calendar file instead.</p>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            look({ url: url.trim() });
          }}
        >
          <p className="text-slate-600">The link keeps itself up to date: Workberry reads it every half hour while it is open.</p>
          <Steps>
            {[
              <>
                In Google Calendar, open <b>Settings</b> and click your calendar’s name.
              </>,
              <>
                Under <b>Integrate calendar</b>, copy <b>Secret address in iCal format</b>.
              </>,
              'Paste it here.',
            ]}
          </Steps>
          <label className="block">
            <span className="label">Private calendar link</span>
            <input
              type="password"
              className="input mt-1 w-full"
              required
              autoComplete="off"
              spellCheck={false}
              maxLength={2000}
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setProblem(null);
              }}
              placeholder="https://calendar.google.com/…/basic.ics"
            />
          </label>
          {problem && (
            <p role="alert" className="flex items-start gap-1.5 text-rose-700">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              {problem}
            </p>
          )}
          <button type="submit" className="btn btn-primary" disabled={preview.isPending || !url.trim()}>
            {preview.isPending ? 'Checking…' : 'Check the link'}
          </button>
          <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-900">
            <b>Anyone who has this link can read your calendar.</b> Workberry stores it encrypted and does not show it again. Never use the public address: it needs a public calendar.
          </p>
          <p className="text-xs text-slate-500">
            No secret address on that page? Your company may have turned it off.{' '}
            <button type="button" className="text-indigo-700 underline" onClick={() => setFrom('file')}>
              Use a calendar file
            </button>
          </p>
        </form>
      )}
      {calendar && (
        <button type="button" className="btn btn-ghost" onClick={onDone}>
          Keep what I have
        </button>
      )}
    </div>
  );
}

function Steps({ children }: { children: ReactNode[] }) {
  return (
    <ol className="space-y-2">
      {children.map((step, i) => (
        <li key={i} className="flex gap-2.5">
          <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-semibold text-indigo-800">
            {i + 1}
          </span>
          <span>{step}</span>
        </li>
      ))}
    </ol>
  );
}

function DropFile({ problem, busy, onFile }: { problem: string | null; busy: boolean; onFile: (file: File | undefined) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div
      className={clsx('flex flex-col items-center gap-2.5 rounded-lg border-2 border-dashed px-4 py-5 text-center', problem ? 'border-rose-400 bg-rose-50' : over ? 'border-indigo-400 bg-indigo-50' : 'border-slate-300')}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onFile(e.dataTransfer.files[0]);
      }}
    >
      {problem ? (
        <p role="alert" className="text-rose-700">
          {problem}
        </p>
      ) : (
        <p className="text-slate-600">Drop your calendar file here (.zip or .ics)</p>
      )}
      <input
        ref={input}
        type="file"
        accept=".ics,.zip"
        className="hidden"
        aria-label="Calendar file"
        onChange={(e) => {
          onFile(e.target.files?.[0]);
          // The same file can be chosen again.
          e.target.value = '';
        }}
      />
      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? 'Reading…' : 'Choose the file'}
      </button>
    </div>
  );
}

function Kept() {
  return (
    <dl className="grid grid-cols-2 gap-3.5 rounded-md border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs leading-5">
      <div>
        <dt className="font-semibold">Workberry keeps</dt>
        <dd className="text-slate-600">Title, time, your answer and the join link</dd>
      </div>
      <div>
        <dt className="font-semibold">It never keeps</dt>
        <dd className="text-slate-600">Notes, guests, attachments or the file itself</dd>
      </div>
    </dl>
  );
}

function Review({ preview, timeZone, busy, choice, onUse, onCancel }: { preview: MeetingPreview; timeZone: string; busy: boolean; choice: ReactNode; onUse: () => void; onCancel: () => void }) {
  const left = leftOutWords(preview.leftOut);
  const { madeAt, sameAsJira } = preview;
  return (
    <div className="mt-4 space-y-4 text-sm">
      <div>
        <h3 className="font-semibold">Is this your calendar?</h3>
        <p className={sameAsJira === false ? 'text-amber-800' : 'text-slate-600'}>
          {preview.name ?? 'It does not say whose it is'}
          {sameAsJira === true && ', the same address as in Jira'}
          {sameAsJira === false && ', which is not your address in Jira'}.{madeAt && ` Exported ${localDate(madeAt, timeZone) === todayLocal() ? 'today' : formatDateLabel(localDate(madeAt, timeZone))} at ${localTime(new Date(madeAt), timeZone)}.`}
        </p>
      </div>
      <table className="w-full">
        <caption className="pb-2 text-left font-semibold">
          {preview.count ? `${plural(preview.count, 'meeting')} in the next 7 days${preview.examples.length ? ', such as' : ''}` : 'No meetings in the next 7 days'}
        </caption>
        <tbody>
          {preview.examples.map((m, i) => (
            <tr key={i} className="border-t border-slate-100">
              <td className="py-2 font-medium">{m.title}</td>
              <td className="px-3 py-2 text-slate-600">{m.when}</td>
              <td className="py-2 text-right whitespace-nowrap text-slate-600 tabular-nums">
                {m.start}–{m.end}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-slate-500">
        {left && `Left out of these 7 days: ${left}. `}Workberry takes {formatDateLabel(preview.from)} to {formatDateLabel(preview.to)}.
      </p>
      <Kept />
      {choice}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={onUse}>
          {busy ? 'Adding…' : 'Use these meetings'}
        </button>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

const CHOICES = [
  { logging: false, label: 'Only show them', hint: 'See and join them on Today. Nothing about them goes to Jira.' },
  { logging: true, label: 'Show them and offer to log them', hint: 'You still check and log each one yourself, and can skip any.' },
];

function LoggingChoice({ logging, disabled = false, onChange }: { logging: boolean; disabled?: boolean; onChange: (logging: boolean) => void }) {
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="pb-2 font-semibold">What should Workberry do with your meetings?</legend>
      {CHOICES.map((c) => (
        <label key={c.label} className={clsx('flex cursor-pointer gap-2.5 rounded-md border px-3 py-2.5', c.logging === logging ? 'border-indigo-400 bg-indigo-50/50' : 'border-slate-200')}>
          <input type="radio" name="meetings-logging" className="mt-0.5 h-4 w-4 shrink-0 accent-indigo-600" checked={c.logging === logging} onChange={() => onChange(c.logging)} />
          <span>
            <span className="block font-medium">{c.label}</span>
            <span className="block text-xs leading-5 text-slate-600">{c.hint}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

// ---- A calendar is there -------------------------------------------------------------------------------

const REMIND = [7, 14, 30];

function Connected({ settings, calendar, timeZone, onAdd }: { settings: MeetingSettings; calendar: NonNullable<MeetingSettings['calendar']>; timeZone: string; onAdd: () => void }) {
  const patch = usePatchMeetingSettings();
  const remove = useRemoveMeetings();
  const toast = useToast();
  const change = (body: { logging?: boolean; remindDays?: number | null }) => patch.mutate(body, { onError: (e) => toast.push('error', 'Could not change that', errorMessage(e)) });
  const file = calendar.source === 'file';
  const asOf = localDate(calendar.asOf, timeZone);
  const warn = calendar.old || calendar.error !== null;
  const remind = calendar.remindDays !== null && !REMIND.includes(calendar.remindDays) ? [...REMIND, calendar.remindDays].sort((a, b) => a - b) : REMIND;

  return (
    <div className="mt-4 space-y-4 text-sm">
      <div className={clsx('flex flex-wrap items-center gap-3 rounded-md border px-3.5 py-3', warn ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-800')}>
        {warn ? <TriangleAlert className="h-4 w-4 shrink-0" /> : <Check className="h-4 w-4 shrink-0" />}
        <p className="flex-1 basis-56">
          <span className="block font-semibold">{calendar.error ? 'Your calendar could not be read.' : calendar.old ? 'Your calendar file is getting old.' : 'Your meetings are on.'}</span>
          {calendar.error
            ? `${calendar.error} You still see the meetings from last time.`
            : file
              ? `Calendar file from ${asOf === todayLocal() ? 'today, ' : ''}${formatDateLabel(asOf)}`
              : `Private link to ${calendar.host}, read ${relativeTime(calendar.asOf)}`}
        </p>
        <button type="button" className="btn" onClick={onAdd}>
          {file ? 'Add a newer file' : 'Change the link'}
        </button>
      </div>
      <LoggingChoice logging={calendar.logging} disabled={patch.isPending} onChange={(logging) => change({ logging })} />
      {file && (
        <label className="block max-w-64">
          <span className="label">Remind me to add a newer file</span>
          <select className="input mt-1 w-full" value={calendar.remindDays ?? ''} disabled={patch.isPending} onChange={(e) => change({ remindDays: e.target.value ? Number(e.target.value) : null })}>
            {remind.map((days) => (
              <option key={days} value={days}>
                After {plural(days, 'day')}
              </option>
            ))}
            <option value="">Never</option>
          </select>
        </label>
      )}
      {calendar.logging && settings.rules.length > 0 && <Rules rules={settings.rules} />}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-slate-200 pt-4">
        <button
          type="button"
          className="btn btn-danger"
          disabled={remove.isPending}
          onClick={() => {
            if (!window.confirm('Remove your meetings from Workberry? The tickets you chose for them are forgotten, too. Your calendar and what you logged in Jira stay as they are.')) return;
            remove.mutate(undefined, { onSuccess: () => toast.push('success', 'Your meetings are removed'), onError: (e) => toast.push('error', 'Could not remove them', errorMessage(e)) });
          }}
        >
          Remove my meetings
        </button>
        <span className="flex-1 basis-60 text-xs text-slate-500">Deletes them from Workberry. Your calendar and what you logged in Jira stay as they are.</span>
      </div>
    </div>
  );
}

function Rules({ rules }: { rules: MeetingSettings['rules'] }) {
  const [changing, setChanging] = useState<string | null>(null);
  const change = useChangeMeetingRule();
  const toast = useToast();
  const failed = (e: unknown) => toast.push('error', 'Could not change that', errorMessage(e));
  return (
    <div>
      <h3 className="pb-2 font-semibold">Where your meetings are logged</h3>
      <ul>
        {rules.map((rule) => (
          <li key={rule.series} className="border-t border-slate-100 py-1.5">
            <div className="flex items-center gap-3">
              <span className="w-2/5 truncate font-medium">{rule.title}</span>
              <span className="min-w-0 flex-1 truncate text-slate-600">
                {rule.never ? (
                  'Never logged'
                ) : (
                  <>
                    <span className="font-medium text-indigo-700">{rule.issueKey}</span> {rule.issueSummary}
                  </>
                )}
              </span>
              {rule.never ? (
                <button type="button" className="btn btn-ghost btn-sm text-indigo-700" aria-label={`Offer ${rule.title} again`} disabled={change.isPending} onClick={() => change.mutate({ series: rule.series, never: false }, { onError: failed })}>
                  Offer again
                </button>
              ) : (
                <button type="button" className="btn btn-ghost btn-sm text-indigo-700" aria-label={`Change the ticket for ${rule.title}`} aria-expanded={changing === rule.series} onClick={() => setChanging(changing === rule.series ? null : rule.series)}>
                  Change
                </button>
              )}
            </div>
            {changing === rule.series && (
              <div className="my-2 rounded-md border border-indigo-100 bg-indigo-50/50 p-3">
                <TicketChooser
                  title={rule.title}
                  current={rule.issueKey}
                  repeats={false}
                  busy={change.isPending}
                  onUse={(issueKey) => change.mutate({ series: rule.series, issueKey }, { onSuccess: () => setChanging(null), onError: failed })}
                  onNever={() => change.mutate({ series: rule.series, never: true }, { onSuccess: () => setChanging(null), onError: failed })}
                  onCancel={() => setChanging(null)}
                />
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
