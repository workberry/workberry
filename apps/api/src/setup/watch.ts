/**
 * Starts Workberry again when the env file says something else. `tsx watch` does that for source
 * files only: it skips every file whose name begins with a dot, whatever it is told to include. So
 * a changed env file is passed on as a change of the script it runs.
 */
import { utimesSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { ENV_FILE, loadEnv, type Env } from '../config/env';

interface WatchOptions {
  file?: string;
  everyMs?: number;
  restart?: () => void;
}

export function restartWhenEnvChanges(inUse: Env, { file = ENV_FILE, everyMs = 1000, restart = touchScript }: WatchOptions = {}): () => void {
  const timer = setInterval(() => {
    if (isDeepStrictEqual(settingsNow(file), inUse)) return;
    clearInterval(timer);
    restart();
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}

/** Null for a file that Workberry cannot start with: the setup guide says why after the restart. */
function settingsNow(file: string): Env | null {
  try {
    return loadEnv({}, file);
  } catch {
    return null;
  }
}

function touchScript(): void {
  const now = new Date();
  utimesSync(process.argv[1]!, now, now);
}
