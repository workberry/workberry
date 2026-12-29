/** Workberry also runs as a program with its own window, which can do a few things a browser cannot. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { DesktopApp } from '@workberry/core/desktop';

declare global {
  interface Window {
    workberry?: DesktopApp;
  }
}

/** Null in a browser. */
export const desktop: DesktopApp | null = window.workberry ?? null;

const PROJECT = ['desktop', 'project'];

/** The project folder on this computer. */
export function useLocalProject() {
  return useQuery({ queryKey: PROJECT, queryFn: () => desktop!.project(), enabled: desktop !== null, staleTime: 0 });
}

/** The branch on this computer that already belongs to a ticket. */
export function useLocalBranch(issueKey: string) {
  return useQuery({ queryKey: ['desktop', 'branch', issueKey], queryFn: () => desktop!.branchOf(issueKey), enabled: desktop !== null, staleTime: 0, gcTime: 0 });
}

export function useEditors() {
  return useQuery({ queryKey: ['desktop', 'editors'], queryFn: () => desktop!.editors(), enabled: desktop !== null, staleTime: Infinity });
}

const TERMINAL = ['desktop', 'terminal'];

/** Whether the terminal is turned on here. */
export function useHasTerminal() {
  return useQuery({ queryKey: TERMINAL, queryFn: () => desktop!.hasTerminal(), enabled: desktop !== null, staleTime: Infinity });
}

export function useSetTerminal() {
  const qc = useQueryClient();
  return async (on: boolean) => qc.setQueryData(TERMINAL, await desktop!.setTerminal(on));
}

/** Asks for another folder; what is shown changes with it. */
export function useChooseProject() {
  const qc = useQueryClient();
  return async () => {
    const chosen = await desktop!.chooseProject();
    if (chosen) {
      qc.setQueryData(PROJECT, chosen);
      await qc.invalidateQueries({ queryKey: ['desktop', 'branch'] });
    }
    return chosen;
  };
}
