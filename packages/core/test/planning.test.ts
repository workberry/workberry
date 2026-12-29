import { describe, expect, it } from 'vitest';
import { personDayCapacityMinutes } from '../src/capacity/calendar';
import { buildSprintGrid } from '../src/capacity/grid';
import {
  buildPlanTree,
  burndown,
  checksFor,
  finishedBefore,
  CORE_TEAM_LIMIT,
  PERSON_COLORS,
  nextFreeColor,
  personColor,
  planBar,
  plannedLoad,
  plannedMinutes,
  pointsAsMinutes,
  resolveSprintDates,
  sprintCadenceWeeks,
  summarizeLoad,
  type PlanItem,
  type SprintDateInput,
} from '../src/planning/index';

/** One point is an hour here, unless `pointsMinutes` says otherwise. */
const item = (key: string, patch: Partial<PlanItem> = {}): PlanItem => ({
  key,
  summary: key,
  type: 'Story',
  status: 'To Do',
  statusCategory: 'new',
  assigneeAccountId: 'a',
  sprintIds: [1],
  parentKey: null,
  hierarchyLevel: 0,
  storyPoints: null,
  pointsMinutes: pointsAsMinutes(patch.storyPoints ?? null, 60),
  estimateMinutes: null,
  startDate: null,
  dueDate: null,
  doneOn: null,
  loggedMinutes: 0,
  ...patch,
});
const done = (on: string): Partial<PlanItem> => ({ statusCategory: 'done', status: 'Done', doneOn: on });

describe('work finished before a sprint', () => {
  it('is only what was done before the first day', () => {
    expect(finishedBefore(item('A', done('2026-12-13')), '2026-12-14')).toBe(true);
    expect(finishedBefore(item('A', done('2026-12-14')), '2026-12-14')).toBe(false);
    expect(finishedBefore(item('A'), '2026-12-14')).toBe(false);
    // Done, but nobody knows when: it stays in the sprint.
    expect(finishedBefore(item('A', { statusCategory: 'done' }), '2026-12-14')).toBe(false);
  });
});

describe('a filtered tree', () => {
  it('keeps a parent for context without adding it to the totals', () => {
    const story = item('S-2', { parentKey: 'S-1', storyPoints: 8, loggedMinutes: 60 });
    const sub = item('S-3', { parentKey: 'S-2', hierarchyLevel: -1, storyPoints: 2, loggedMinutes: 30, ...done('2026-12-14') });
    const [root] = buildPlanTree([item('S-1', { hierarchyLevel: 1 }), story, sub], (i) => i.key === 'S-3');
    expect(root!.children[0]!.children[0]!.item.key).toBe('S-3');
    expect(root!.rollup).toEqual({ plannedMinutes: 120, donePlannedMinutes: 120, loggedMinutes: 30, tickets: 1, doneTickets: 1 });
  });
});

describe('time off', () => {
  const config = { dailyTargetMinutes: 360, halfDays: ['2026-12-24'], holidays: ['2026-12-25'] };

  it('takes a whole or half day off the team calendar, never more than the day holds', () => {
    expect(personDayCapacityMinutes('2026-12-23', config)).toBe(360);
    expect(personDayCapacityMinutes('2026-12-23', config, 'leave')).toBe(0);
    expect(personDayCapacityMinutes('2026-12-23', config, 'half')).toBe(180);
    expect(personDayCapacityMinutes('2026-12-24', config, 'half')).toBe(180);
    expect(personDayCapacityMinutes('2026-12-25', config, 'half')).toBe(0);
    expect(personDayCapacityMinutes('2026-12-26', config, 'half')).toBe(0);
  });

  it('lowers only that person in the sprint grid, and honours their own target', () => {
    const grid = buildSprintGrid({
      window: { startDate: '2026-12-20T18:30:00.000Z', endDate: '2026-12-24T12:00:00.000Z' },
      timeZone: 'Asia/Kolkata',
      capacity: config,
      people: [
        { accountId: 'a', displayName: 'A', timeOff: { '2026-12-22': 'leave', '2026-12-23': 'half', '2027-01-04': 'leave' } },
        { accountId: 'b', displayName: 'B', dailyTargetMinutes: 480 },
      ],
      worklogs: [],
    });
    const [a, b] = grid.rows;
    expect(a!.capacityByDay).toEqual({ '2026-12-21': 360, '2026-12-22': 0, '2026-12-23': 180, '2026-12-24': 180 });
    expect(a!.expectedMinutes).toBe(720);
    expect(a!.missingMinutes).toBe(720);
    // Leave outside the sprint is not this grid's business.
    expect(a!.timeOff).toEqual({ '2026-12-22': 'leave', '2026-12-23': 'half' });
    expect(b!.expectedMinutes).toBe(3 * 480 + 240);
    expect(grid.totals.expectedMinutes).toBe(720 + 1680);
  });
});

