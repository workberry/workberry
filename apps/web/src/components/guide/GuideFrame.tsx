/** The whole way from an empty folder to the first day, with the step someone is on beside it. */
import clsx from 'clsx';
import { AlertCircle, Check } from 'lucide-react';
import type { ReactNode } from 'react';

export const STEPS = [
  { id: 'file', when: 'first', title: 'Make the env file' },
  { id: 'jira', when: 'first', title: 'Connect Jira' },
  { id: 'database', when: 'first', title: 'Database' },
  { id: 'project', when: 'then', title: 'Project and team' },
  { id: 'people', when: 'then', title: 'People' },
  { id: 'day', when: 'then', title: 'Your day' },
  { id: 'extras', when: 'later', title: 'Extras' },
] as const;

export type StepId = (typeof STEPS)[number]['id'];
export type StepState = 'done' | 'wrong' | 'open';

const WHEN = [
  { id: 'first', title: 'First', where: 'in the env file' },
  { id: 'then', title: 'Then', where: 'on this screen' },
  { id: 'later', title: 'Later', where: 'only if you want' },
] as const;

interface GuideFrameProps {
  current: StepId;
  states: Partial<Record<StepId, StepState>>;
  /** Steps that can be opened from the list. */
  open?: Partial<Record<StepId, () => void>>;
  /** Top right: sign out, skip. */
  actions?: ReactNode;
  children: ReactNode;
}

export function GuideFrame({ current, states, open = {}, actions, children }: GuideFrameProps) {
  const index = STEPS.findIndex((step) => step.id === current);
  const { title, where } = WHEN.find((w) => w.id === STEPS[index]!.when)!;
  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:py-12">
      <header className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Set up Workberry</h1>
          <p className="mt-1 text-sm text-slate-600 md:hidden">
            Step {index + 1} of {STEPS.length} · {title}, {where}
          </p>
        </div>
        <div className="flex shrink-0 gap-1">{actions}</div>
      </header>
      <div className="grid gap-8 md:grid-cols-[13rem_minmax(0,1fr)]">
        <nav aria-label="Setup steps" className="hidden space-y-5 text-sm md:block">
          {WHEN.map((when) => (
            <section key={when.id}>
              <h2 className="px-2 text-slate-600">
                <span className="font-semibold text-slate-900">{when.title}</span> {when.where}
              </h2>
              <ol className="mt-1.5 space-y-0.5">
                {STEPS.map((step, i) => step.when === when.id && <RailItem key={step.id} number={i + 1} title={step.title} state={states[step.id] ?? 'open'} current={step.id === current} onOpen={open[step.id]} />)}
              </ol>
            </section>
          ))}
        </nav>
        <main className="card min-w-0 p-5 sm:p-6">{children}</main>
      </div>
    </div>
  );
}

function RailItem({ number, title, state, current, onOpen }: { number: number; title: string; state: StepState; current: boolean; onOpen: (() => void) | undefined }) {
  const content = (
    <>
      <span
        className={clsx(
          'flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums',
          state === 'done' ? 'bg-emerald-100 text-emerald-800' : state === 'wrong' ? 'bg-rose-100 text-rose-700' : current ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-600',
        )}
      >
        {state === 'done' ? <Check className="h-3.5 w-3.5" aria-label="done" /> : state === 'wrong' ? <AlertCircle className="h-3.5 w-3.5" aria-label="needs a look" /> : number}
      </span>
      {title}
    </>
  );
  const look = clsx('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left', current ? 'bg-white font-medium text-slate-900 shadow-sm ring-1 ring-slate-200' : 'text-slate-600');
  return (
    <li aria-current={current ? 'step' : undefined}>
      {onOpen && !current ? (
        <button type="button" className={clsx(look, 'hover:bg-slate-100 hover:text-slate-900')} onClick={onOpen}>
          {content}
        </button>
      ) : (
        <span className={look}>{content}</span>
      )}
    </li>
  );
}

export function StepHeading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-5">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children && <div className="mt-1 max-w-prose text-sm text-slate-600">{children}</div>}
    </div>
  );
}
