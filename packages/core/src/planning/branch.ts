/** Git branch names for tickets: `fix/APP-12-short-title`. Jira links a branch by the key in it. */

const MAX_TITLE = 40;

/** Lower-case words of the summary joined by dashes, cut at a word. */
function slug(summary: string): string {
  const words = summary
    .normalize('NFKD')
    .replace(/[\u0300-\u036f'’]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  let out = '';
  for (const word of words) {
    const next = out ? `${out}-${word}` : word;
    if (next.length > MAX_TITLE) break;
    out = next;
  }
  return out;
}

export function branchNameFor(issue: { key: string; type: string | null; summary: string }): string {
  const title = slug(issue.summary);
  return `${/bug|defect/i.test(issue.type ?? '') ? 'fix' : 'feat'}/${issue.key}${title ? `-${title}` : ''}`;
}

/**
 * Stricter than git: letters, digits, dot, dash, underscore and slash only. The name also goes into
 * commands people paste into a shell.
 */
export function isBranchName(name: string): boolean {
  return (
    name.length <= 200 &&
    /^[A-Za-z0-9_][A-Za-z0-9._/-]*$/.test(name) &&
    !/\.\.|\/\/|\/\.|\.\/|\.lock(\/|$)|[./]$/.test(name) &&
    name !== 'HEAD'
  );
}

/** Whether the name holds exactly this ticket's key: APP-1 is not in `feat/APP-12`. */
export function namesIssue(name: string, key: string): boolean {
  const wanted = key.replace(/[^A-Za-z0-9-]/g, '');
  return wanted !== '' && new RegExp(`(^|[^A-Za-z0-9])${wanted}(?![0-9])`).test(name);
}