describe('planned time', () => {
  it('reads one story point as one hour and falls back to the estimate', () => {
    expect(plannedMinutes(item('A-1', { storyPoints: 3, estimateMinutes: 600 }))).toBe(180);
    expect(plannedMinutes(item('A-1', { estimateMinutes: 90 }))).toBe(90);
    expect(plannedMinutes(item('A-1', { storyPoints: 0 }))).toBeNull();
    expect(plannedMinutes(item('A-1'))).toBeNull();
  });

  it('turns points into time by the team\'s own rate, or not at all', () => {
    expect([pointsAsMinutes(3, 60), pointsAsMinutes(3, 240), pointsAsMinutes(3, 0), pointsAsMinutes(0, 60), pointsAsMinutes(null, 60)]).toEqual([180, 720, null, null, null]);
    const effort = { storyPoints: 5, pointsMinutes: null };
    expect(plannedMinutes(item('A-1', { ...effort, estimateMinutes: 90 }))).toBe(90);
    // Points that are not time neither plan a ticket nor argue with its estimate.
    expect(checksFor(item('A-1', { ...effort, estimateMinutes: 90, dueDate: '2026-12-24' }), '2026-12-24')).toEqual([]);
    expect(checksFor(item('A-1', { ...effort, dueDate: '2026-12-24' }), '2026-12-24')).toEqual(['no-points']);
  });

  it('does not count a story twice when the same person has its sub-tasks', () => {
    const items = [
      item('A-1', { storyPoints: 8 }),
      item('A-2', { storyPoints: 3, parentKey: 'A-1', hierarchyLevel: -1 }),
      item('A-3', { storyPoints: 2, parentKey: 'A-1', hierarchyLevel: -1, ...done('2026-12-22') }),
      // Someone else's sub-task is their own load and does not shrink the story.
      item('A-4', { storyPoints: 4, parentKey: 'A-1', hierarchyLevel: -1, assigneeAccountId: 'b' }),
      item('E-1', { storyPoints: 40, hierarchyLevel: 1 }),
    ];
    const load = plannedLoad(items);
    expect(Object.fromEntries(load)).toEqual({ 'A-1': 180, 'A-2': 180, 'A-3': 120, 'A-4': 240 });
    expect(summarizeLoad(items.filter((i) => i.assigneeAccountId === 'a'), load)).toEqual({
      tickets: 3,
      doneTickets: 1,
      plannedMinutes: 480,
      donePlannedMinutes: 120,
      loggedMinutes: 0,
    });
  });

  it('never goes below zero when sub-tasks add up to more than the story', () => {
    const load = plannedLoad([item('A-1', { storyPoints: 2 }), item('A-2', { storyPoints: 5, parentKey: 'A-1', hierarchyLevel: -1 })]);
    expect(load.get('A-1')).toBe(0);
  });
});

