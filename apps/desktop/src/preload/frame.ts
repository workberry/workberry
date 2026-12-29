import { contextBridge, ipcRenderer } from 'electron';
import type { Frame, FrameState } from '../frame/bridge';

const tell = (what: string, ...given: unknown[]) => ipcRenderer.send(`frame:${what}`, ...given);
const ask = (what: string, ...given: unknown[]) => ipcRenderer.invoke(`frame:${what}`, ...given);
const hear = <T extends unknown[]>(what: string, listener: (...given: T) => void) => void ipcRenderer.on(`frame:${what}`, (_event, ...given) => listener(...(given as T)));

const frame: Frame = {
  // `10.0.26100` → 26100
  windowsBuild: process.platform === 'win32' ? Number(process.getSystemVersion().split('.')[2]) || null : null,
  onState: (listener) => hear<[FrameState]>('state', listener),
  loaded: () => tell('loaded'),
  pageHeight: (height) => tell('page-height', height),
  setPanel: (panel) => tell('panel', panel),
  chooseProject: () => ask('choose-project'),
  openIn: (editor) => ask('open-in', editor),
  retry: () => tell('retry'),
  openLogs: () => tell('open-logs'),
  terminal: {
    open: (shell, size) => ask('terminal-open', shell, size),
    write: (id, data) => tell('terminal-write', id, data),
    resize: (id, size) => tell('terminal-resize', id, size),
    close: (id) => tell('terminal-close', id),
    onData: (listener) => hear<[number, string]>('terminal-data', listener),
    onExit: (listener) => hear<[number]>('terminal-exit', listener),
    onNew: (listener) => hear<[]>('terminal-new', listener),
  },
  copy: (text) => tell('copy', text),
};

contextBridge.exposeInMainWorld('frame', frame);
