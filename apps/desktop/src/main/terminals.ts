/** The shells behind the terminal panel. */
import type { IPty } from 'node-pty';
import type { Shell } from './programs';

export interface TerminalSize {
  cols: number;
  rows: number;
}

type Pty = Pick<typeof import('node-pty'), 'spawn'>;

interface TerminalOptions {
  /** Loaded at the first terminal, so that a problem with it leaves the rest of Workberry working. */
  load: () => Pty;
  onData: (id: number, data: string) => void;
  onExit: (id: number) => void;
}

/** What the desktop app sets for its own processes would confuse programs started from a terminal. */
function shellEnv(): Record<string, string> {
  return Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined && !/^(ELECTRON_|NODE_USE_ENV_PROXY$|WORKBERRY_)/.test(entry[0])));
}

const sane = ({ cols, rows }: TerminalSize): TerminalSize => ({ cols: Math.min(1000, Math.max(2, Math.floor(cols) || 80)), rows: Math.min(500, Math.max(1, Math.floor(rows) || 24)) });

export function createTerminals({ load, onData, onExit }: TerminalOptions) {
  const open = new Map<number, IPty>();
  let last = 0;
  return {
    open: (shell: Shell, folder: string, size: TerminalSize): number => {
      const id = ++last;
      const terminal = load().spawn(shell.file, shell.args, { name: 'xterm-256color', cwd: folder, env: shellEnv(), ...sane(size) });
      open.set(id, terminal);
      terminal.onData((data) => onData(id, data));
      terminal.onExit(() => {
        if (open.delete(id)) onExit(id);
      });
      return id;
    },
    write: (id: number, data: string) => open.get(id)?.write(data),
    resize: (id: number, size: TerminalSize) => {
      const { cols, rows } = sane(size);
      try {
        open.get(id)?.resize(cols, rows);
      } catch {
        // It ended a moment ago.
      }
    },
    close: (id: number) => {
      const terminal = open.get(id);
      open.delete(id);
      terminal?.kill();
    },
    closeAll: () => {
      for (const terminal of open.values()) terminal.kill();
      open.clear();
    },
  };
}
