/**
 * The window. It holds two pages that cannot reach each other: the frame, which comes with the
 * program and has the terminal, and above it Workberry. Workberry shows text that other people wrote in
 * Jira, so it never gets near a shell.
 */
import { KEY_HEADER } from '@workberry/api/window';
import { app, BrowserWindow, screen, session, shell, WebContentsView, type WebContents } from 'electron';
import { join } from 'node:path';
import type { Store } from './store';

const BAR_HEIGHT = 30;

/** Links out of Workberry open in the browser people use every day, where they are signed in. */
function openOutside(address: string): void {
  if (URL.canParse(address) && ['https:', 'http:', 'mailto:'].includes(new URL(address).protocol)) void shell.openExternal(address);
}

/** A page stays where it is: whatever leads somewhere else is opened outside. */
function keepIn(contents: WebContents, origin: string | null): void {
  const inside = (address: string) => origin !== null && URL.canParse(address) && new URL(address).origin === origin;
  const leave = (event: { preventDefault: () => void; url: string }) => {
    if (inside(event.url)) return;
    event.preventDefault();
    openOutside(event.url);
  };
  contents.on('will-navigate', leave);
  contents.on('will-redirect', leave);
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: 'deny' };
  });
}

/** Where the window was, unless that screen is not connected any more. */
function lastPlace(store: Store) {
  const { width, height, x, y } = store.get().window;
  if (x === undefined || y === undefined) return { width, height };
  const seen = screen.getAllDisplays().some(({ workArea: a }) => x < a.x + a.width - 80 && x + width > a.x + 80 && y >= a.y - 10 && y < a.y + a.height - 80);
  return seen ? { width, height, x, y } : { width, height };
}

export interface WindowOptions {
  origin: string;
  key: string;
  envFile: string;
  /** The folder with the built files. */
  files: string;
  store: Store;
}

export function createWindow({ origin, key, envFile, files, store }: WindowOptions) {
  const safe = { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false };
  const window = new BrowserWindow({
    ...lastPlace(store),
    minWidth: 760,
    minHeight: 480,
    title: 'Workberry',
    backgroundColor: '#f8fafc',
    show: false,
    ...(process.platform === 'darwin' ? {} : { icon: join(files, 'icon.png') }),
    webPreferences: { ...safe, preload: join(files, 'preload-frame.cjs') },
  });
  if (store.get().window.maximized) window.maximize();
  window.once('ready-to-show', () => window.show());

  const own = session.fromPartition('persist:workberry');
  // The server answers only requests with this key, and only requests to the server carry it.
  own.webRequest.onBeforeSendHeaders({ urls: [`${origin}/*`] }, (details, callback) => callback({ requestHeaders: { ...details.requestHeaders, [KEY_HEADER]: key } }));
  const allowed = new Set(['notifications', 'clipboard-sanitized-write']);
  own.setPermissionRequestHandler((_contents, permission, callback, { requestingUrl }) => callback(allowed.has(permission) && new URL(requestingUrl).origin === origin));
  own.setPermissionCheckHandler((_contents, permission, asking) => allowed.has(permission) && asking.replace(/\/$/, '') === origin);

  const page = new WebContentsView({
    webPreferences: {
      ...safe,
      session: own,
      preload: join(files, 'preload-page.cjs'),
      additionalArguments: [`--env-file=${envFile}`],
      // A check-in is announced also while the window is minimised or behind another one.
      backgroundThrottling: false,
    },
  });
  page.setBackgroundColor('#f8fafc');
  page.setVisible(false);
  window.contentView.addChildView(page);
  keepIn(page.webContents, origin);
  keepIn(window.webContents, null);

  let pageHeight = window.getContentBounds().height - BAR_HEIGHT;
  const layOut = () => {
    const { width, height } = window.getContentBounds();
    page.setBounds({ x: 0, y: 0, width, height: Math.max(0, Math.min(pageHeight, height)) });
  };
  layOut();

  let saving: NodeJS.Timeout | undefined;
  const remember = () => {
    clearTimeout(saving);
    saving = setTimeout(() => {
      if (!window.isDestroyed()) store.set({ window: { ...window.getNormalBounds(), maximized: window.isMaximized() } });
    }, 500);
  };
  for (const event of ['resize', 'move', 'maximize', 'unmaximize'] as const) window.on(event as 'resize', remember);
  window.on('close', () => clearTimeout(saving));
  window.on('page-title-updated', (event) => event.preventDefault());

  void window.loadFile(join(files, 'frame/index.html'));

  return {
    window,
    page: page.webContents,
    setPageHeight: (height: number) => {
      pageHeight = Math.round(height);
      layOut();
    },
    /** Shows Workberry once it is drawn. One that is on screen stays as it is, half-written text included, unless `anew`. */
    showPage: async (anew: boolean) => {
      if (page.webContents.getURL().startsWith(origin)) return anew ? page.webContents.reload() : undefined;
      await page.webContents.loadURL(origin);
      page.setVisible(true);
      page.webContents.focus();
    },
    hidePage: () => page.setVisible(false),
    revealPage: () => page.setVisible(true),
    toFront: () => {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
      app.focus({ steal: true });
    },
  };
}
export type AppWindow = ReturnType<typeof createWindow>;
