/** The desktop app only: what belongs to this computer rather than to the team. */
import { desktop, useChooseProject, useHasTerminal, useLocalProject, useSetTerminal } from '../../lib/desktop';

export function ComputerCard() {
  const project = useLocalProject();
  const choose = useChooseProject();
  const terminal = useHasTerminal();
  const setTerminal = useSetTerminal();
  if (!desktop) return null;
  return (
    <section className="card p-5">
      <h2 className="text-lg font-semibold">This computer</h2>
      <dl className="mt-4 space-y-4 text-sm">
        <div>
          <dt className="label">Project folder</dt>
          <dd className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className={project.data ? 'font-mono text-xs break-all text-slate-800' : 'text-slate-600'}>{project.data?.folder ?? 'None yet. “Start work” makes the ticket’s branch in it.'}</span>
            <button type="button" className="btn btn-sm" onClick={() => void choose()}>
              {project.data ? 'Change' : 'Choose folder'}
            </button>
          </dd>
        </div>
        <div>
          <dt className="label">Env file, with your Jira token</dt>
          <dd className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="font-mono text-xs break-all text-slate-800">{desktop.envFile}</span>
            <button type="button" className="btn btn-sm" onClick={() => void desktop?.openEnvFile()}>
              Open
            </button>
          </dd>
        </div>
        <div>
          <dt className="label">Terminal</dt>
          <dd className="mt-1">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={terminal.data ?? true} disabled={terminal.data === undefined} onChange={(e) => void setTerminal(e.target.checked)} />
              Show the terminal under Workberry
            </label>
            <span className="mt-1 block text-xs text-slate-500">Without it Workberry starts no command line on this computer. Turning it off ends what is running in it.</span>
          </dd>
        </div>
      </dl>
    </section>
  );
}
