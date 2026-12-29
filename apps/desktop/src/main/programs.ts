/**
 * Where git, the shells and the editors are on this computer. Always as a full path: given only a
 * name, Windows first looks in the folder it works in, and would run a `git.exe` that someone put
 * into a project.
 */
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';
import type { Editor } from '@workberry/core/desktop';

export interface Computer {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  home: string;
  exists: (path: string) => boolean;
}

export const thisComputer: Computer = { platform: process.platform, env: process.env, home: homedir(), exists: existsSync };

const pathsOf = (computer: Computer) => (computer.platform === 'win32' ? win32 : posix);

function onPath(file: string, computer: Computer): string | null {
  const paths = pathsOf(computer);
  const folders = (computer.env.PATH ?? computer.env.Path ?? '').split(paths.delimiter).map((folder) => folder.replace(/^"|"$/g, ''));
  return firstThere(folders.filter((folder) => paths.isAbsolute(folder)).map((folder) => paths.join(folder, file)), computer);
}

const firstThere = (files: string[], computer: Computer) => files.find((file) => computer.exists(file)) ?? null;

/** The same file under each of the folders Windows installs programs in. */
function installed(file: string, { env }: Computer): string[] {
  const roots = [env.LOCALAPPDATA && win32.join(env.LOCALAPPDATA, 'Programs'), env.ProgramFiles, env['ProgramFiles(x86)']];
  return roots.filter((root): root is string => Boolean(root)).map((root) => win32.join(root, file));
}

export function findGit(computer: Computer = thisComputer): string | null {
  if (computer.platform !== 'win32') return onPath('git', computer) ?? firstThere(['/usr/bin/git', '/opt/homebrew/bin/git', '/usr/local/bin/git'], computer);
  return onPath('git.exe', computer) ?? firstThere(installed('Git\\cmd\\git.exe', computer), computer);
}

export interface Shell {
  id: string;
  name: string;
  file: string;
  args: string[];
}

/** The best one first. */
export function findShells(computer: Computer = thisComputer): Shell[] {
  if (computer.platform !== 'win32') {
    const file = computer.env.SHELL ?? (computer.platform === 'darwin' ? '/bin/zsh' : '/bin/bash');
    return [{ id: 'own', name: posix.basename(file), file, args: ['-l'] }];
  }
  const system = win32.join(computer.env.SystemRoot ?? 'C:\\Windows', 'System32');
  const git = findGit(computer);
  // git.exe is in cmd, bin or mingw64\bin of the folder Git was installed in.
  const gitFolders = git ? [1, 2].map((up) => win32.join(win32.dirname(git), ...Array<string>(up).fill('..'))) : [];
  const found: Array<Omit<Shell, 'file'> & { file: string | null }> = [
    { id: 'pwsh', name: 'PowerShell 7', file: onPath('pwsh.exe', computer) ?? firstThere(installed('PowerShell\\7\\pwsh.exe', computer), computer), args: ['-NoLogo'] },
    { id: 'powershell', name: 'PowerShell', file: win32.join(system, 'WindowsPowerShell\\v1.0\\powershell.exe'), args: ['-NoLogo'] },
    { id: 'git-bash', name: 'Git Bash', file: firstThere(gitFolders.map((folder) => win32.join(folder, 'bin\\bash.exe')), computer), args: ['--login', '-i'] },
    { id: 'cmd', name: 'Command Prompt', file: win32.join(system, 'cmd.exe'), args: [] },
  ];
  return found.filter((shell): shell is Shell => shell.file !== null && computer.exists(shell.file));
}

const EDITORS: ReadonlyArray<Editor & { scheme: string; windows: string; onPath: string; up: string; mac: string; command: string }> = [
  { id: 'cursor', name: 'Cursor', scheme: 'cursor', windows: 'cursor\\Cursor.exe', onPath: 'cursor.cmd', up: '..\\..\\..\\Cursor.exe', mac: 'Cursor.app', command: 'cursor' },
  { id: 'vscode', name: 'VS Code', scheme: 'vscode', windows: 'Microsoft VS Code\\Code.exe', onPath: 'code.cmd', up: '..\\Code.exe', mac: 'Visual Studio Code.app', command: 'code' },
];

/** How an editor is opened: a program to start with a folder, or the address it answers to. */
export type FoundEditor = Editor & ({ file: string; args: string[] } | { scheme: string });

/** `answers` says whether some program has registered itself for an address like `cursor://`. */
export function findEditors(computer: Computer = thisComputer, answers: (scheme: string) => boolean = () => false): FoundEditor[] {
  return EDITORS.flatMap((editor): FoundEditor[] => {
    const known = { id: editor.id, name: editor.name };
    if (computer.platform === 'darwin') {
      const file = firstThere([posix.join('/Applications', editor.mac), posix.join(computer.home, 'Applications', editor.mac)], computer);
      if (file) return [{ ...known, file: '/usr/bin/open', args: ['-a', file] }];
    } else if (computer.platform === 'win32') {
      // Installed somewhere else, its command is still on the PATH, in a folder of the program.
      const command = onPath(editor.onPath, computer);
      const file = firstThere([...installed(editor.windows, computer), ...(command ? [win32.join(win32.dirname(command), editor.up)] : [])], computer);
      if (file) return [{ ...known, file, args: [] }];
    } else {
      const file = onPath(editor.command, computer);
      if (file) return [{ ...known, file, args: [] }];
    }
    return answers(editor.scheme) ? [{ ...known, scheme: editor.scheme }] : [];
  });
}

/** `C:\code\app` → `cursor://file/C:/code/app/`, which the editors open as a folder. */
export function editorAddress(scheme: string, folder: string): string {
  const path = folder.replaceAll('\\', '/').replace(/^\/|\/$/g, '');
  return `${scheme}://file/${path.split('/').map((part) => encodeURIComponent(part).replace(/^([A-Za-z])%3A$/, '$1:')).join('/')}/`;
}
