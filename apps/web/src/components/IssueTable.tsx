import type { Issue } from '@workberry/api-client';
import { isOverdue, plannedMinutes } from '@workberry/core/planning';
import { formatDateLabel } from '@workberry/core/time';
import clsx from 'clsx';
import { ChevronDown, ChevronRight, CircleAlert, ExternalLink, Play } from 'lucide-react';
import { Fragment, useState, type KeyboardEvent, type ReactNode } from 'react';
import { fmtSeconds, relativeTime, statusCategoryLabel } from '../lib/format';
import { useMediaQuery } from '../lib/hooks';
import { hours } from '../lib/planView';

const GROUP_ORDER = ['indeterminate', 'new', 'done', 'other'] as const;

const STATUS_TONE: Record<string, string> = {
  indeterminate: 'bg-sky-100 text-sky-800',
  new: 'bg-slate-100 text-slate-700',
  done: 'bg-emerald-100 text-emerald-800',
  other: 'bg-slate-100 text-slate-700',
};

export interface IssueGroup {
  id: string;
  label: string;
  /** Why these are together, when the label does not say it. */
  hint?: string | undefined;
  tone?: 'critical' | 'warning' | undefined;
  issues: Issue[];
}

const byStatus = (issues: readonly Issue[]): IssueGroup[] =>
  GROUP_ORDER.map((category) => ({
    id: category,
    label: statusCategoryLabel(category === 'other' ? null : category),
    issues: issues.filter((i) => (category === 'other' ? !['indeterminate', 'new', 'done'].includes(i.statusCategory ?? '') : i.statusCategory === category)),
  })).filter((g) => g.issues.length > 0);

