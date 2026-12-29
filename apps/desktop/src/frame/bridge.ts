/** What the frame around the Workberry page (terminal, bottom bar) and the main process say to each other. */
import type { Editor, LocalProject } from '@workberry/core/desktop';

export interface FrameState {
  server: 'starting' | 'ready' | 'trouble';
  project: LocalProject | null;
  /** Why the chosen folder cannot be read. */
  projectProblem: string | null;
  editors: Editor[];
  shells: Array<{ id: string; name: string }>;
  shell: string | null;
  /** Whether there is a terminal at all; Settings turns it off. */
  terminal: boolean;
  panel: { open: boolean; height: number };
}

export interface Frame {
  /** The build of Windows, or null on another system. */
  windowsBuild: number | null;
  onState: (listener: (state: FrameState) => void) => void;
  /** Ready to be told the state. */
  loaded: () => void;
  /** How much of the window's height is left for the page. */
  pageHeight: (height: number) => void;
  setPanel: (panel: { open: boolean; height: number }) => void;
  chooseProject: () => Promise<void>;
  openIn: (editor: Editor['id']) => Promise<void>;
  /** Tries to start Workberry again. */
  retry: () => void;
  openLogs: () => void;
  terminal: {
    open: (shell: string | null, size: { cols: number; rows: number }) => Promise<{ id: number; name: string }>;
    write: (id: number, data: string) => void;
    resize: (id: number, size: { cols: number; rows: number }) => void;
    close: (id: number) => void;
    onData: (listener: (id: number, data: string) => void) => void;
    onExit: (listener: (id: number) => void) => void;
    /** The menu asks for one more. */
    onNew: (listener: () => void) => void;
  };
  copy: (text: string) => void;
}