describe('sprint dates', () => {
  const sprint = (id: number, patch: Partial<SprintDateInput> = {}): SprintDateInput => ({ id, state: 'closed', startDate: null, endDate: null, plannedStart: null, plannedEnd: null, ...patch });
  const past = [
    sprint(12, { startDate: '2026-11-02', endDate: '2026-11-14' }),
    sprint(13, { startDate: '2026-11-16', endDate: '2026-11-28' }),
    sprint(14, { startDate: '2026-11-30', endDate: '2026-12-11' }),
    sprint(15, { startDate: '2026-12-14', endDate: '2026-12-24' }),
  ];

  it('continues the cadence for upcoming sprints without dates', () => {
    expect(sprintCadenceWeeks(past.map((s) => s.startDate!))).toBe(2);
    const dates = resolveSprintDates([...past, sprint(17, { state: 'future' }), sprint(16, { state: 'future' })], '2026-12-26');
    expect(dates.get(15)).toEqual({ startDate: '2026-12-14', endDate: '2026-12-24', datesFrom: 'jira' });
    expect(dates.get(16)).toEqual({ startDate: '2026-12-28', endDate: '2027-01-08', datesFrom: 'suggested' });
    expect(dates.get(17)).toEqual({ startDate: '2027-01-11', endDate: '2027-01-22', datesFrom: 'suggested' });
  });

  it('plans the days the team works', () => {
    // Sunday to Thursday.
    const dates = resolveSprintDates([...past, sprint(16, { state: 'future' })], '2026-12-26', [5, 6]);
    expect(dates.get(16)).toEqual({ startDate: '2026-12-27', endDate: '2027-01-07', datesFrom: 'suggested' });
  });

  it('prefers Jira over ours, and ours over a guess', () => {
    const planned = { plannedStart: '2026-12-29', plannedEnd: '2027-01-07' };
    const dates = resolveSprintDates([...past, sprint(16, { state: 'future', ...planned }), sprint(17, { state: 'future' })], '2026-12-26');
    expect(dates.get(16)).toEqual({ startDate: '2026-12-29', endDate: '2027-01-07', datesFrom: 'planned' });
    expect(dates.get(17)?.startDate).toBe('2027-01-11');
    expect(resolveSprintDates([sprint(15, { startDate: '2026-12-14', endDate: '2026-12-24', ...planned })], '2026-12-26').get(15)?.datesFrom).toBe('jira');
  });

  it('never suggests a sprint that is already over, and leaves old ones alone', () => {
    const dates = resolveSprintDates([...past, sprint(16, { state: 'future' }), sprint(9)], '2027-03-03');
    expect(dates.get(16)!.endDate! >= '2027-03-03').toBe(true);
    expect(dates.get(9)).toEqual({ startDate: null, endDate: null, datesFrom: null });
  });

  it('puts a ticket where its dates say, and marks what it had to assume', () => {
    const dates = resolveSprintDates(past, '2026-12-26');
    expect(planBar(item('A', { sprintIds: [15] }), dates)).toEqual({ start: '2026-12-14', end: '2026-12-24', startAssumed: true, endAssumed: true });
    expect(planBar(item('A', { sprintIds: [14, 15], dueDate: '2026-12-18' }), dates)).toEqual({ start: '2026-11-30', end: '2026-12-18', startAssumed: true, endAssumed: false });
    expect(planBar(item('A', { sprintIds: [15], dueDate: '2026-12-10' }), dates)).toEqual({ start: '2026-12-10', end: '2026-12-10', startAssumed: true, endAssumed: false });
    expect(planBar(item('A', { sprintIds: [] }), dates)).toBeNull();
  });
});

describe('burndown', () => {
  it('stays level on days off and stops at today', () => {
    const days = [
      { date: '2026-12-21', capacityMinutes: 360 },
      { date: '2026-12-22', capacityMinutes: 0 },
      { date: '2026-12-23', capacityMinutes: 360 },
    ];
    const items = [item('A-1', done('2026-12-21')), item('A-2', done('2026-12-23')), item('A-3'), item('E-1', { hierarchyLevel: 1 })];
    const result = burndown(items, () => 1, days, '2026-12-22');
    expect(result.total).toBe(3);
    expect(result.points).toEqual([
      { date: '2026-12-21', ideal: 1.5, remaining: 2 },
      { date: '2026-12-22', ideal: 1.5, remaining: 2 },
      { date: '2026-12-23', ideal: 0, remaining: null },
    ]);
  });
});

