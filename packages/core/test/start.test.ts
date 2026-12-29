import { describe, expect, it } from 'vitest';
import { startState } from '../src/planning/start';

describe('startState', () => {
  it.each([
    ['BACKLOG', 'new', 'start'],
    ['Planned', 'new', 'start'],
    ['UX / UI Design', 'new', 'start'],
    ['Blocked', 'indeterminate', 'start'],
    ['In Progress', 'indeterminate', 'started'],
    ['Code Integrated', 'indeterminate', 'past'],
    ['QA Testing', 'indeterminate', 'past'],
    ['Done', 'done', 'past'],
    ['Canceled', 'done', 'past'],
    [null, null, 'past'],
  ])('%s is %s', (status, statusCategory, expected) => {
    expect(startState({ status, statusCategory }, 'In Progress')).toBe(expected);
  });

  it('goes by the status the team starts work in', () => {
    const at = (status: string, statusCategory = 'indeterminate') => startState({ status, statusCategory }, 'In Arbeit');
    expect([at('Zu erledigen', 'new'), at('in arbeit'), at('In Progress'), at('Fertig', 'done')]).toEqual(['start', 'started', 'past', 'past']);
  });
});
