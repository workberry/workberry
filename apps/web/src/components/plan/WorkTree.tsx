import type { Plan, PlanIssue } from '@workberry/api-client';
import { CHECKS, buildPlanTree, checksFor, isDone, isWorkItem, personColor, plannedMinutes, type CheckId, type PlanNode } from '@workberry/core/planning';
import { formatDateLabel } from '@workberry/core/time';
import clsx from 'clsx';
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Pencil, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { periodOf } from '../../lib/period';
import { hours, plural, typeGroups, typePlural, type PlanView } from '../../lib/planView';
import { CheckBadge, CheckChip } from './checks';
import { STATES, stateOf } from './charts';
import { PersonBadge } from './PersonBadge';
import { Segmented } from './Timeline';

type Node = PlanNode<PlanIssue>;

/** Initiatives, epics, stories and sub-tasks, with totals rolled up and problems flagged. */
export function WorkTree({
  plan,
  view,
  who,
  type,
  check,
  onType,
  onCheck,
  onIssue,
}: {
  plan: Plan;
  view: PlanView;
  who: string | undefined;
  type: string | undefined;
  check: string | undefined;
  onType: (type: string | undefined) => void;
  onCheck: (check: string | undefined) => void;
  onIssue: (issue: PlanIssue) => void;
}) {
  const [scope, setScope] = useState<'sprint' | 'open'>('sprint');
  const [hideDone, setHideDone] = useState(false);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const { today } = plan;

  /** Whose work and which sprint; the type and check filters count within this. */
  const base = useMemo(() => {
    const core = new Set(plan.people.map((p) => p.accountId));
    return plan.issues.filter((i) => {
      if (!isWorkItem(i)) return false;
      if (scope === 'sprint' ? !i.sprintIds.includes(view.sprint.id) : isDone(i)) return false;
      if (hideDone && isDone(i)) return false;
      if (who) return i.assigneeAccountId === who;
      // Unassigned tickets of the sprint belong here too: someone has to take them.
      return i.assigneeAccountId === null || core.has(i.assigneeAccountId);
    });
  }, [plan, scope, view.sprint.id, hideDone, who]);

  const counts = useMemo(() => {
    const out = new Map<CheckId, number>();
    for (const item of base) for (const id of checksFor(item, today)) out.set(id, (out.get(id) ?? 0) + 1);
    return out;
  }, [base, today]);

  const text = q.trim().toLowerCase();
  const { tree, matches } = useMemo(() => {
    const byKey = new Map(plan.issues.map((i) => [i.key, i]));
    const matching = base.filter(
      (i) => (!type || (i.type ?? 'Other') === type) && (!check || (checksFor(i, today) as string[]).includes(check)) && (!text || `${i.key} ${i.summary}`.toLowerCase().includes(text)),
    );
    const hit = new Set(matching.map((i) => i.key));
    const keep = new Map(matching.map((i) => [i.key, i]));
    for (const item of matching) {
      let parent = item.parentKey ? byKey.get(item.parentKey) : undefined;
      while (parent && !keep.has(parent.key)) {
        keep.set(parent.key, parent);
        parent = parent.parentKey ? byKey.get(parent.parentKey) : undefined;
      }
    }
    return { tree: buildPlanTree([...keep.values()], (i) => hit.has(i.key)), matches: hit };
  }, [plan.issues, base, type, check, text, today]);

  const filtered = Boolean(type || check || text);
  const isOpen = (node: Node) => open[node.item.key] ?? (filtered || node.item.hierarchyLevel >= 1);
  const parents = useMemo(() => {
    const out: string[] = [];
    const walk = (nodes: Node[]) => nodes.forEach((n) => n.children.length && (out.push(n.item.key), walk(n.children)));
    walk(tree);
    return out;
  }, [tree]);
  const setAll = (value: boolean) => setOpen(Object.fromEntries(parents.map((key) => [key, value])));

  const roots = tree.filter((n) => n.item.hierarchyLevel >= 1);
  const loose = tree.filter((n) => n.item.hierarchyLevel < 1);

  return (
    <section className="card overflow-hidden" aria-label="Work tree">
      <div className="space-y-2.5 border-b border-slate-200 px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Segmented
            label="Which tickets"
            options={[
              { id: 'sprint', label: `This ${periodOf(plan)}` },
              { id: 'open', label: 'All open work' },
            ]}
            value={scope}
            onChange={setScope}
          />
          <label className="relative block min-w-40 flex-1 sm:max-w-64">
            <Search className="pointer-events-none absolute top-2 left-2.5 h-4 w-4 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a ticket" aria-label="Find a ticket" className="input w-full py-1 pl-8" />
          </label>
          <label className="flex items-center gap-1.5 text-xs text-slate-600">
            <input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} />
            Hide done
          </label>
          <span className="text-xs text-slate-500 tabular-nums">{plural(matches.size, 'ticket')}</span>
          <span className="flex gap-1 sm:ml-auto">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAll(true)}>
              <ChevronsUpDown className="h-3.5 w-3.5" /> Open all
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAll(false)}>
              <ChevronsDownUp className="h-3.5 w-3.5" /> Fold all
            </button>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {typeGroups(base).map((g) => (
            <button
              key={g.type}
              type="button"
              aria-pressed={type === g.type}
              onClick={() => onType(type === g.type ? undefined : g.type)}
              className={clsx('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium', type === g.type ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300')}
            >
              {g.items[0]?.typeIconUrl && <img src={g.items[0].typeIconUrl} alt="" className="h-3.5 w-3.5" />}
              {typePlural(g.type)}
              <span className="tabular-nums opacity-70">{g.items.length}</span>
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-slate-200" />
          {CHECKS.filter((c) => counts.get(c.id) || check === c.id).map((c) => (
            <CheckChip key={c.id} id={c.id} count={counts.get(c.id) ?? 0} active={check === c.id} onClick={() => onCheck(check === c.id ? undefined : c.id)} />
          ))}
        </div>
      </div>

      {tree.length === 0 ? (
        <p className="p-10 text-center text-sm text-slate-500">No tickets match these filters.</p>
      ) : (
        <div role="tree" aria-label="Tickets by epic">
          <div className="hidden items-center gap-3 py-1.5 pr-4 pl-10 text-[11px] font-medium text-slate-500 lg:flex" aria-hidden>
            <span className="flex-1">Ticket</span>
            <span className="w-40">Who</span>
            <span className="w-32">Status</span>
            <span className="flex items-center gap-2 px-1.5">
              <span className="w-24 text-right">Logged / planned</span>
              <span className="w-20 text-right">Due</span>
              <span className="w-3" />
            </span>
          </div>
          {roots.map((node) => (
            <Branch key={node.item.key} node={node} depth={0} plan={plan} matches={matches} isOpen={isOpen} onToggle={(key, value) => setOpen((o) => ({ ...o, [key]: value }))} onIssue={onIssue} />
          ))}
          {loose.length > 0 && (
            <>
              {roots.length > 0 && <div className="border-t border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-600">Without an epic</div>}
              {loose.map((node) => (
                <Branch key={node.item.key} node={node} depth={0} plan={plan} matches={matches} isOpen={isOpen} onToggle={(key, value) => setOpen((o) => ({ ...o, [key]: value }))} onIssue={onIssue} />
              ))}
            </>
          )}
        </div>
      )}
    </section>
  );
}

function Branch({ node, depth, plan, matches, isOpen, onToggle, onIssue }: { node: Node; depth: number; plan: Plan; matches: ReadonlySet<string>; isOpen: (node: Node) => boolean; onToggle: (key: string, value: boolean) => void; onIssue: (issue: PlanIssue) => void }) {
  const { item, children, rollup } = node;
  const expanded = children.length > 0 && isOpen(node);
  const group = item.hierarchyLevel >= 1;
  /** Shown only to say where a match belongs. */
  const context = !group && !matches.has(item.key);
  const person = plan.people.find((p) => p.accountId === item.assigneeAccountId);
  const checks = context ? [] : checksFor(item, plan.today);
  const planned = plannedMinutes(item);

  return (
    <div role="treeitem" aria-expanded={children.length ? expanded : undefined} aria-level={depth + 1}>
      <div className={clsx('flex items-center gap-2 border-t border-slate-100 py-2 pr-4 text-sm', group ? 'bg-slate-50' : 'hover:bg-indigo-50/40', context && 'opacity-60')} style={{ paddingLeft: 8 + depth * 22 }}>
        <button type="button" onClick={() => onToggle(item.key, !expanded)} disabled={!children.length} aria-label={`${expanded ? 'Fold' : 'Open'} ${item.key}`} className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-500 hover:bg-slate-200 disabled:invisible">
          {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </button>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5 lg:flex-row lg:items-center lg:gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              {item.typeIconUrl && <img src={item.typeIconUrl} alt={item.type ?? ''} title={item.type ?? ''} className="h-4 w-4 shrink-0" />}
              <a href={item.jiraUrl} target="_blank" rel="noreferrer" className={clsx('shrink-0 text-xs hover:text-indigo-700 hover:underline', group ? 'text-slate-500' : 'font-medium text-slate-700')} title="Open in Jira">
                {item.key}
              </a>
              <span className={clsx('truncate', group ? 'font-semibold text-slate-900' : 'text-slate-800', isDone(item) && !group && 'text-slate-500')} title={item.summary}>
                {item.summary}
              </span>
            </div>
            {checks.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {checks.map((c) => (
                  <CheckBadge key={c} id={c} />
                ))}
              </div>
            )}
          </div>
          {group ? (
            <div className="flex shrink-0 items-center gap-3 text-xs text-slate-600 tabular-nums">
              <span className="hidden h-1.5 w-28 overflow-hidden sm:block rounded-full bg-slate-200">
                <span className="block h-full rounded-full bg-slate-700" style={{ width: `${rollup.tickets ? (rollup.doneTickets / rollup.tickets) * 100 : 0}%` }} />
              </span>
              <span className="whitespace-nowrap sm:w-24">
                {rollup.doneTickets} of {rollup.tickets} done
              </span>
              <span className="whitespace-nowrap sm:w-36 sm:text-right">
                {hours(rollup.loggedMinutes)} logged of {hours(rollup.plannedMinutes)}
              </span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5 lg:w-40">
                {item.assigneeAccountId ? <PersonBadge name={item.assigneeDisplayName ?? ''} color={personColor(person?.color)} size="sm" /> : <span className="h-5 w-5 rounded-full border border-dashed border-slate-400" />}
                <span className="truncate">{item.assigneeDisplayName ?? 'Unassigned'}</span>
              </span>
              <span className="inline-flex items-center gap-1.5 lg:w-32">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: STATES.find((s) => s.id === stateOf(item))!.color }} />
                <span className="truncate" title={item.status ?? ''}>
                  {item.status ?? '–'}
                </span>
              </span>
              <button type="button" onClick={() => onIssue(item)} className="inline-flex items-center gap-2 rounded px-1.5 py-1 tabular-nums outline-none hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-indigo-500/40" title="Set points and dates" aria-label={`Set points and dates of ${item.key}`}>
                <span className="lg:w-24 lg:text-right">
                  {hours(item.loggedMinutes)} / {planned === null ? '–' : hours(planned)}
                </span>
                <span className={clsx('lg:w-20 lg:text-right', !item.dueDate && 'text-slate-400')}>{item.dueDate ? formatDateLabel(item.dueDate) : 'no due date'}</span>
                <Pencil className="h-3 w-3 text-slate-400" />
              </button>
            </div>
          )}
        </div>
      </div>
      {expanded && (
        <div role="group">
          {children.map((child) => (
            <Branch key={child.item.key} node={child} depth={depth + 1} plan={plan} matches={matches} isOpen={isOpen} onToggle={onToggle} onIssue={onIssue} />
          ))}
        </div>
      )}
    </div>
  );
}