describe('checks', () => {
  it('flags what needs a look', () => {
    const today = '2026-12-24';
    expect(checksFor(item('A', { dueDate: '2026-12-23', storyPoints: 1 }), today)).toEqual(['overdue']);
    expect(checksFor(item('A', { dueDate: '2026-12-24', storyPoints: 1, loggedMinutes: 61 }), today)).toEqual(['over-plan']);
    expect(checksFor(item('A', { assigneeAccountId: null }), today)).toEqual(['no-due-date', 'no-points', 'unassigned']);
    expect(checksFor(item('A', done('2026-12-22')), today)).toEqual(['nothing-logged']);
    expect(checksFor(item('E', { hierarchyLevel: 1 }), today)).toEqual([]);
  });

  it('does not call a late ticket overdue once its code is integrated', () => {
    const late = { dueDate: '2026-12-23', storyPoints: 1, statusCategory: 'indeterminate' };
    expect(checksFor(item('A', { ...late, status: 'Code Integrated' }), '2026-12-24')).toEqual(['waiting-to-close']);
    expect(checksFor(item('A', { ...late, status: 'In Progress' }), '2026-12-24')).toEqual(['overdue']);
    // Not late yet, or closed: nothing to say.
    expect(checksFor(item('A', { ...late, status: 'Code Integrated' }), '2026-12-23')).toEqual([]);
    expect(checksFor(item('A', { ...late, ...done('2026-12-24'), loggedMinutes: 60 }), '2026-12-24')).toEqual([]);
  });

  it('is over plan only past both the points and the estimate, and says when those disagree', () => {
    const today = '2026-12-24';
    const open = { dueDate: today, storyPoints: 1, estimateMinutes: 600 };
    expect(checksFor(item('A', { ...open, loggedMinutes: 600 }), today)).toEqual(['points-differ']);
    expect(checksFor(item('A', { ...open, loggedMinutes: 601 }), today)).toEqual(['over-plan', 'points-differ']);
    // The larger one may be the points.
    expect(checksFor(item('A', { ...open, storyPoints: 11, loggedMinutes: 601 }), today)).toEqual(['points-differ']);
    expect(checksFor(item('A', { ...open, storyPoints: 10, loggedMinutes: 600 }), today)).toEqual([]);
    expect(checksFor(item('A', { ...open, storyPoints: null, loggedMinutes: 601 }), today)).toEqual(['over-plan']);
    // Settled once the ticket is done.
    expect(checksFor(item('A', { ...open, ...done(today), loggedMinutes: 600 }), today)).toEqual([]);
  });
});

describe('tree', () => {
  it('nests by parent and adds up each branch', () => {
    const roots = buildPlanTree([
      item('A-10', { parentKey: 'A-2', storyPoints: 5, loggedMinutes: 60 }),
      item('A-9', { parentKey: 'A-2', storyPoints: 2, ...done('2026-12-20') }),
      item('A-11', { parentKey: 'A-10', hierarchyLevel: -1, storyPoints: 4, loggedMinutes: 30 }),
      item('A-12', { parentKey: 'A-10', hierarchyLevel: -1, storyPoints: 3 }),
      item('A-2', { hierarchyLevel: 1, parentKey: 'A-1' }),
      item('A-1', { hierarchyLevel: 2 }),
      item('A-30', { parentKey: 'X-1' }),
    ]);
    expect(roots.map((n) => n.item.key)).toEqual(['A-1', 'A-30']);
    const epic = roots[0]!.children[0]!;
    expect(epic.children.map((n) => n.item.key)).toEqual(['A-9', 'A-10']);
    // A-10's sub-tasks add up to 7h, more than its own 5h.
    expect(epic.rollup).toEqual({ plannedMinutes: 540, donePlannedMinutes: 120, loggedMinutes: 90, tickets: 4, doneTickets: 1 });
  });

  it('survives a parent loop', () => {
    const roots = buildPlanTree([item('A-1', { parentKey: 'A-2' }), item('A-2', { parentKey: 'A-1' })]);
    expect(roots).toHaveLength(2);
  });
});

describe('person colours', () => {
  it('hands out free colours in order and falls back to grey', () => {
    expect(nextFreeColor([null, 'blue', 'teal'])).toBe('orange');
    expect(nextFreeColor(['blue', 'orange', 'teal', 'plum', 'yellow', 'green', 'violet', 'red'])).toBe('sky');
    expect(PERSON_COLORS.length).toBe(CORE_TEAM_LIMIT);
    expect(nextFreeColor(PERSON_COLORS.map((c) => c.id))).toBeNull();
    expect(personColor('teal').light).toBe('#00b894');
    expect(personColor(null).id).toBe('none');
  });
});
