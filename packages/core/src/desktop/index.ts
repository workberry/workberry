/** What the desktop app around the web page offers it, as `window.workberry`. A browser has none of it. */

/** The copy of the code on this computer that "Start work" makes branches in. */
export interface LocalProject {
  folder: string;
  name: string;
  /** Null while no branch is checked out. */
  branch: string | null;
  /** Files that are changed and not committed. */
  changes: number;
  /** The branch new ones start from, as the repository itself says; null when it does not. */
  base: string | null;
}

export interface LocalBranch {
  status: 'created' | 'exists' | 'failed';
  /** Something worth knowing although it worked. */
  note: string | null;
  error: string | null;
}

export interface Editor {
  id: 'cursor' | 'vscode';
  name: string;
}

export interface DesktopApp {
  /** Where the env file is on this computer. */
  envFile: string;
  openEnvFile: () => Promise<void>;
  project: () => Promise<LocalProject | null>;
  /** Asks for a folder. Null when nothing was picked. */
  chooseProject: () => Promise<LocalProject | null>;
  /** The branch on this computer that already belongs to a ticket. */
  branchOf: (issueKey: string) => Promise<string | null>;
  /** Makes the branch and checks it out; one that exists is only checked out. */
  makeBranch: (branch: { name: string; base: string }) => Promise<LocalBranch>;
  /** The editors that are installed. */
  editors: () => Promise<Editor[]>;
  /** Opens the project in one of them. */
  openIn: (editor: Editor['id']) => Promise<void>;
  /** Whether there is a terminal on this computer's Workberry. */
  hasTerminal: () => Promise<boolean>;
  /** Off ends what runs in it, and no shell is started until it is on again. Answers with what it is now. */
  setTerminal: (on: boolean) => Promise<boolean>;
  openTerminal: () => Promise<void>;
}
