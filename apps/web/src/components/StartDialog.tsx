import type { Issue, StartPlan } from '@workberry/api-client';
import type { LocalProject } from '@workberry/core/desktop';
import { isBranchName, namesIssue, startState } from '@workberry/core/planning';
import { CheckCircle2, CircleAlert, CircleDashed, Copy, ExternalLink } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { useStartPlan, useStartStatus, useStartWork, type StartOutcome } from '../api';
import { desktop, useChooseProject, useEditors, useHasTerminal, useLocalBranch, useLocalProject } from '../lib/desktop';
import { LoadError } from './LoadError';
import { Modal } from './Modal';
import { Route } from './MoveDialog';
import { errorMessage } from './Toast';

type Branch = { name: string; base: string };

/** Moves one ticket to the status the team starts work in and creates its branch, or hands over the commands that do. */
export function StartDialog({ issue, onClose }: { issue: Issue; onClose: () => void }) {
  const plan = useStartPlan(issue.key);
  const project = useLocalProject();
  const localBranch = useLocalBranch(issue.key);
  const start = useStartWork();
  const startStatus = useStartStatus();
  const known = plan.data && (!desktop || (!project.isPending && !localBranch.isPending));
  /** What was asked for last, to come back to after a failure. */
  const [tried, setTried] = useState<Branch | null>(null);

  const again = async () => {
    // The ticket may have moved although the branch failed.
    await Promise.all([plan.refetch(), ...(desktop ? [project.refetch(), localBranch.refetch()] : [])]);
    start.reset();
  };

  return (
    <Modal title={startState(issue, startStatus) === 'start' ? `Start ${issue.key}` : `Branch for ${issue.key}`} description={<span className="text-slate-800">{issue.summary}</span>} busy={start.isPending} onClose={onClose}>
      {!known && !plan.isError && <p className="text-sm text-slate-500">Asking Jira where the ticket is…</p>}
      <LoadError query={plan} what="the ticket" />
      {known &&
        plan.data &&
        (start.data ? (
          <Outcome plan={plan.data} result={start.data} project={project.data ?? null} onClose={onClose} onAgain={again} />
        ) : (
          <StartForm
            plan={plan.data}
            project={project.data ?? null}
            localBranch={localBranch.data ?? null}
            assigned={issue.assigneeAccountId !== null}
            busy={start.isPending}
            error={start.isError ? errorMessage(start.error) : null}
            tried={tried}
            onStart={(branch) => {
              setTried(branch);
              start.mutate({ key: issue.key, branch });
            }}
            onClose={onClose}
          />
        ))}
    </Modal>
  );
}