export function IssueTable({
  issues,
  groups = byStatus(issues),
  empty = 'No tickets match this view.',
  showAssignee = false,
  today,
  onPlan,
  canStart,
  onStart,
  openKey,
  onToggle,
  renderPanel,
  loading,
  selected,
  onSelect,
}: {
  issues: Issue[];
  /** The same tickets in groups of one's own; by status when absent. */
  groups?: IssueGroup[] | undefined;
  /** What to say when there are none. */
  empty?: ReactNode;
  showAssignee?: boolean;
  today: string;
  /** Set a ticket's points and dates. */
  onPlan: (issue: Issue) => void;
  /** Whether a ticket gets a Start button. */
  canStart: (issue: Issue) => boolean;
  onStart: (issue: Issue) => void;
  openKey: string | null;
  onToggle: (key: string) => void;
  renderPanel: (issue: Issue) => ReactNode;
  loading: boolean;
  /** Selected issue keys; when given, every row gets a checkbox (bulk moves). */
  selected?: ReadonlySet<string>;
  onSelect?: (keys: string[], on: boolean) => void;
}) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const selectable = Boolean(selected && onSelect);
  // The fixed columns leave no room for the title on a phone or tablet, so it gets lines of its own.
  const wide = useMediaQuery(showAssignee ? '(min-width: 1280px)' : '(min-width: 1140px)');
  const columns = (wide ? (showAssignee ? 8 : 7) : 2) + (selectable ? 1 : 0);

  const onRowKey = (event: KeyboardEvent<HTMLTableRowElement>, issue: Issue) => {
    if (event.key === 'Enter' || event.key.toLowerCase() === 'l') {
      event.preventDefault();
      onToggle(issue.key);
    } else if (event.key === ' ' && selectable) {
      event.preventDefault();
      onSelect?.([issue.key], !selected?.has(issue.key));
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const rows = Array.from(event.currentTarget.closest('table')?.querySelectorAll<HTMLTableRowElement>('tr[data-issue]') ?? []);
      const index = rows.indexOf(event.currentTarget);
      rows[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
    }
  };

  if (!loading && issues.length === 0) {
    return <div className="card p-8 text-center text-sm text-slate-500">{empty}</div>;
  }

  const allKeys = issues.map((i) => i.key);
  const allSelected = selectable && allKeys.length > 0 && allKeys.every((k) => selected!.has(k));

  return (
    <div className={clsx('card overflow-hidden', loading && 'opacity-60')}>
      <table className="w-full table-fixed text-sm">
        <thead className="bg-slate-50 text-left text-xs font-medium tracking-wide text-slate-500 uppercase">
          <tr>
            {selectable && (
              <th className="w-9 px-3 py-2">
                <input
                  type="checkbox"
                  aria-label="Select all tickets"
                  checked={allSelected}
                  onChange={(e) => onSelect?.(allKeys, e.target.checked)}
                />
              </th>
            )}
            {wide ? (
              <>
                <th className="w-50 px-4 py-2">Key</th>
                <th className="px-2 py-2">Summary</th>
                {showAssignee && <th className="w-36 px-2 py-2">Assignee</th>}
                <th className="w-32 px-2 py-2">Status</th>
                <th className="w-40 px-2 py-2 text-right">Plan and due</th>
                <th className="w-32 px-2 py-2 text-right whitespace-nowrap">Logged (mine)</th>
                <th className="w-28 px-2 py-2 text-right">Last logged</th>
              </>
            ) : (
              <th className="px-2 py-2">Ticket</th>
            )}
            <th className={wide ? 'w-36 px-4 py-2' : 'w-18 px-3 py-2'} />
          </tr>
        </thead>
        {groups.map((group) => {
          // Done tickets start folded, unless they are all there is to show or hold the open ticket.
          const holdsOpen = group.issues.some((i) => i.key === openKey);
          const isCollapsed = collapsed[group.id] ?? (group.id === 'done' && groups.length > 1 && !holdsOpen);
          const groupKeys = group.issues.map((i) => i.key);
          const groupSelected = selectable && groupKeys.every((k) => selected!.has(k));
          return (
            <tbody key={group.id} className="border-t border-slate-200">
              <tr className="bg-white">
                {selectable && (
                  <td className="px-3 py-1.5">
                    <input
                      type="checkbox"
                      aria-label={`Select all ${group.label} tickets`}
                      checked={groupSelected}
                      onChange={(e) => onSelect?.(groupKeys, e.target.checked)}
                    />
                  </td>
                )}
                <td colSpan={columns - (selectable ? 1 : 0)} className="px-4 py-1.5">
                  <button
                    type="button"
                    onClick={() => setCollapsed((c) => ({ ...c, [group.id]: !isCollapsed }))}
                    className={clsx('inline-flex items-center gap-1 text-xs font-semibold hover:text-slate-900', group.tone === 'critical' ? 'text-rose-700' : group.tone === 'warning' ? 'text-amber-700' : 'text-slate-600')}
                  >
                    {isCollapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    {group.label}
                    <span className="ml-1 rounded-full bg-slate-100 px-1.5 text-[11px] font-medium text-slate-500">{group.issues.length}</span>
                  </button>
                  {group.hint && <span className="ml-2 text-xs text-slate-500">{group.hint}</span>}
                </td>
              </tr>
              {!isCollapsed &&
                group.issues.map((issue) => {
                  const open = openKey === issue.key;
                  const isSelected = selected?.has(issue.key) ?? false;
                  return (
                    <Fragment key={issue.id}>
                      <tr
                        data-issue={issue.key}
                        tabIndex={0}
                        onClick={() => onToggle(issue.key)}
                        onKeyDown={(e) => onRowKey(e, issue)}
                        className={clsx(
                          'cursor-pointer border-t border-slate-100 outline-none hover:bg-slate-50 focus-visible:bg-indigo-50',
                          open && 'bg-indigo-50/60',
                          isSelected && 'bg-amber-50/60',
                        )}
                      >
                        {selectable && (
                          <td className="px-3 py-2 align-top" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              aria-label={`Select ${issue.key}`}
                              checked={isSelected}
                              onChange={(e) => onSelect?.([issue.key], e.target.checked)}
                            />
                          </td>
                        )}
                        {wide ? (
                          <>
                            <td className="px-4 py-2 align-top whitespace-nowrap">
                              <IssueKey issue={issue} />
                            </td>
                            <td className="truncate px-2 py-2 align-top text-slate-800" title={issue.summary}>
                              {issue.summary}
                            </td>
                            {showAssignee && (
                              <td className="truncate px-2 py-2 align-top text-slate-600" title={issue.assigneeDisplayName ?? ''}>
                                {issue.assigneeDisplayName ?? <span className="text-slate-400">Unassigned</span>}
                              </td>
                            )}
                            <td className="px-2 py-2 align-top">
                              <StatusBadge issue={issue} />
                            </td>
                            <td className="px-2 py-1.5 text-right align-top">
                              <PlanCell issue={issue} today={today} onPlan={onPlan} />
                            </td>
                            <td className="px-2 py-2 text-right align-top tabular-nums">
                              <span className={issue.myLoggedSeconds ? 'text-slate-800' : 'text-slate-400'}>{fmtSeconds(issue.myLoggedSeconds)}</span>
                              {issue.loggedTotalSeconds !== issue.myLoggedSeconds && (
                                <span className="text-xs text-slate-400"> / {fmtSeconds(issue.loggedTotalSeconds)}</span>
                              )}
                            </td>
                            <td className="px-2 py-2 text-right align-top text-slate-500 tabular-nums">{issue.lastLoggedAt ? relativeTime(issue.lastLoggedAt) : '—'}</td>
                          </>
                        ) : (
                          <td className="px-2 py-2 align-top">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <IssueKey issue={issue} />
                              <StatusBadge issue={issue} />
                              {showAssignee && <span className="text-xs text-slate-500">{issue.assigneeDisplayName ?? 'Unassigned'}</span>}
                            </div>
                            <div className="mt-1 break-words text-slate-800">{issue.summary}</div>
                            <div className="mt-1 text-xs text-slate-500 tabular-nums">
                              {fmtSeconds(issue.myLoggedSeconds)} mine
                              {issue.loggedTotalSeconds !== issue.myLoggedSeconds && ` of ${fmtSeconds(issue.loggedTotalSeconds)}`}
                              {issue.lastLoggedAt && ` · ${relativeTime(issue.lastLoggedAt)}`}
                            </div>
                            <div className="-ml-1.5 flex flex-wrap items-center gap-2">
                              <PlanCell issue={issue} today={today} onPlan={onPlan} />
                              {canStart(issue) && <StartButton issue={issue} onStart={onStart} />}
                            </div>
                          </td>
                        )}
                        <td className={clsx('py-1.5 align-top', wide ? 'px-4' : 'px-3')}>
                          <div className="flex justify-end gap-1.5">
                            {wide && canStart(issue) && <StartButton issue={issue} onStart={onStart} />}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggle(issue.key);
                              }}
                              className={clsx('btn btn-sm', open && 'btn-primary')}
                            >
                              {open ? 'Close' : 'Log'}
                            </button>
                          </div>
                        </td>
                      </tr>
                      {open && (
                        <tr>
                          <td colSpan={columns} className="p-0">
                            {renderPanel(issue)}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}

/** Opens the dialog that moves the ticket to In Progress and creates its branch. */
function StartButton({ issue, onStart }: { issue: Issue; onStart: (issue: Issue) => void }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onStart(issue);
      }}
      // Enter and Space belong to the button here, not to the row around it.
      onKeyDown={(e) => e.stopPropagation()}
      title={`Start ${issue.key}: move it to In Progress and create its branch`}
      className="btn btn-sm"
    >
      <Play className="h-3 w-3" />
      Start
    </button>
  );
}

/** Planned hours and due date; opens the dialog that changes them. */
function PlanCell({ issue, today, onPlan }: { issue: Issue; today: string; onPlan: (issue: Issue) => void }) {
  const planned = plannedMinutes(issue);
  const overdue = isOverdue(issue, today);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onPlan(issue);
      }}
      // Enter and Space belong to the button here, not to the row around it.
      onKeyDown={(e) => e.stopPropagation()}
      title={`Set the points and due date of ${issue.key}`}
      className="inline-flex items-center gap-1.5 rounded px-1.5 py-1 text-xs whitespace-nowrap text-slate-600 tabular-nums outline-none hover:bg-slate-200/70 focus-visible:ring-2 focus-visible:ring-indigo-500/40"
    >
      <span className={planned === null ? 'text-slate-400' : 'font-medium text-slate-800'}>{planned === null ? 'no estimate' : hours(planned)}</span>
      <span className="text-slate-300">·</span>
      <span className={clsx('inline-flex items-center gap-1', overdue ? 'font-medium text-rose-700' : !issue.dueDate && 'text-slate-400')}>
        {overdue && <CircleAlert className="h-3 w-3" aria-label="Overdue" />}
        {issue.dueDate ? formatDateLabel(issue.dueDate) : 'no date'}
      </span>
    </button>
  );
}

function IssueKey({ issue }: { issue: Issue }) {
  return (
    <a
      href={issue.jiraUrl}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => e.stopPropagation()}
      className="inline-flex items-center gap-1 font-medium whitespace-nowrap text-slate-700 hover:text-indigo-700 hover:underline"
      title="Open in Jira"
    >
      {issue.typeIconUrl && <img src={issue.typeIconUrl} alt={issue.type ?? ''} className="h-3.5 w-3.5 shrink-0" />}
      {issue.key}
      <ExternalLink className="h-3 w-3 shrink-0 text-slate-400" />
    </a>
  );
}

function StatusBadge({ issue }: { issue: Issue }) {
  return <span className={clsx('badge', STATUS_TONE[issue.statusCategory ?? 'other'] ?? STATUS_TONE.other)}>{issue.status ?? '—'}</span>;
}
