import { describe, expect, it } from 'vitest';
import { focusGroups, type FocusItem } from '../src/planning';

const TODAY = '2026-12-28';
const ticket = (key: string, patch: Partial<FocusItem> = {}): FocusItem => ({ key, status: 'To Do', statusCategory: 'new', dueDate: null, hierarchyLevel: 0, sprintIds: [], priority: 'Medium', ...patch });
const working = { status: 'In Progress', statusCategory: 'indeterminate' };
const groups = (items: FocusItem[], sprintId: number | null = null) => focusGroups(items, TODAY, sprintId).map((g) => [g.id, g.items.map((i) => i.key)]);

describe('what to focus on today', () => {
  it('goes by due date, the most urgent first, with each ticket in one place', () => {
    expect(
      groups([
        ticket('A-1', { dueDate: '2027-01-04' }),
        ticket('A-2', { dueDate: '2026-12-22', ...working }),
        ticket('A-3', { dueDate: '2026-12-10' }),
        ticket('A-4', { dueDate: TODAY }),
        ticket('A-5', working),
        ticket('A-6', { dueDate: '2026-12-23', status: 'Code Integrated', statusCategory: 'indeterminate' }),
        ticket('A-7', { dueDate: '2027-01-05' }),
      ]),
    ).toEqual([
      ['overdue', ['A-3', 'A-2']],
      ['today', ['A-4']],
      ['soon', ['A-1']],
      ['started', ['A-5']],
      ['closing', ['A-6']],
    ]);
  });

  it('leaves out what is done and what only groups other work', () => {
    expect(groups([ticket('A-1', { statusCategory: 'done', dueDate: '2026-12-01' }), ticket('A-2', { hierarchyLevel: 1, dueDate: '2026-12-01' })])).toEqual([]);
  });

  it('fills a quiet day: the sprint first, then the due date, then the priority', () => {
    const rest = [
      ticket('A-10', { priority: 'High' }),
      ticket('A-9', { priority: 'High' }),
      ticket('A-1', { priority: 'Low' }),
      ticket('A-2', { priority: null }),
      ticket('A-3', { priority: 'Low', sprintIds: [16] }),
      ticket('A-4', { priority: 'Low', dueDate: '2027-02-01' }),
    ];
    expect(groups(rest, 16)).toEqual([['next', ['A-3', 'A-4', 'A-9', 'A-10', 'A-2']]]);
    // The less there is to suggest, the more is already waiting; closing a finished ticket is no work.
    expect(groups([ticket('B-1', working), ticket('B-2', { dueDate: '2026-12-01' }), ticket('B-3', { dueDate: '2026-12-01', status: 'Code Integrated' }), ...rest], 16).at(-1)).toEqual(['next', ['A-3', 'A-4', 'A-9']]);
    expect(groups([...Array.from({ length: 6 }, (_, i) => ticket(`B-${i}`, { dueDate: TODAY })), ...rest], 16).map(([id]) => id)).toEqual(['today']);
  });
});
