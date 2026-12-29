/** Workberry as a program: one window, the server behind it, a terminal, and git on this computer. */
import type { Editor, LocalProject } from '@workberry/core/desktop';
import { createEnvFile } from '@workberry/api/create-env';
import { app, clipboard, dialog, ipcMain, session, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { FrameState } from '../frame/bridge';
import { branchOf, createGit, makeBranch, readProject } from './git';
import { setMenu, type MenuActions } from './menu';
import { findPort } from './port';
import { editorAddress, findEditors, findGit, findShells } from './programs';
import { keepServer } from './server';
import { createStore } from './store';
import { createTerminals, type TerminalSize } from './terminals';
import { createWindow, type AppWindow } from './window';

/** On Windows the local folder: the usual one is copied to company servers, and a token should not be. */
const home = process.env.WORKBERRY_HOME ?? join(process.platform === 'win32' ? (process.env.LOCALAPPDATA ?? app.getPath('appData')) : app.getPath('appData'), 'Workberry');
const envFile = join(home, '.env');
mkdirSync(home, { recursive: true });
app.setName('Workberry');
app.setPath('userData', join(home, 'window'));
// Notifications on Windows belong to the program with this name; the installer uses the same.
if (process.platform === 'win32') app.setAppUserModelId('app.workberry.desktop');

/** The built-in database can be open once only, so a second start brings the first one to the front. */
if (app.requestSingleInstanceLock()) void app.whenReady().then(main);
else app.quit();

/** The network's proxy, which the window finds by itself and the server has to be told. */
async function proxyEnv(): Promise<Record<string, string>> {
  if (process.env.HTTPS_PROXY || process.env.https_proxy) return { NODE_USE_ENV_PROXY: '1' };
  const found = await session.defaultSession.resolveProxy('https://api.atlassian.com').catch(() => 'DIRECT');
  const [, kind, address] = /^(PROXY|HTTPS) (\S+?)(;|$)/.exec(found) ?? [];
  return address ? { HTTPS_PROXY: `${kind === 'HTTPS' ? 'https' : 'http'}://${address}`, NODE_USE_ENV_PROXY: '1' } : {};
}

function openInTextEditor(file: string): void {
  // Windows has no program for a file called .env and would only ask which one to use.
  const [program, args] =
    process.platform === 'win32' ? [join(process.env.SystemRoot ?? 'C:\\Windows', 'System32\\notepad.exe'), [file]] : process.platform === 'darwin' ? ['/usr/bin/open', ['-t', file]] : ['xdg-open', [file]];
  startProgram(program as string, args as string[]);
}

function startProgram(program: string, args: string[]): void {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('ELECTRON_')));
  const started = spawn(program, args, { detached: true, stdio: 'ignore', env });
  started.on('error', (error) => dialog.showErrorBox('Workberry', `${program} could not be started. ${error.message}`));
  started.unref();
}

