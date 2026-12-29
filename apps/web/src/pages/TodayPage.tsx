import type { Issue, IssueView } from '@workberry/api-client';
import { isWorkItem, startState } from '@workberry/core/planning';
import clsx from 'clsx';
import { ArrowRightLeft, Search, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useBetweenSprints, useCalendar, useIssues, useMe, useSettings, useStartStatus, useSummary, useTimeOff } from '../api';
import { BetweenSprintsCard, type SprintPick } from '../components/BetweenSprints';
import { DayPanel } from '../components/DayPanel';
import { IssueTable } from '../components/IssueTable';
import { LoadError } from '../components/LoadError';
import { LogPanel } from '../components/LogPanel';
import { MeetingsToday } from '../components/meetings/MeetingsToday';
import { MoveDialog, type MoveOutcome } from '../components/MoveDialog';
import { MyTimeOff } from '../components/MyTimeOff';
import type { LogFormValues } from '../components/LogForm';
import { StartDialog } from '../components/StartDialog';
import { TicketPlanDialog } from '../components/plan/TicketPlanDialog';
import { TimeOffDialog } from '../components/plan/TimeOffDialog';
import { NO_FILTER, SprintTracker, matchesFilter, toPlanItem, type TrackFilter } from '../components/SprintTracker';
import { useToast } from '../components/Toast';
import { TodayBar } from '../components/TodayBar';
import { WorkdayCard } from '../components/workday/WorkdayCard';
import { logDraftKey, setDraft, updateDrafts } from '../lib/drafts';
import { focusOn, focusText } from '../lib/focus';
import { todayLocal } from '../lib/format';
import { isEditableTarget, useDebounced } from '../lib/hooks';
import { usePeriod, type Period } from '../lib/period';
import { plural } from '../lib/planView';

type View = 'focus' | IssueView;

const viewsFor = (period: Period): Array<{ id: View; label: string; hint: string }> => [
  { id: 'focus', label: 'Focus', hint: 'What needs you today, by due date' },
  { id: 'my-sprint', label: `My ${period}`, hint: period === 'sprint' ? 'Assigned to me in the current sprint' : 'Assigned to me and in progress, worked on, due or finished this week' },
  { id: 'my-open', label: 'My open', hint: 'Everything assigned to me that is not done' },
  { id: 'team-sprint', label: `Team ${period}`, hint: period === 'sprint' ? 'The whole team, current sprint' : 'The whole team: in progress, worked on, due or finished this week' },
  { id: 'search', label: 'All cached', hint: 'Every synced ticket' },
];

