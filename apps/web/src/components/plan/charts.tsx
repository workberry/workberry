import type { PlanIssue } from '@workberry/api-client';
import { burndown, isDone, isOverPlan, plannedMinutes } from '@workberry/core/planning';
import { formatDateLabel, weekdayName } from '@workberry/core/time';
import clsx from 'clsx';
import { Check, TriangleAlert } from 'lucide-react';
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useWidth } from '../../lib/hooks';
import { periodOf } from '../../lib/period';
import { hours, plural, pointRate, sum, typeGroups, typePlural, type PlanDay, type PlanView } from '../../lib/planView';
import { TipBody, useTip } from '../../lib/tip';
import { ChartCard, LegendBox, LegendLine } from './ChartCard';
import { PersonBadge } from './PersonBadge';

const INK = '#0f172a';
const GRID = '#e7e7e7';
const GUIDE = '#94a3b8';
/** Progress is one neutral scale, so it is never mistaken for a person's colour. */
export const STATES = [
  { id: 'done', label: 'Done', color: '#334155' },
  { id: 'indeterminate', label: 'In progress', color: '#94a3b8' },
  { id: 'new', label: 'To do', color: '#dbe2ea' },
] as const;

export function stateOf(item: Pick<PlanIssue, 'statusCategory'>): (typeof STATES)[number]['id'] {
  return item.statusCategory === 'done' || item.statusCategory === 'indeterminate' ? item.statusCategory : 'new';
}

/** Round axis steps: 1, 2 or 5 times a power of ten. */
function ticks(max: number, count = 4): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw)!;
  const out = [];
  for (let v = 0; v < max + step; v += step) out.push(v);
  return out;
}

/** Invisible full-height columns that own hover and focus: one tab stop, arrow keys move between days. */
function DayHits({ days, x, width, height, top, onActive, content, label }: { days: ReadonlyArray<{ date: string }>; x: (i: number) => number; width: number; height: number; top: number; onActive: (i: number | null) => void; content: (i: number) => ReactNode; label: (i: number) => string }) {
  const tip = useTip();
  const [stop, setStop] = useState(0);
  const group = useRef<SVGGElement>(null);
  const onKey = (event: KeyboardEvent, i: number) => {
    const next = event.key === 'ArrowRight' ? i + 1 : event.key === 'ArrowLeft' ? i - 1 : null;
    if (next === null || next < 0 || next >= days.length) return;
    event.preventDefault();
    setStop(next);
    (group.current?.children[next] as SVGElement | undefined)?.focus();
  };
  return (
    <g ref={group}>
      {days.map((day, i) => {
        const bound = tip.bind(content(i));
        return (
          <rect
            key={day.date}
            x={x(i) - width / 2}
            y={top}
            width={width}
            height={height}
            fill="transparent"
            className="outline-none"
            role="img"
            aria-label={label(i)}
            tabIndex={i === Math.min(stop, days.length - 1) ? 0 : -1}
            onKeyDown={(e) => onKey(e, i)}
            onPointerMove={(e) => {
              onActive(i);
              bound.onPointerMove(e);
            }}
            onPointerLeave={() => {
              onActive(null);
              bound.onPointerLeave();
            }}
            onFocus={(e) => {
              onActive(i);
              bound.onFocus(e);
            }}
            onBlur={() => {
              onActive(null);
              bound.onBlur();
            }}
          />
        );
      })}
    </g>
  );
}

function DayAxis({ days, x, y, step, today }: { days: readonly PlanDay[]; x: (i: number) => number; y: number; step: number; today: string }) {
  // Thin out the labels when the days get narrower than their text.
  const every = step >= 34 ? 1 : step >= 17 ? 2 : 3;
  return (
    <g fontSize={11} textAnchor="middle">
      {days.map((day, i) =>
        i % every ? null : (
          <text key={day.date} x={x(i)} y={y} fill={day.date === today ? INK : '#666666'} fontWeight={day.date === today ? 600 : 400}>
            {step >= 34 && <tspan>{weekdayName(day.date)} </tspan>}
            {Number(day.date.slice(8))}
          </text>
        ),
      )}
    </g>
  );
}