async function main(): Promise<void> {
  const files = __dirname;
  const store = createStore(join(home, 'desktop.json'));
  await createEnvFile(join(files, 'env.example'), envFile);
  const git = createGit(findGit());
  const shells = findShells();
  const editors = findEditors(undefined, (scheme) => app.getApplicationNameForProtocol(`${scheme}://`) !== '');
  const known = editors.map(({ id, name }): Editor => ({ id, name }));
  const port = await findPort();
  const origin = `http://127.0.0.1:${port}`;
  const key = randomBytes(32).toString('base64url');

  const state: FrameState = {
    server: 'starting',
    project: null,
    projectProblem: null,
    editors: known,
    shells: shells.map(({ id, name }) => ({ id, name })),
    shell: store.get().shell,
    terminal: store.get().terminal,
    panel: { ...store.get().panel, open: store.get().panel.open && store.get().terminal },
  };
  const ui: AppWindow = createWindow({ origin, key, envFile, files, store });
  const send = (what: string, ...given: unknown[]) => {
    if (!ui.window.isDestroyed()) ui.window.webContents.send(`frame:${what}`, ...given);
  };
  const show = (change: Partial<FrameState> = {}) => {
    Object.assign(state, change);
    send('state', state);
  };

  // ---- The server ------------------------------------------------------------------------------
  const server = keepServer({
    entry: join(files, 'server/main.mjs'),
    home,
    env: { ...process.env, ...(await proxyEnv()) },
    own: { webDir: join(files, 'web'), key, port },
    onListening: (changed) => {
      show({ server: 'ready' });
      ui.showPage(changed).then(ui.revealPage, () => show({ server: 'trouble' }));
    },
    onTrouble: () => {
      ui.hidePage();
      show({ server: 'trouble' });
    },
  });
  const openLogs = () => void shell.openPath(join(home, 'logs'));

  // ---- The project folder ------------------------------------------------------------------------
  let reading: Promise<LocalProject | null> | null = null;
  /** Several things ask at once; they all get the same answer. */
  const project = () =>
    (reading ??= (async () => {
      const { folder } = store.get();
      if (!folder) return null;
      try {
        const read = await readProject(git, folder);
        show({ project: read, projectProblem: null });
        return read;
      } catch (error) {
        show({ project: null, projectProblem: (error as Error).message });
        return null;
      }
    })().finally(() => (reading = null)));

  const chooseProject = async (): Promise<LocalProject | null> => {
    const picked = await dialog.showOpenDialog(ui.window, {
      title: 'Choose your project folder',
      buttonLabel: 'Use this folder',
      defaultPath: store.get().folder ?? homedir(),
      properties: ['openDirectory'],
    });
    const [folder] = picked.filePaths;
    if (picked.canceled || !folder) return null;
    try {
      const read = await readProject(git, folder);
      store.set({ folder: read.folder });
      show({ project: read, projectProblem: null });
      return read;
    } catch (error) {
      await dialog.showMessageBox(ui.window, { type: 'warning', message: 'Workberry cannot make branches in this folder', detail: `${(error as Error).message}.` });
      return null;
    }
  };
  const openIn = (id: Editor['id']) => {
    const editor = editors.find((e) => e.id === id);
    const { folder } = store.get();
    if (!editor || !folder) return;
    if ('scheme' in editor) void shell.openExternal(editorAddress(editor.scheme, folder));
    else startProgram(editor.file, [...editor.args, folder]);
  };

  // ---- The terminal panel ------------------------------------------------------------------------
  let settled: NodeJS.Timeout | undefined;
  const terminals = createTerminals({
    load: () => createRequire(__filename)(join(files, '../pty')) as typeof import('node-pty'),
    onData: (id, data) => {
      send('terminal-data', id, data);
      // A command may have changed the branch: look once it has said all it has to say.
      clearTimeout(settled);
      settled = setTimeout(() => void project(), 700);
    },
    onExit: (id) => send('terminal-exit', id),
  });
  const setPanel = (wanted: FrameState['panel']) => {
    const panel = { ...wanted, open: wanted.open && state.terminal };
    store.set({ panel });
    show({ panel });
    if (panel.open) ui.window.webContents.focus();
    else ui.page.focus();
  };
  const openPanel = () => setPanel({ ...state.panel, open: true });
  const setTerminal = (on: boolean): boolean => {
    state.terminal = on;
    store.set({ terminal: on });
    if (!on) terminals.closeAll();
    setPanel(on ? state.panel : { ...state.panel, open: false });
    setMenu(menu, state);
    return on;
  };

  // ---- What the two pages may ask for ------------------------------------------------------------
  const fromPage = (event: IpcMainInvokeEvent) => event.sender === ui.page && event.senderFrame?.origin === origin;
  const fromFrame = (event: IpcMainInvokeEvent | IpcMainEvent) => event.sender === ui.window.webContents && event.senderFrame === ui.window.webContents.mainFrame;
  const page = (what: string, answer: (...given: never[]) => unknown) =>
    ipcMain.handle(`page:${what}`, (event, ...given) => {
      if (!fromPage(event)) throw new Error('Not for this page');
      return answer(...(given as never[]));
    });
  const frameAsks = (what: string, answer: (...given: never[]) => unknown) =>
    ipcMain.handle(`frame:${what}`, (event, ...given) => {
      if (!fromFrame(event)) throw new Error('Not for this page');
      return answer(...(given as never[]));
    });
  const frameSays = (what: string, act: (...given: never[]) => unknown) =>
    ipcMain.on(`frame:${what}`, (event, ...given) => {
      if (fromFrame(event)) act(...(given as never[]));
    });

  page('open-env-file', () => openInTextEditor(envFile));
  page('project', project);
  page('choose-project', chooseProject);
  page('branch-of', (issueKey: string) => {
    const { folder } = store.get();
    return folder ? branchOf(git, folder, String(issueKey)).catch(() => null) : null;
  });
  page('make-branch', async ({ name, base }: { name: string; base: string }) => {
    const { folder } = store.get();
    if (!folder) return { status: 'failed', note: null, error: 'No project folder is chosen' };
    const made = await makeBranch(git, folder, { name: String(name), base: String(base) });
    await project();
    return made;
  });
  page('editors', () => known);
  page('open-in', openIn);
  page('has-terminal', () => state.terminal);
  page('set-terminal', (on: boolean) => setTerminal(on === true));
  page('open-terminal', openPanel);

  frameSays('loaded', () => {
    show();
    void project();
  });
  frameSays('page-height', (height: number) => ui.setPageHeight(Number(height) || 0));
  frameSays('panel', (panel: FrameState['panel']) => setPanel({ open: Boolean(panel.open), height: Math.max(120, Math.round(Number(panel.height)) || 280) }));
  frameAsks('choose-project', async () => void (await chooseProject()));
  frameAsks('open-in', openIn);
  frameSays('retry', () => {
    show({ server: 'starting' });
    server.start();
  });
  frameSays('open-logs', openLogs);
  frameSays('copy', (text: string) => clipboard.writeText(String(text)));
  frameAsks('terminal-open', async (wanted: string | null, size: TerminalSize) => {
    if (!state.terminal) throw new Error('The terminal is turned off in Settings');
    const chosen = shells.find((s) => s.id === (wanted ?? store.get().shell)) ?? shells[0];
    if (!chosen) throw new Error('No shell was found on this computer');
    if (wanted) {
      store.set({ shell: chosen.id });
      show({ shell: chosen.id });
    }
    // A panel that was left open asks before the project folder has been read.
    const folder = (state.project ?? (await project()))?.folder ?? homedir();
    if (!state.terminal) throw new Error('The terminal is turned off in Settings');
    return { id: terminals.open(chosen, folder, size), name: chosen.name };
  });
  frameSays('terminal-write', (id: number, data: string) => terminals.write(id, String(data)));
  frameSays('terminal-resize', (id: number, size: TerminalSize) => terminals.resize(id, size));
  frameSays('terminal-close', (id: number) => terminals.close(id));

  const menu: MenuActions = {
    chooseProject: () => void chooseProject(),
    openEnvFile: () => openInTextEditor(envFile),
    reload: () => ui.page.reload(),
    zoom: (by) => ui.page.setZoomLevel(by === 0 ? 0 : Math.min(4, Math.max(-3, ui.page.getZoomLevel() + by * 0.5))),
    toggleTerminal: () => setPanel({ ...state.panel, open: !state.panel.open }),
    newTerminal: () => {
      const wasOpen = state.panel.open;
      openPanel();
      // An empty panel starts its first one by itself.
      if (wasOpen) send('terminal-new');
    },
    openLogs,
    devTools: () => ui.page.openDevTools({ mode: 'detach' }),
  };
  setMenu(menu, state);

  // ---- Coming and going --------------------------------------------------------------------------
  ui.window.on('focus', () => void project());
  app.on('second-instance', ui.toFront);
  app.on('window-all-closed', () => app.quit());
  let ended = false;
  app.on('before-quit', (event) => {
    if (ended) return;
    // First the database closes, then the program.
    event.preventDefault();
    terminals.closeAll();
    void server.stop().finally(() => {
      ended = true;
      app.quit();
    });
  });
  server.start();
}