function StartForm({
  plan,
  project,
  localBranch,
  assigned,
  busy,
  error,
  tried,
  onStart,
  onClose,
}: {
  plan: StartPlan;
  /** The desktop app only: the folder branches are made in, and the one this ticket has there. */
  project: LocalProject | null;
  localBranch: string | null;
  assigned: boolean;
  busy: boolean;
  error: string | null;
  tried: Branch | null;
  onStart: (branch: Branch | null) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(tried?.name ?? localBranch ?? plan.branch.name);
  /** Null until someone types: the folder can still change, and brings its own. */
  const [typedBase, setBase] = useState<string | null>(tried?.base ?? null);
  const base = typedBase ?? project?.base ?? plan.branch.base;
  const [wanted, setWanted] = useState(true);
  const choose = useChooseProject();

  const moves = plan.move === 'ready';
  /** In the desktop app with git on this computer, elsewhere on GitHub. Where neither can, people get the commands. */
  const automatic = desktop ? project !== null : plan.branch.automatic;
  const creates = automatic && wanted;
  const there = localBranch !== null && name === localBranch;
  const nameProblem = !isBranchName(name)
    ? 'Use letters, digits, dots, dashes and slashes, without spaces.'
    : !namesIssue(name, plan.key)
      ? `Keep ${plan.key} in the name, in capitals, so Jira links the branch to the ticket.`
      : null;
  const baseProblem = isBranchName(base) ? null : 'That is not a branch name.';
  const blocked = creates && Boolean(nameProblem ?? baseProblem);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (blocked || busy || (!moves && !creates)) return;
    // Without a token nothing is created, but the answer keeps the commands on screen.
    onStart(creates || (!desktop && !automatic && !nameProblem && !baseProblem) ? { name, base } : null);
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <section>
        <h3 className="label">Status</h3>
        {plan.move === 'ready' && <Route from={plan.from} path={plan.path} />}
        {plan.move === 'already' && <p className="mt-0.5 text-sm text-slate-700">Already {plan.target}</p>}
        {plan.move === 'past' && <p className="mt-0.5 text-sm text-slate-700">Stays {plan.from}: it is already past {plan.target}</p>}
        {plan.move === 'unknown' && <p className="mt-0.5 text-sm text-amber-700">Stays {plan.from}. {plan.note}</p>}
        {moves && !assigned && <p className="mt-1 text-xs text-amber-700">Nobody is assigned to this ticket, and starting it does not assign it.</p>}
      </section>

      <section>
        {automatic ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <label className="flex items-center gap-2 text-sm font-medium text-slate-800">
              <input type="checkbox" checked={wanted} onChange={(e) => setWanted(e.target.checked)} disabled={busy} />
              {there ? 'Switch to its branch' : 'Create a branch'} in {project ? project.name : plan.branch.repo}
            </label>
            {project && (
              <button type="button" className="text-xs text-indigo-700 hover:underline" onClick={() => void choose()} disabled={busy} title={project.folder}>
                Other folder
              </button>
            )}
          </div>
        ) : desktop ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-slate-600">
              <span className="font-medium text-slate-800">Branch.</span> Choose the folder with your code, and Workberry makes it there.
            </p>
            <button type="button" className="btn btn-sm" onClick={() => void choose()} disabled={busy}>
              Choose folder
            </button>
          </div>
        ) : (
          <p className="text-sm text-slate-600">
            <span className="font-medium text-slate-800">Branch.</span> Workberry has no GitHub token to create it with, so run these two lines in your copy of the code.
          </p>
        )}
        {(creates || (!desktop && !automatic)) && (
          <div className="mt-2 space-y-3">
            <label className="block">
              <span className="label">Branch name</span>
              <input className="input mt-1 w-full font-mono sm:text-xs" value={name} onChange={(e) => setName(e.target.value.trimStart().replace(/\s+/g, '-'))} disabled={busy} spellCheck={false} autoCapitalize="off" aria-invalid={nameProblem !== null} />
              {nameProblem && <span className="mt-1 block text-xs text-rose-700">{nameProblem}</span>}
            </label>
            {!there && (
              <label className="block">
                <span className="label">Start from</span>
                <input className="input mt-1 w-full font-mono sm:w-64 sm:text-xs" value={base} onChange={(e) => setBase(e.target.value.trim())} disabled={busy} spellCheck={false} autoCapitalize="off" aria-invalid={baseProblem !== null} />
                {baseProblem && <span className="mt-1 block text-xs text-rose-700">{baseProblem}</span>}
              </label>
            )}
            {project && project.changes > 0 && project.branch !== name && (
              <p className="text-xs text-amber-700">
                {project.changes === 1 ? 'One changed file is' : `${project.changes} changed files are`} not committed on {project.branch ?? 'the current state'}. {project.changes === 1 ? 'It comes' : 'They come'} along to this branch.
              </p>
            )}
            {!automatic && !nameProblem && !baseProblem && <Commands lines={newBranch(name, base)} />}
          </div>
        )}
      </section>

      {error && <p className="text-sm text-rose-700">Could not start: {error}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          {moves || automatic ? 'Cancel' : 'Close'}
        </button>
        {(moves || automatic) && (
          <button type="submit" className="btn btn-primary" disabled={blocked || busy || (!moves && !creates)}>
            {busy ? 'Starting…' : !moves ? (there ? 'Switch branch' : 'Create branch') : creates ? 'Start work' : `Move to ${plan.target}`}
          </button>
        )}
      </div>
    </form>
  );
}

