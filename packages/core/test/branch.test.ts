import { describe, expect, it } from 'vitest';
import { branchNameFor, isBranchName, namesIssue } from '../src/planning/branch';

const name = (summary: string, type = 'Story') => branchNameFor({ key: 'APP-12', type, summary });

describe('branchNameFor', () => {
  it('starts with the kind of work, then the key, then a short title', () => {
    expect(name('Retry with backoff')).toBe('feat/APP-12-retry-with-backoff');
    expect(name('Zoom-in issue (map)', 'Bug')).toBe('fix/APP-12-zoom-in-issue-map');
    expect(name('Write the runbook', 'Task')).toBe('feat/APP-12-write-the-runbook');
  });

  it('cuts long titles at a word and copes with any characters', () => {
    expect(name('Import tenants from CSV, validating every row and reporting which were skipped')).toBe('feat/APP-12-import-tenants-from-csv-validating-every');
    expect(name("Café: don't “break” $(rm -rf /) `x`")).toBe('feat/APP-12-cafe-dont-break-rm-rf-x');
    expect(name('कैलेंडर')).toBe('feat/APP-12');
    expect(name('x'.repeat(80))).toBe('feat/APP-12');
  });

  it('only ever suggests names it would accept', () => {
    for (const summary of ['a.lock', '..', '/', '-', 'ends with dot.', 'v1.2.3']) expect(isBranchName(name(summary)), summary).toBe(true);
  });
});

describe('isBranchName', () => {
  it('refuses what git refuses and what a shell would act on', () => {
    for (const good of ['main', 'feat/APP-12', 'release/1.2.x', 'feat/kpi_studio-v2']) expect(isBranchName(good), good).toBe(true);
    for (const bad of ['', 'a b', '-x', '/a', 'a/', 'a//b', 'a..b', 'a/.b', 'a.', 'a.lock', 'a.lock/b', 'a~1', 'a^', 'a:b', 'a;ls', 'a$(ls)', 'a`ls`', 'a&b', 'a\nb', 'HEAD', 'x'.repeat(201)]) {
      expect(isBranchName(bad), bad).toBe(false);
    }
  });
});

describe('namesIssue', () => {
  it('needs the whole key, in capitals', () => {
    expect(namesIssue('fix/APP-12-zoom', 'APP-12')).toBe(true);
    expect(namesIssue('APP-12', 'APP-12')).toBe(true);
    expect(namesIssue('fix/APP-123-zoom', 'APP-12')).toBe(false);
    expect(namesIssue('fix/XAPP-12', 'APP-12')).toBe(false);
    expect(namesIssue('fix/app-12', 'APP-12')).toBe(false);
  });
});
