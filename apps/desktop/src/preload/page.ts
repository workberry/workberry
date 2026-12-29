/** The few things the Workberry page may ask of this computer. None of them runs text the page made up. */
import type { DesktopApp } from '@workberry/core/desktop';
import { contextBridge, ipcRenderer } from 'electron';

const ask = (what: string, ...given: unknown[]) => ipcRenderer.invoke(`page:${what}`, ...given);

const app: DesktopApp = {
  envFile: process.argv.find((arg) => arg.startsWith('--env-file='))?.slice('--env-file='.length) ?? '.env',
  openEnvFile: () => ask('open-env-file'),
  project: () => ask('project'),
  chooseProject: () => ask('choose-project'),
  branchOf: (issueKey) => ask('branch-of', issueKey),
  makeBranch: (branch) => ask('make-branch', branch),
  editors: () => ask('editors'),
  openIn: (editor) => ask('open-in', editor),
  hasTerminal: () => ask('has-terminal'),
  setTerminal: (on) => ask('set-terminal', on),
  openTerminal: () => ask('open-terminal'),
};

contextBridge.exposeInMainWorld('workberry', app);
