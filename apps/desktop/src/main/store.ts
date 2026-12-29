/** What the desktop app remembers between starts. Nothing secret: that is in the env file. */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface Remembered {
  /** The project folder. */
  folder: string | null;
  /** Which shell new terminals use. */
  shell: string | null;
  /** Whether there is a terminal at all. */
  terminal: boolean;
  panel: { open: boolean; height: number };
  window: { width: number; height: number; x?: number; y?: number; maximized: boolean };
}

const AT_FIRST: Remembered = { folder: null, shell: null, terminal: true, panel: { open: false, height: 280 }, window: { width: 1360, height: 900, maximized: false } };

export function createStore(file: string) {
  let kept = AT_FIRST;
  try {
    const read = JSON.parse(readFileSync(file, 'utf8')) as Partial<Remembered>;
    kept = { ...AT_FIRST, ...read, panel: { ...AT_FIRST.panel, ...read.panel }, window: { ...AT_FIRST.window, ...read.window } };
  } catch {
    // Not there yet, or damaged: start afresh.
  }
  return {
    get: () => kept,
    set: (change: Partial<Remembered>) => {
      kept = { ...kept, ...change };
      mkdirSync(dirname(file), { recursive: true });
      // In one step, so that a crash cannot leave half a file.
      writeFileSync(`${file}.new`, JSON.stringify(kept, null, 2));
      renameSync(`${file}.new`, file);
    },
  };
}
export type Store = ReturnType<typeof createStore>;