function Outcome({ plan, result, project, onClose, onAgain }: { plan: StartPlan; result: StartOutcome; project: LocalProject | null; onClose: () => void; onAgain: () => void }) {
  const { move, branch } = result;
  const failed = move?.ok === false || branch?.status === 'failed';
  const here = branch?.status === 'created' || branch?.status === 'exists';
  return (
    <div className="space-y-4">
      <ul className="space-y-3 text-sm">
        {move && (
          <Line ok={move.ok}>
            {move.ok ? `${result.key} is now ${move.to}` : `${result.key} is still ${move.to}`}
            {move.error && <Reason>{move.error}</Reason>}
          </Line>
        )}
        {!move && plan.move === 'ready' && <Line ok={null}>The status was left alone: someone moved {result.key} in the meantime</Line>}
        {branch && branch.status !== 'manual' && (
          <Line ok={branch.status !== 'failed'}>
            {branch.status === 'created' && <>Branch created from {branch.base}</>}
            {branch.status === 'exists' && (project ? <>The branch was already there</> : <>The branch was already there and was left as it is</>)}
            {branch.status === 'failed' && <>The branch was not created</>}
            <span className="mt-0.5 block font-mono text-xs break-all text-slate-600">{branch.name}</span>
            {project && here && <span className="mt-0.5 block text-xs text-slate-500">{project.name} is on it now.</span>}
            {branch.note && <span className="mt-0.5 block text-xs text-amber-700">{branch.note}</span>}
            {branch.error && <Reason>{branch.error}</Reason>}
            {branch.url && (
              <a href={branch.url} target="_blank" rel="noreferrer" className="mt-0.5 inline-flex items-center gap-1 text-xs text-indigo-700 hover:underline">
                Open on GitHub <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </Line>
        )}
      </ul>
      {project && here && <OpenProject />}
      {branch && !desktop && (
        <div>
          <p className="mb-1 text-xs text-slate-500">{here ? 'To work on it, in your copy of the code:' : 'To create the branch yourself, in your copy of the code:'}</p>
          <Commands lines={here ? ['git fetch origin', `git switch ${branch.name}`] : newBranch(branch.name, branch.base)} />
        </div>
      )}
      <div className="flex items-center justify-end gap-2">
        {failed && (
          <button type="button" className="btn" onClick={onAgain}>
            Back
          </button>
        )}
        <button type="button" className="btn btn-primary" onClick={onClose} autoFocus>
          Done
        </button>
      </div>
    </div>
  );
}

/** The ticket's branch is checked out, so what comes next is the code. */
function OpenProject() {
  const editors = useEditors();
  const terminal = useHasTerminal();
  return (
    <div className="flex flex-wrap gap-2">
      {editors.data?.map((editor) => (
        <button key={editor.id} type="button" className="btn btn-sm" onClick={() => void desktop?.openIn(editor.id)}>
          Open in {editor.name}
        </button>
      ))}
      {terminal.data && (
        <button type="button" className="btn btn-sm" onClick={() => void desktop?.openTerminal()}>
          Open the terminal
        </button>
      )}
    </div>
  );
}

const newBranch = (name: string, base: string) => ['git fetch origin', `git switch --no-track -c ${name} origin/${base}`];

function Line({ ok, children }: { ok: boolean | null; children: ReactNode }) {
  const Icon = ok === null ? CircleDashed : ok ? CheckCircle2 : CircleAlert;
  return (
    <li className="flex items-start gap-2.5 text-slate-800">
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${ok === null ? 'text-slate-400' : ok ? 'text-emerald-600' : 'text-rose-600'}`} />
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}

const Reason = ({ children }: { children: ReactNode }) => <span className="mt-0.5 block text-xs text-rose-700">{children}</span>;

/** Commands to paste into a terminal: one per line, since not every shell knows `&&`. */
function Commands({ lines }: { lines: string[] }) {
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const text = lines.join('\n');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('yes');
    } catch {
      setCopied('no');
    }
    window.setTimeout(() => setCopied(null), 2500);
  };
  return (
    <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
      <pre className="font-mono text-xs leading-5 break-all whitespace-pre-wrap text-slate-800 select-all">{text}</pre>
      <button type="button" className="btn btn-sm mt-2" onClick={copy} aria-live="polite">
        <Copy className="h-3 w-3" />
        {copied === 'yes' ? 'Copied' : copied === 'no' ? 'Select and copy it by hand' : 'Copy'}
      </button>
    </div>
  );
}