export function TodayPage() {
  const [view, setView] = useState<View>('focus');
  /** Which sprint the sprint views show while none is running. */
  const [pick, setPick] = useState<SprintPick>('next');
  const [q, setQ] = useState('');
  const debouncedQ = useDebounced(q.trim(), 250);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  /** The tickets in the Move dialog, fixed when it opens. */
  const [moving, setMoving] = useState<string[] | null>(null);
  const [filter, setFilter] = useState<TrackFilter>(NO_FILTER);
  /** The ticket whose points and dates are being set. */
  const [planning, setPlanning] = useState<Issue | null>(null);
  /** The ticket work is being started on. */
  const [starting, setStarting] = useState<Issue | null>(null);
  /** The day whose time off is being marked. */
  const [off, setOff] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const toast = useToast();

  const summary = useSummary();
  const me = useMe();
  const timeOff = useTimeOff();
  const calendar = useCalendar();
  const weekendDays = useSettings().data?.weekendDays;
  const startStatus = useStartStatus();
  const period = usePeriod();
  const mine = timeOff.data?.filter((d) => d.accountId === me.data?.accountId);
  const between = useBetweenSprints().data ?? null;
  const ofSprint = view === 'my-sprint' || view === 'team-sprint';
  /** Between sprints there is no current one, so the sprint views ask for the last or the next. */
  const picked = between && (pick === 'next' ? (between.next ?? between.last) : (between.last ?? between.next));
  const issues = useIssues({
    view: view === 'focus' ? 'my-open' : view,
    ...(debouncedQ ? { q: debouncedQ } : {}),
    ...(ofSprint && picked ? { sprintId: picked.id } : {}),
  });

  const today = summary.data?.date ?? todayLocal();
  const timeZone = me.data?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const listed = issues.data?.issues ?? [];
  /** Anyone may be asked to look at a teammate's ticket, but starting it is up to them. */
  const mayStart = (issue: Issue) => !issue.assigneeAccountId || issue.assigneeAccountId === me.data?.accountId;
  const tracked = view !== 'search' && view !== 'focus';
  const focus = view === 'focus' ? focusOn(listed, today, between ? (between.next?.id ?? null) : (summary.data?.sprint?.id ?? null), period) : undefined;
  const shown = focus ? focus.flatMap((group) => group.issues) : tracked ? listed.filter((issue) => matchesFilter(issue, filter, today)) : listed;
  const work = listed.filter((issue) => isWorkItem(toPlanItem(issue)));
  const undated = work.filter((issue) => matchesFilter(issue, { type: null, check: 'no-due-date' }, today)).length;
  /** Work is logged on the day being looked at; a day still to come shows its plan only. */
  const logDate = selectedDate && selectedDate <= today ? selectedDate : today;

  const pickDate = (date: string | null) => {
    setSelectedDate(date);
    // Entries already being typed follow a newly picked day, but never jump back on their own.
    if (date && date <= today) updateDrafts<LogFormValues>(logDraftKey(''), (draft) => ({ ...draft, date }));
  };

  /** Closing a ticket discards its unsaved log entry; opening another one does not. */
  const closePanel = useCallback(() => {
    if (openKey) setDraft(logDraftKey(openKey), undefined);
    setOpenKey(null);
  }, [openKey]);
  const toggle = useCallback((key: string) => (openKey === key ? closePanel() : setOpenKey(key)), [openKey, closePanel]);
  const select = useCallback((keys: string[], on: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      for (const key of keys) {
        if (on) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }, []);

  // Selection only makes sense within the list it was made in.
  const changeView = (next: View, only: TrackFilter = NO_FILTER) => {
    setView(next);
    changeFilter(only);
  };
  const showSprint = (which: SprintPick) => {
    setPick(which);
    changeView('team-sprint');
  };
  const changeFilter = (next: TrackFilter) => {
    setFilter(next);
    setOpenKey(null);
    setSelected(new Set());
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (moving || planning || starting || off) return;
      if (event.key === 'Escape') {
        if (isEditableTarget(event.target) && event.target !== searchRef.current) return;
        if (openKey) closePanel();
        else if (selectedDate) setSelectedDate(null);
        else if (selected.size) setSelected(new Set());
        else (event.target as HTMLElement | null)?.blur?.();
        return;
      }
      if (isEditableTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === '/') {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (event.key.toLowerCase() === 'l' && !openKey) {
        const first = document.querySelector<HTMLTableRowElement>('tr[data-issue]');
        if (first) {
          event.preventDefault();
          toggle(first.dataset.issue!);
        }
      } else if (event.key.toLowerCase() === 'm' && selected.size) {
        event.preventDefault();
        setMoving([...selected].sort());
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openKey, selectedDate, selected, moving, planning, starting, off, toggle, closePanel]);

  const onMoved = (outcomes: MoveOutcome[]) => {
    const moved = outcomes.filter((o) => o.kind === 'moved');
    const left = outcomes.filter((o) => o.kind === 'failed' || o.kind === 'skipped');
    if (moved.length) toast.push('success', moved.length === 1 ? `${moved[0]!.key} is now ${moved[0]!.result!.to}` : `Moved ${moved.length} tickets`);
    if (left.length) toast.push('warning', `${left.length === 1 ? left[0]!.key : `${left.length} tickets`} could not be moved; see the results`);
    // What still needs moving stays selected.
    setSelected((current) => {
      const next = new Set(current);
      for (const o of outcomes) if (o.kind === 'moved' || o.kind === 'there') next.delete(o.key);
      return next;
    });
  };

  return (
    <div className="space-y-4">
      {summary.data ? (
        <TodayBar summary={summary.data} noHours={me.data?.dailyTargetMinutes === 0} selectedDate={selectedDate} onSelectDate={(d) => pickDate(selectedDate === d ? null : d)}>
          {me.data && mine && calendar.data && weekendDays && <MyTimeOff mine={mine} weekendDays={weekendDays} today={today} date={selectedDate ?? today} onOpen={setOff} />}
        </TodayBar>
      ) : (
        summary.isPending && <div className="card h-28 animate-pulse" />
      )}
      <LoadError query={summary} what="today" />

      <WorkdayCard />

      <MeetingsToday today={today} timeZone={timeZone} />

      {selectedDate && <DayPanel date={selectedDate} today={today} timeZone={timeZone} onClose={() => setSelectedDate(null)} />}

      {between && view === 'focus' && <BetweenSprintsCard between={between} onShow={showSprint} />}

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex w-full overflow-x-auto rounded-md border border-slate-200 bg-white p-0.5 text-sm shadow-sm sm:w-auto">
          {viewsFor(period).map((v) => (
            <button
              key={v.id}
              type="button"
              title={v.hint}
              onClick={() => changeView(v.id)}
              className={clsx('flex-auto rounded px-2 py-1 whitespace-nowrap sm:px-3', view === v.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100')}
            >
              {v.label}
            </button>
          ))}
        </div>
        <label className="relative block w-full sm:ml-auto sm:w-72">
          <Search className="pointer-events-none absolute top-2 left-2.5 h-4 w-4 text-slate-400" />
          <input
            ref={searchRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter by key or summary"
            className="input w-full pl-8"
          />
          <span className="kbd pointer-events-none absolute top-2 right-2 hidden md:inline">/</span>
        </label>
        <span className="text-xs text-slate-400">
          {issues.data ? (shown.length === listed.length ? plural(listed.length, 'ticket') : `${shown.length} of ${plural(listed.length, 'ticket')}`) : ''}
          {issues.data?.sprint && ofSprint && !between ? ` · ${issues.data.sprint.name}` : ''}
        </span>
      </div>

      {between && ofSprint && (
        <div className="flex flex-wrap items-center gap-2 text-sm" role="group" aria-label="Which sprint">
          <span className="text-slate-600">No sprint is running. Show</span>
          {(['next', 'last'] as const).map((which) => {
            const sprint = between[which];
            return (
              sprint && (
                <button key={which} type="button" aria-pressed={picked === sprint} onClick={() => setPick(which)} className={clsx('btn btn-sm', picked === sprint && 'btn-primary')}>
                  {sprint.name}, {which === 'next' ? 'next' : 'ended'}
                </button>
              )
            );
          })}
        </div>
      )}

      {focus && listed.length > 0 && (
        <p className="text-sm text-slate-600">
          <span className="font-medium text-slate-900">{focusText(focus)}</span>
          {undated > 0 && (
            <>
              {' '}
              {undated} of your {work.length} open tickets {undated === 1 ? 'has' : 'have'} no due date, so the list cannot place {undated === 1 ? 'it' : 'them'} by date.{' '}
              <button type="button" className="font-medium text-indigo-700 hover:underline" onClick={() => changeView('my-open', { type: null, check: 'no-due-date' })}>
                Give {undated === 1 ? 'it a date' : 'them dates'}
              </button>
            </>
          )}
        </p>
      )}

      {tracked && listed.length > 0 && <SprintTracker issues={listed} today={today} filter={filter} onFilter={changeFilter} />}

      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <span className="font-medium">
            {selected.size} ticket{selected.size === 1 ? '' : 's'} selected
          </span>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setMoving([...selected].sort())}>
            <ArrowRightLeft className="h-3 w-3" />
            Move to…
          </button>
          <span className="hidden text-xs text-amber-800/80 md:inline">
            <span className="kbd">M</span> opens this · <span className="kbd">Space</span> toggles a focused row
          </span>
          <button type="button" className="btn btn-ghost btn-sm ml-auto" onClick={() => setSelected(new Set())}>
            <X className="h-3 w-3" />
            Clear
          </button>
        </div>
      )}

      <LoadError query={issues} what="the tickets" />
      {(issues.data || issues.isPending) && (
        <IssueTable
          issues={shown}
          groups={focus}
          empty={
            view === 'focus'
              ? debouncedQ
                ? 'None of your open tickets match.'
                : 'Nothing is assigned to you. Pick something up from the team’s tickets.'
              : view === 'my-sprint' && picked && !debouncedQ && listed.length === 0
                ? `Nothing in ${picked.name} is assigned to you.`
                : undefined
          }
          showAssignee={view === 'team-sprint' || view === 'search'}
          today={today}
          onPlan={setPlanning}
          canStart={(issue) => mayStart(issue) && startState(issue, startStatus) === 'start'}
          onStart={setStarting}
          openKey={openKey}
          onToggle={toggle}
          loading={issues.isPending || issues.isPlaceholderData}
          selected={selected}
          onSelect={select}
          renderPanel={(issue) => (
            <LogPanel
              issue={issue}
              date={logDate}
              today={today}
              timeZone={timeZone}
              onStart={mayStart(issue) ? () => setStarting(issue) : undefined}
              onMove={() => setMoving([issue.key])}
              onClose={closePanel}
            />
          )}
        />
      )}
      <p className="hidden text-center text-xs text-slate-400 md:block">
        <span className="kbd">L</span> log the first ticket · <span className="kbd">↑</span> <span className="kbd">↓</span> move · <span className="kbd">Enter</span> open ·{' '}
        <span className="kbd">Space</span> select · <span className="kbd">M</span> move selected · <span className="kbd">/</span> filter · <span className="kbd">Esc</span> close
      </p>

      {planning && <TicketPlanDialog issue={{ ...planning, loggedMinutes: planning.loggedTotalSeconds / 60 }} onClose={() => setPlanning(null)} />}
      {off && me.data && mine && calendar.data && weekendDays && <TimeOffDialog people={[me.data]} timeOff={mine} calendar={calendar.data} weekendDays={weekendDays} target={{ accountId: me.data.accountId, date: off }} onClose={() => setOff(null)} />}
      {starting && <StartDialog issue={starting} onClose={() => setStarting(null)} />}
      {moving && (
        <MoveDialog issueKeys={moving} onClose={() => setMoving(null)} onDone={onMoved} />
      )}
    </div>
  );
}