export function BurndownChart({ view }: { view: PlanView }) {
  const period = periodOf(view.plan);
  const [ref, width] = useWidth<HTMLDivElement>();
  const [unit, setUnit] = useState<'hours' | 'tickets'>('hours');
  const [active, setActive] = useState<number | null>(null);
  const today = view.plan.today;
  const data = burndown(view.items, (item) => (unit === 'hours' ? (view.load.get(item.key) ?? 0) / 60 : 1), view.days, today);
  const color = view.people.length === 1 ? view.people[0]!.color.light : INK;
  const show = (value: number) => (unit === 'hours' ? hours(value * 60) : `${Math.round(value)}`);

  const height = 240;
  // Room on the right for the label beside the last dot.
  const pad = { left: 40, right: 64, top: 14, bottom: 26 };
  const step = (width - pad.left - pad.right) / Math.max(1, data.points.length);
  const scale = ticks(data.total);
  const max = scale.at(-1)!;
  const y = (value: number) => pad.top + (1 - value / max) * (height - pad.top - pad.bottom);
  /** Points sit at the end of each day; the left edge is the morning of the first one. */
  const x = (i: number) => pad.left + step * (i + 1);
  const ideal = [`${pad.left},${y(data.total)}`, ...data.points.map((p, i) => `${x(i)},${y(p.ideal)}`)].join(' ');
  const known = data.points.filter((p) => p.remaining !== null);
  const actual = [`${pad.left},${y(data.total)}`, ...known.map((p, i) => `${x(i)},${y(p.remaining!)}`)].join(' ');
  const last = known.at(-1);
  const ahead = last ? last.ideal - last.remaining! : 0;

  return (
    <ChartCard
      title="Burndown"
      subtitle={
        !last
          ? `${show(data.total)}${unit === 'tickets' ? ' tickets' : ''} to do when the ${period} starts`
          : Math.abs(ahead) < (unit === 'hours' ? 1 : 0.5)
            ? 'Right on the steady pace'
            : `${show(Math.abs(ahead))}${unit === 'tickets' ? ' tickets' : ''} ${ahead > 0 ? 'ahead of' : 'behind'} the steady pace${view.phase === 'after' ? ' at the end' : ''}`
      }
      action={
        <div className="flex rounded-md border border-slate-200 p-0.5 text-xs" role="group" aria-label="Count in">
          {(['hours', 'tickets'] as const).map((u) => (
            <button key={u} type="button" aria-pressed={unit === u} onClick={() => setUnit(u)} className={clsx('rounded px-2 py-0.5 capitalize', unit === u ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100')}>
              {u}
            </button>
          ))}
        </div>
      }
      legend={
        <>
          <LegendLine color={color} label={unit === 'hours' ? 'Planned hours left' : 'Tickets left'} />
          <LegendLine color={GUIDE} label="Steady pace, level on days off" dashed />
        </>
      }
      empty={data.total === 0 ? (unit === 'hours' && view.items.length ? 'None of these tickets has an estimate yet.' : `No tickets in this ${period}.`) : undefined}
      table={{ head: ['Day', 'Left', 'Steady pace'], rows: data.points.map((p) => [formatDateLabel(p.date), p.remaining === null ? '–' : show(p.remaining), show(p.ideal)]) }}
    >
      <div ref={ref}>
        {width > 0 && (
          <svg width={width} height={height} className="block overflow-visible">
            {view.days.map((day, i) =>
              day.capacityMinutes === 0 ? <rect key={day.date} x={x(i) - step} y={pad.top} width={step} height={height - pad.top - pad.bottom} fill="#f8fafc" /> : null,
            )}
            {scale.map((v) => (
              <g key={v}>
                <line x1={pad.left} x2={width - pad.right} y1={y(v)} y2={y(v)} stroke={v === 0 ? '#c2c2c2' : GRID} />
                <text x={pad.left - 8} y={y(v) + 4} textAnchor="end" fontSize={11} fill="#666666">
                  {v}
                </text>
              </g>
            ))}
            <polyline points={ideal} fill="none" stroke={GUIDE} strokeWidth={1.5} strokeDasharray="5 4" />
            {active !== null && <line x1={x(active)} x2={x(active)} y1={pad.top} y2={height - pad.bottom} stroke="#94a3b8" />}
            <polyline points={actual} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {known.map((p, i) => (i === known.length - 1 || i === active ? <circle key={p.date} cx={x(i)} cy={y(p.remaining!)} r={4.5} fill={color} stroke="#fff" strokeWidth={2} /> : null))}
            {last && (
              <text x={x(known.length - 1) + 9} y={y(last.remaining!) + 4} fontSize={12} fontWeight={600} fill={INK}>
                {show(last.remaining!)} left
              </text>
            )}
            <g transform={`translate(${-step / 2} 0)`}>
              <DayAxis days={view.days} x={x} y={height - 8} step={step} today={today} />
            </g>
            <DayHits
              days={data.points}
              x={x}
              width={step}
              top={pad.top}
              height={height - pad.top - pad.bottom}
              onActive={setActive}
              label={(i) => {
                const p = data.points[i]!;
                return `${formatDateLabel(p.date)}: ${p.remaining === null ? 'still to come' : `${show(p.remaining)} left`}, steady pace ${show(p.ideal)}`;
              }}
              content={(i) => {
                const p = data.points[i]!;
                const finished = view.items.filter((item) => isDone(item) && item.doneOn === p.date).length;
                return (
                  <TipBody
                    title={formatDateLabel(p.date)}
                    rows={[...(p.remaining === null ? [] : [{ color, value: show(p.remaining), label: 'left' }]), { color: GUIDE, value: show(p.ideal), label: 'steady pace' }]}
                    note={finished ? `${plural(finished, 'ticket')} finished` : undefined}
                  />
                );
              }}
            />
          </svg>
        )}
      </div>
    </ChartCard>
  );
}

/** What each person has planned against the hours they have. */
export function LoadChart({ view, onPerson }: { view: PlanView; onPerson: (id: string) => void }) {
  const period = periodOf(view.plan);
  const tip = useTip();
  const max = Math.max(...view.people.map((p) => Math.max(p.capacityMinutes, p.work.plannedMinutes)), 1);
  const pct = (minutes: number) => `${(minutes / max) * 100}%`;
  return (
    <ChartCard
      title="Planned work against capacity"
      subtitle={[pointRate(view.plan.minutesPerPoint), 'The upright mark is what each person can work.'].filter(Boolean).join('. ')}
      legend={
        <>
          <LegendBox color="#475569" label="Done" />
          <LegendBox color="#475569" label="Still to do" faded />
        </>
      }
      table={{
        head: ['Person', 'Capacity', 'Planned', 'Done', 'Logged', 'Tickets'],
        rows: view.people.map((p) => [p.person.displayName, hours(p.capacityMinutes), hours(p.work.plannedMinutes), hours(p.work.donePlannedMinutes), hours(p.loggedMinutes), p.work.tickets]),
      }}
    >
      <ul className="space-y-4">
        {view.people.map((p) => {
          const free = p.capacityMinutes - p.work.plannedMinutes;
          const todo = p.work.plannedMinutes - p.work.donePlannedMinutes;
          const missing = p.items.filter((i) => plannedMinutes(i) === null).length;
          return (
            <li key={p.person.accountId}>
              <button
                type="button"
                onClick={() => onPerson(p.person.accountId)}
                className="block w-full rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40"
                aria-label={`${p.person.displayName}: ${hours(p.work.plannedMinutes)} planned of ${hours(p.capacityMinutes)}. Show only their work`}
                {...tip.bind(
                  <TipBody
                    title={p.person.displayName}
                    rows={[
                      { color: p.color.light, value: hours(p.work.donePlannedMinutes), label: 'done' },
                      { color: p.color.light, value: hours(todo), label: 'still to do' },
                      { value: hours(p.capacityMinutes), label: 'capacity' },
                      { value: hours(p.loggedMinutes), label: `logged this ${period}` },
                    ]}
                    note={missing ? `${plural(missing, 'ticket')} without an estimate, not counted here` : undefined}
                  />,
                )}
              >
                <span className="flex items-center gap-2 text-sm">
                  <PersonBadge name={p.person.displayName} color={p.color} size="sm" />
                  <span className="min-w-0 flex-1 truncate font-medium text-slate-800">{p.person.displayName}</span>
                  <span className="text-xs text-slate-500 tabular-nums">
                    {hours(p.work.plannedMinutes)} of {hours(p.capacityMinutes)}
                  </span>
                  <span className={clsx('inline-flex w-24 items-center justify-end gap-1 text-xs font-medium tabular-nums', free < 0 ? 'text-rose-700' : 'text-slate-600')}>
                    {free < 0 && <TriangleAlert className="h-3.5 w-3.5" />}
                    {free < 0 ? `${hours(-free)} over` : p.person.dailyTargetMinutes === 0 ? 'no hours set' : `${hours(free)} free`}
                  </span>
                </span>
                <span className="relative mt-1.5 flex h-4 gap-0.5">
                  <span className="absolute inset-y-0 left-0 rounded bg-slate-100" style={{ width: pct(p.capacityMinutes) }} />
                  {p.work.donePlannedMinutes > 0 && <span className={clsx('relative h-full', todo > 0 ? '' : 'rounded-r')} style={{ width: pct(p.work.donePlannedMinutes), background: p.color.light }} />}
                  {todo > 0 && <span className="relative h-full rounded-r opacity-40" style={{ width: pct(todo), background: p.color.light }} />}
                  <span className="absolute -inset-y-1 w-0.5 bg-slate-900" style={{ left: `max(0px, calc(${pct(p.capacityMinutes)} - 2px))` }} />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </ChartCard>
  );
}

/** Hours logged per day, stacked by person, against what that day could hold. */
export function DailyLogChart({ view }: { view: PlanView }) {
  const period = periodOf(view.plan);
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const today = view.plan.today;
  const height = 240;
  const pad = { left: 40, right: 16, top: 14, bottom: 26 };
  const totals = view.days.map((day) => sum(view.people.map((p) => p.loggedByDay[day.date] ?? 0)) / 60);
  const scale = ticks(Math.max(...totals, ...view.days.map((d) => d.capacityMinutes / 60)));
  const max = scale.at(-1)!;
  const step = (width - pad.left - pad.right) / Math.max(1, view.days.length);
  const bar = Math.min(24, step * 0.6);
  const x = (i: number) => pad.left + step * (i + 0.5);
  const y = (value: number) => pad.top + (1 - value / max) * (height - pad.top - pad.bottom);
  const gap = view.capacityToDateMinutes - view.loggedMinutes;

  return (
    <ChartCard
      title="Time logged each day"
      subtitle={
        view.phase === 'before'
          ? undefined
          : `${hours(view.loggedMinutes)} logged of ${hours(view.capacityToDateMinutes)} expected${view.phase === 'after' ? '' : ' so far'}${gap > 0 ? `, ${hours(gap)} missing` : ''}`
      }
      legend={
        <>
          {view.people.length > 1 && view.people.map((p) => <LegendBox key={p.person.accountId} color={p.color.light} label={p.person.displayName} />)}
          <LegendLine color={INK} label="Expected that day" dashed />
        </>
      }
      empty={view.phase === 'before' ? `Nothing to show until the ${period} starts on ${formatDateLabel(view.sprint.startDate!)}.` : undefined}
      table={{
        head: ['Day', ...view.people.map((p) => p.person.displayName), 'Total', 'Expected'],
        rows: view.days.map((day, i) => [formatDateLabel(day.date), ...view.people.map((p) => hours(p.loggedByDay[day.date] ?? 0)), hours(totals[i]! * 60), hours(day.capacityMinutes)]),
      }}
    >
      <div ref={ref}>
        {width > 0 && (
          <svg width={width} height={height} className="block overflow-visible">
            {scale.map((v) => (
              <g key={v}>
                <line x1={pad.left} x2={width - pad.right} y1={y(v)} y2={y(v)} stroke={v === 0 ? '#c2c2c2' : GRID} />
                <text x={pad.left - 8} y={y(v) + 4} textAnchor="end" fontSize={11} fill="#666666">
                  {v}
                </text>
              </g>
            ))}
            {active !== null && <rect x={x(active) - step / 2} y={pad.top} width={step} height={height - pad.top - pad.bottom} fill="#0f172a" opacity={0.05} />}
            {view.days.map((day, i) => {
              let base = 0;
              const parts = view.people.map((p) => ({ p, value: (p.loggedByDay[day.date] ?? 0) / 60 })).filter((part) => part.value > 0);
              return (
                <g key={day.date}>
                  {parts.map(({ p, value }, index) => {
                    const top = y(base + value);
                    const bottom = y(base);
                    base += value;
                    const h = Math.max(1, bottom - top - (index ? 2 : 0));
                    const r = index === parts.length - 1 ? Math.min(4, h, bar / 2) : 0;
                    const left = x(i) - bar / 2;
                    return <path key={p.person.accountId} fill={p.color.light} d={`M${left},${top + h} V${top + r} Q${left},${top} ${left + r},${top} H${left + bar - r} Q${left + bar},${top} ${left + bar},${top + r} V${top + h} Z`} />;
                  })}
                  {day.capacityMinutes > 0 && <line x1={x(i) - step / 2 + 2} x2={x(i) + step / 2 - 2} y1={y(day.capacityMinutes / 60)} y2={y(day.capacityMinutes / 60)} stroke={INK} strokeWidth={1.5} strokeDasharray="4 3" />}
                </g>
              );
            })}
            <DayAxis days={view.days} x={x} y={height - 8} step={step} today={today} />
            <DayHits
              days={view.days}
              x={x}
              width={step}
              top={pad.top}
              height={height - pad.top - pad.bottom}
              onActive={setActive}
              label={(i) => `${formatDateLabel(view.days[i]!.date)}: ${hours(totals[i]! * 60)} logged, ${hours(view.days[i]!.capacityMinutes)} expected`}
              content={(i) => {
                const day = view.days[i]!;
                return (
                  <TipBody
                    title={formatDateLabel(day.date)}
                    rows={[
                      ...view.people.map((p) => ({ color: p.color.light, value: hours(p.loggedByDay[day.date] ?? 0), label: `${p.person.displayName}${p.offByDay[day.date] ? ' (off)' : ''}` })),
                      { value: hours(day.capacityMinutes), label: day.kind === 'weekend' ? 'expected, weekend' : day.kind === 'holiday' ? 'expected, holiday' : 'expected' },
                    ]}
                  />
                );
              }}
            />
          </svg>
        )}
      </div>
    </ChartCard>
  );
}

/** Bugs, stories, tasks and sub-tasks by how far along they are. */
export function TypeChart({ view, onType }: { view: PlanView; onType: (type: string) => void }) {
  const period = periodOf(view.plan);
  const tip = useTip();
  const groups = typeGroups(view.items);
  const max = Math.max(...groups.map((g) => g.items.length), 1);
  const count = (items: PlanIssue[], state: string) => items.filter((i) => stateOf(i) === state).length;
  return (
    <ChartCard
      title="Tickets by type"
      subtitle={`${plural(view.work.doneTickets, 'ticket')} done of ${view.work.tickets}`}
      legend={STATES.map((s) => (
        <LegendBox key={s.id} color={s.color} label={s.label} />
      ))}
      empty={groups.length ? undefined : `No tickets in this ${period}.`}
      table={{ head: ['Type', ...STATES.map((s) => s.label), 'Total'], rows: groups.map((g) => [typePlural(g.type), ...STATES.map((s) => count(g.items, s.id)), g.items.length]) }}
    >
      <ul className="space-y-3">
        {groups.map((g) => {
          const icon = g.items.find((i) => i.typeIconUrl)?.typeIconUrl;
          return (
            <li key={g.type}>
              <button
                type="button"
                onClick={() => onType(g.type)}
                className="block w-full rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40"
                aria-label={`${typePlural(g.type)}: ${STATES.map((s) => `${count(g.items, s.id)} ${s.label.toLowerCase()}`).join(', ')}. Open the list`}
                {...tip.bind(<TipBody title={typePlural(g.type)} rows={STATES.map((s) => ({ color: s.color, value: count(g.items, s.id), label: s.label.toLowerCase() }))} />)}
              >
                <span className="flex items-center gap-2 text-sm">
                  {icon && <img src={icon} alt="" className="h-4 w-4" />}
                  <span className="flex-1 font-medium text-slate-800">{typePlural(g.type)}</span>
                  <span className="text-xs text-slate-500 tabular-nums">
                    {count(g.items, 'done')} of {g.items.length} done
                  </span>
                </span>
                <span className="mt-1.5 flex h-3.5 gap-0.5" style={{ width: `${(g.items.length / max) * 100}%` }}>
                  {STATES.map((s) => {
                    const n = count(g.items, s.id);
                    return n ? <span key={s.id} className="h-full last:rounded-r" style={{ flex: n, background: s.color }} /> : null;
                  })}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </ChartCard>
  );
}

/** One person's tickets: time logged against time planned. */
export function EffortChart({ view, onIssue }: { view: PlanView; onIssue: (issue: PlanIssue) => void }) {
  const period = periodOf(view.plan);
  const tip = useTip();
  const LIMIT = 9;
  const rows = view.items
    .map((item) => ({ item, planned: plannedMinutes(item) ?? 0 }))
    .filter((r) => r.planned > 0 || r.item.loggedMinutes > 0)
    .sort((a, b) => Math.max(b.planned, b.item.loggedMinutes) - Math.max(a.planned, a.item.loggedMinutes));
  const shown = rows.slice(0, LIMIT);
  const max = Math.max(...shown.map((r) => Math.max(r.planned, r.item.loggedMinutes)), 1);
  const color = view.people[0]?.color.light ?? INK;
  return (
    <ChartCard
      title="Logged against planned"
      subtitle={rows.length > LIMIT ? `The ${LIMIT} largest of ${rows.length} tickets` : `Each ticket in the ${period}`}
      legend={
        <>
          <LegendBox color={color} label="Logged" />
          <LegendBox color="#e2e8f0" label="Planned" />
        </>
      }
      empty={rows.length ? undefined : 'No ticket has an estimate or logged time yet.'}
      table={{ head: ['Ticket', 'Logged', 'Planned'], rows: rows.map((r) => [`${r.item.key} ${r.item.summary}`, hours(r.item.loggedMinutes), r.planned ? hours(r.planned) : '–']) }}
    >
      <ul className="space-y-2.5">
        {shown.map(({ item, planned }) => {
          const over = isOverPlan(item);
          return (
            <li key={item.key}>
              <button
                type="button"
                onClick={() => onIssue(item)}
                className="block w-full rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40"
                {...tip.bind(<TipBody title={`${item.key} ${item.summary}`} rows={[{ color, value: hours(item.loggedMinutes), label: 'logged' }, { value: planned ? hours(planned) : 'Not planned', label: planned ? 'planned' : '' }]} note={item.status} />)}
              >
                <span className="flex items-center gap-2 text-xs">
                  {isDone(item) && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-700" aria-label="Done" />}
                  <span className="min-w-0 flex-1 truncate text-slate-700">
                    <span className="font-medium text-slate-900">{item.key}</span> {item.summary}
                  </span>
                  <span className={clsx('shrink-0 tabular-nums', over ? 'inline-flex items-center gap-1 font-medium text-rose-700' : 'text-slate-500')}>
                    {over && <TriangleAlert className="h-3 w-3" />}
                    {hours(item.loggedMinutes)} / {planned ? hours(planned) : '–'}
                  </span>
                </span>
                <span className="relative mt-1 block h-2.5">
                  <span className="absolute inset-y-0 left-0 rounded-r bg-slate-200" style={{ width: `${(planned / max) * 100}%` }} />
                  <span className="absolute inset-y-0.5 left-0 rounded-r" style={{ width: `${(item.loggedMinutes / max) * 100}%`, background: color }} />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </ChartCard>
  );
}
