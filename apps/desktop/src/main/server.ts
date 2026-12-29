/** Keeps Workberry's server running next to the window: starts it, starts it again, ends it cleanly. */
import { utilityProcess, type UtilityProcess } from 'electron';
import { createWriteStream, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { RESTART, type FromServer, type ToServer } from '../server/messages';

const STOP_MS = 5_000;
/** This many crashes within a minute, and it is not going to work by itself. */
const TOO_MANY = 3;

export interface ServerOptions {
  entry: string;
  /** Holds the env file, the built-in database and the logs. */
  home: string;
  env: Record<string, string | undefined>;
  own: { webDir: string; key: string; port: number };
  /** `changed`: it started again because the env file is a different one now. */
  onListening: (changed: boolean) => void;
  /** It ended by itself again and again. */
  onTrouble: () => void;
}

/** One file per start of the app, and the one before it. */
function openLog(home: string) {
  mkdirSync(join(home, 'logs'), { recursive: true });
  const file = join(home, 'logs/workberry.log');
  try {
    renameSync(file, join(home, 'logs/workberry.before.log'));
  } catch {
    // The first start.
  }
  return createWriteStream(file, { mode: 0o600 });
}

export function keepServer(options: ServerOptions) {
  const log = openLog(options.home);
  let child: UtilityProcess | null = null;
  let ending = false;
  let crashes: number[] = [];

  const start = (changed = false) => {
    const started = utilityProcess.fork(options.entry, [], { cwd: options.home, env: options.env as NodeJS.ProcessEnv, stdio: 'pipe', serviceName: 'Workberry server' });
    child = started;
    started.stdout?.pipe(log, { end: false });
    started.stderr?.pipe(log, { end: false });
    started.on('message', (message: FromServer) => {
      if (message.type === 'listening') options.onListening(changed);
    });
    started.once('exit', (code) => {
      child = null;
      if (ending) return;
      if (code === RESTART) return start(true);
      log.write(`The server ended with ${code}\n`);
      const now = Date.now();
      crashes = [...crashes.filter((at) => now - at < 60_000), now];
      if (crashes.length >= TOO_MANY) return options.onTrouble();
      setTimeout(() => ending || child || start(), 1_000);
    });
    started.postMessage({ type: 'start', own: options.own } satisfies ToServer);
  };

  return {
    start: () => {
      crashes = [];
      if (!child) start();
    },
    /** Resolves when the database is closed, or after a while without that. */
    stop: async () => {
      ending = true;
      const last = child;
      if (!last) return;
      const gone = new Promise<void>((resolve) => last.once('exit', () => resolve()));
      last.postMessage({ type: 'stop' } satisfies ToServer);
      const timer = setTimeout(() => last.kill(), STOP_MS);
      await gone;
      clearTimeout(timer);
    },
  };
}
