/** What is found on a computer, among it a Windows one that these tests do not run on. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findPort } from '../src/main/port';
import { editorAddress, findEditors, findGit, findShells, type Computer } from '../src/main/programs';
import { createStore } from '../src/main/store';

const LOCAL = 'C:\\Users\\asha\\AppData\\Local';
const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const CMD = 'C:\\Windows\\System32\\cmd.exe';

function windows(files: string[], path = 'C:\\Windows\\system32;C:\\Windows'): Computer {
  const there = new Set(files.map((file) => file.toLowerCase()));
  return {
    platform: 'win32',
    env: { PATH: path, SystemRoot: 'C:\\Windows', LOCALAPPDATA: LOCAL, ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)' },
    home: 'C:\\Users\\asha',
    exists: (file) => there.has(file.toLowerCase()),
  };
}

describe('on Windows', () => {
  it('finds git on the PATH or where its installer puts it', () => {
    expect(findGit(windows(['D:\\tools\\Git\\cmd\\git.exe'], 'C:\\Windows;"D:\\tools\\Git\\cmd"'))).toBe('D:\\tools\\Git\\cmd\\git.exe');
    expect(findGit(windows(['C:\\Program Files\\Git\\cmd\\git.exe']))).toBe('C:\\Program Files\\Git\\cmd\\git.exe');
    expect(findGit(windows([`${LOCAL}\\Programs\\Git\\cmd\\git.exe`]))).toBe(`${LOCAL}\\Programs\\Git\\cmd\\git.exe`);
    expect(findGit(windows([]))).toBeNull();
  });

  it('never takes a program from the folder it happens to work in', () => {
    expect(findGit(windows(['git.exe', '.\\git.exe', 'bin\\git.exe'], '.;bin;;C:\\Windows'))).toBeNull();
  });

  it('offers the shells that are there, the newest PowerShell first', () => {
    const all = windows(['C:\\Program Files\\PowerShell\\7\\pwsh.exe', POWERSHELL, CMD, 'C:\\Program Files\\Git\\cmd\\git.exe', 'C:\\Program Files\\Git\\bin\\bash.exe']);
    expect(findShells(all).map((s) => s.name)).toEqual(['PowerShell 7', 'PowerShell', 'Git Bash', 'Command Prompt']);
    expect(findShells(all)[2]).toMatchObject({ file: 'C:\\Program Files\\Git\\bin\\bash.exe', args: ['--login', '-i'] });
    expect(findShells(windows([POWERSHELL, CMD])).map((s) => s.id)).toEqual(['powershell', 'cmd']);
    const inner = windows([POWERSHELL, 'D:\\Git\\mingw64\\bin\\git.exe', 'D:\\Git\\bin\\bash.exe'], 'D:\\Git\\mingw64\\bin');
    expect(findShells(inner).map((s) => s.id)).toEqual(['powershell', 'git-bash']);
  });

  it('finds the editors for one person, for everyone, and somewhere else', () => {
    const own = windows([`${LOCAL}\\Programs\\cursor\\Cursor.exe`, `${LOCAL}\\Programs\\Microsoft VS Code\\Code.exe`]);
    expect(findEditors(own)).toEqual([
      { id: 'cursor', name: 'Cursor', file: `${LOCAL}\\Programs\\cursor\\Cursor.exe`, args: [] },
      { id: 'vscode', name: 'VS Code', file: `${LOCAL}\\Programs\\Microsoft VS Code\\Code.exe`, args: [] },
    ]);
    expect(findEditors(windows(['C:\\Program Files\\Microsoft VS Code\\Code.exe'])).map((e) => e.id)).toEqual(['vscode']);
    const moved = windows(
      ['E:\\apps\\cursor\\resources\\app\\bin\\cursor.cmd', 'E:\\apps\\cursor\\Cursor.exe', 'E:\\apps\\code\\bin\\code.cmd', 'E:\\apps\\code\\Code.exe'],
      'E:\\apps\\cursor\\resources\\app\\bin;E:\\apps\\code\\bin',
    );
    expect(findEditors(moved)).toMatchObject([{ file: 'E:\\apps\\cursor\\Cursor.exe' }, { file: 'E:\\apps\\code\\Code.exe' }]);
    expect(findEditors(windows([]))).toEqual([]);
  });

  it('falls back to the address an editor has registered', () => {
    expect(findEditors(windows([]), (scheme) => scheme === 'cursor')).toEqual([{ id: 'cursor', name: 'Cursor', scheme: 'cursor' }]);
    expect(editorAddress('cursor', 'C:\\Users\\asha\\my shop #2')).toBe('cursor://file/C:/Users/asha/my%20shop%20%232/');
    expect(editorAddress('vscode', '/Users/asha/shop')).toBe('vscode://file/Users/asha/shop/');
  });
});

it('finds the editors and the shell of a Mac', () => {
  const mac: Computer = { platform: 'darwin', env: { SHELL: '/bin/zsh', PATH: '/usr/bin:/bin' }, home: '/Users/asha', exists: (file) => ['/usr/bin/git', '/Users/asha/Applications/Cursor.app'].includes(file) };
  expect(findGit(mac)).toBe('/usr/bin/git');
  expect(findShells(mac)).toEqual([{ id: 'own', name: 'zsh', file: '/bin/zsh', args: ['-l'] }]);
  expect(findEditors(mac)).toEqual([{ id: 'cursor', name: 'Cursor', file: '/usr/bin/open', args: ['-a', '/Users/asha/Applications/Cursor.app'] }]);
});

it('keeps its port when it can, and takes the next when it is in use', async () => {
  const first = await findPort(47_300);
  const busy = createServer().listen(first, '127.0.0.1');
  await new Promise((resolve) => busy.once('listening', resolve));
  try {
    expect(await findPort(first)).toBeGreaterThan(first);
    expect(await findPort(first, 1)).toBeGreaterThan(0);
  } finally {
    busy.close();
  }
});

it('remembers between starts, and forgets a damaged file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'workberry-store-'));
  const file = join(dir, 'new', 'desktop.json');
  createStore(file).set({ folder: '/code/shop' });
  createStore(file).set({ panel: { open: true, height: 300 } });
  expect(createStore(file).get()).toMatchObject({ folder: '/code/shop', panel: { open: true, height: 300 }, shell: null });
  expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ folder: '/code/shop' });
  writeFileSync(file, '{"folder": "/co');
  expect(createStore(file).get()).toMatchObject({ folder: null, panel: { open: false } });
  rmSync(dir, { recursive: true });
});
