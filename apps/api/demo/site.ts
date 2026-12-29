/**
 * A pretend Jira with one team in the middle of a sprint, for trying Workberry without an account.
 * It is the site the tests use, filled with work around today's date. It lives in memory: nothing
 * is ever sent to Atlassian, and everything is forgotten when the demo stops.
 */
import { addDays, eachDate, isWeekend, ownTimeZone, startOfWeek, todayIn, WEEKEND_DAYS, zonedToInstant } from '@workberry/core';
import { fakeSite, LOGINS, ME, OTHER, STATUS_CATEGORY, THIRD, type FakeIssue } from '../test/helpers';

type Person = typeof ME;

ME.displayName = 'Asha Rao';
OTHER.displayName = 'Ben Carter';
THIRD.displayName = 'Chitra Venkat';
const FOURTH: Person = { accountId: 'fourth-account', displayName: 'Daniel Okafor' };
export const PEOPLE = { asha: ME, ben: OTHER, chitra: THIRD, daniel: FOURTH };
export const DEMO_EMAIL = Object.entries(LOGINS).find(([, person]) => person === ME)![0];

const zone = ownTimeZone();
export const today = todayIn(zone);
/** The sprint runs from last week's Monday to this week's Friday, so today is always inside it. */
const start = addDays(startOfWeek(today), -7);
const workday = (date: string) => !isWeekend(date, WEEKEND_DAYS);
const sprintDays = eachDate(start, addDays(start, 11)).filter(workday);
/** `n` working days from today, back or ahead. */
export function daysFromToday(n: number): string {
  let date = today;
  for (let left = Math.abs(n); left > 0; ) {
    date = addDays(date, Math.sign(n));
    if (workday(date)) left -= 1;
  }
  return date;
}
const at = (date: string, time: string) => zonedToInstant(date, time, zone).toISOString();

const sprint = (id: number, name: string, state: 'closed' | 'active' | 'future', from: string) => ({
  id,
  name,
  state,
  startDate: at(from, '09:00'),
  endDate: at(addDays(from, 11), '18:00'),
  ...(state === 'closed' ? { completeDate: at(addDays(from, 11), '18:00') } : {}),
  originBoardId: 1,
});
const SPRINTS = [
  sprint(11, 'Sprint 11', 'closed', addDays(start, -14)),
  sprint(12, 'Sprint 12', 'active', start),
  sprint(13, 'Sprint 13', 'future', addDays(start, 14)),
];

interface Work {
  key: number;
  summary: string;
  type?: 'Initiative' | 'Epic' | 'Story' | 'Task' | 'Bug' | 'Sub-task';
  status?: string;
  who?: Person;
  points?: number;
  /** Working day of the sprint it starts on, from 0. */
  from?: number;
  /** Working days from today. */
  due?: number;
  parent?: number;
  /** Not in the sprint. */
  later?: boolean;
  about?: string;
  /** When it changed status, in days from today. */
  moves?: Array<[days: number, time: string, from: string, to: string]>;
}

const { asha, ben, chitra, daniel } = PEOPLE;
const WORK: Work[] = [
  { key: 1, type: 'Initiative', summary: 'A shop people can use on their phone', status: 'In Progress', who: chitra, later: true },
  { key: 2, type: 'Epic', summary: 'Checkout in under a minute', status: 'In Progress', who: chitra, parent: 1, later: true },
  { key: 3, type: 'Epic', summary: 'Find things faster', status: 'In Progress', who: asha, parent: 1, later: true },
  { key: 10, type: 'Story', summary: 'Pay with a saved card', status: 'In Progress', who: asha, points: 18, from: 1, due: 1, parent: 2, moves: [[-4, '09:40', 'To Do', 'In Progress']], about: 'A signed-in customer picks a card they used before and pays with one tap.' },
  { key: 11, type: 'Story', summary: 'Remember the delivery address', status: 'Done', who: asha, points: 10, due: -2, parent: 2 },
  { key: 12, type: 'Bug', summary: 'The total is wrong after removing a voucher', status: 'In Progress', who: asha, points: 5, from: 4, due: 0, parent: 2, moves: [[-1, '14:45', 'To Do', 'In Progress']] },
  { key: 13, type: 'Task', summary: 'Write down how refunds work', status: 'To Do', who: asha, points: 6, from: 7, due: 3, parent: 2 },
  { key: 14, type: 'Story', summary: 'Search while typing', status: 'Done', who: ben, points: 16, from: 1, due: -1, parent: 3 },
  { key: 15, type: 'Story', summary: 'Filter by size and colour', status: 'In Progress', who: ben, points: 14, from: 4, due: 2, parent: 3 },
  { key: 16, type: 'Bug', summary: 'Search shows sold out things first', status: 'To Do', who: ben, points: 3, from: 3, due: -1, parent: 3 },
  { key: 17, type: 'Task', summary: 'Measure how long a search takes', status: 'Done', who: ben, points: 6, due: -4, parent: 3 },
  { key: 18, type: 'Story', summary: 'Receipt by email', status: 'Code Integrated', who: daniel, points: 12, from: 1, due: -1, parent: 2 },
  { key: 19, type: 'Task', summary: 'Test the checkout on small screens', status: 'In Progress', who: daniel, points: 18, from: 3, due: 3, parent: 2 },
  { key: 20, type: 'Bug', summary: 'Back button empties the basket', status: 'Done', who: daniel, points: 6, due: -3, parent: 2 },
  { key: 21, type: 'Task', summary: 'Plan the launch with support', status: 'In Progress', who: chitra, points: 9, from: 2, due: 2 },
  { key: 22, type: 'Task', summary: 'Agree on what "sold out" means', status: 'Done', who: chitra, points: 4, due: -4, parent: 3 },
  { key: 30, type: 'Task', summary: 'Team meetings', status: 'In Progress', who: chitra },
  { key: 23, type: 'Story', summary: 'Show what others bought', status: 'To Do', points: 8, from: 6, due: 4, parent: 3 },
  { key: 24, type: 'Story', summary: 'Pay later', status: 'To Do', who: asha, points: 13, parent: 2, later: true },
  { key: 25, type: 'Story', summary: 'Search by photo', status: 'To Do', who: ben, points: 13, parent: 3, later: true },
];

/** Who worked on what: person, ticket, start, minutes, what they wrote. One row is one working day. */
type Entry = [Person, number, string, number, string?];
const DAYS: Entry[][] = [
  [[asha, 11, '09:30', 210, 'Address form'], [asha, 11, '14:00', 150], [ben, 17, '09:15', 210, 'Baseline'], [ben, 17, '14:00', 150], [daniel, 20, '10:00', 180, 'Found the cause'], [daniel, 20, '14:00', 180, 'Fixed'], [chitra, 22, '09:00', 120]],
  [[asha, 11, '09:30', 180, 'Saves the address'], [asha, 10, '14:00', 180], [ben, 14, '09:15', 210, 'Results while typing'], [ben, 14, '14:00', 150], [daniel, 18, '09:30', 210], [daniel, 18, '14:00', 120], [chitra, 22, '11:00', 90]],
  [[asha, 10, '09:45', 240, 'Card list'], [asha, 11, '15:30', 60, 'Review'], [ben, 14, '09:30', 360], [daniel, 18, '09:30', 240, 'Receipt template'], [daniel, 18, '15:00', 120], [chitra, 21, '10:00', 120]],
  [[asha, 10, '09:30', 240], [asha, 10, '14:30', 120, 'Pays with a test card'], [ben, 14, '09:15', 210, 'Ready'], [ben, 15, '14:00', 150], [daniel, 19, '10:00', 270], [chitra, 21, '09:30', 60]],
  [[asha, 12, '10:00', 210, 'Can repeat it'], [asha, 10, '14:30', 150], [ben, 15, '09:30', 330, 'Size filter'], [daniel, 19, '09:30', 300], [daniel, 18, '15:30', 60, 'Fixes from review'], [chitra, 21, '14:00', 120]],
];

export function demoSite() {
  const site = fakeSite();
  const refs = (work: Work) => (work.later ? [] : [{ id: 12, name: 'Sprint 12', state: 'active' }]);
  site.issues.splice(
    0,
    site.issues.length,
    ...WORK.map((work): FakeIssue => {
      const status = work.status ?? 'To Do';
      const due = work.due === undefined ? null : daysFromToday(work.due);
      return {
        id: String(1000 + work.key),
        key: `APP-${work.key}`,
        summary: work.summary,
        status,
        statusCategory: STATUS_CATEGORY[status]!,
        type: work.type ?? 'Task',
        assignee: work.who ?? null,
        sprints: refs(work),
        updated: at(daysFromToday(-1), '16:00'),
        created: at(addDays(start, -10), '10:00'),
        storyPoints: work.points ?? null,
        startDate: work.points && !work.later ? sprintDays[work.from ?? 0]! : null,
        dueDate: due,
        ...(work.parent ? { parentKey: `APP-${work.parent}` } : {}),
        // Finished on its due date, or else the burndown would drop in one step.
        ...(status === 'Done' && due ? { categoryChangedAt: at(due, '17:00') } : {}),
        ...(work.about ? { about: work.about } : {}),
        ...(work.moves ? { statusChanges: work.moves.map(([days, time, from, to]) => ({ at: at(daysFromToday(days), time), from, to, by: work.who! })) } : {}),
      };
    }),
  );

  site.worklogs.clear();
  for (const issue of site.issues) site.worklogs.set(issue.key, []);
  const log = ([who, key, time, minutes, text]: Entry, date: string) =>
    site.addWorklog(
      `APP-${key}`,
      {
        author: who,
        started: at(date, time),
        timeSpentSeconds: minutes * 60,
        ...(text ? { comment: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] } } : {}),
      },
      Date.parse(at(date, time)),
    );
  // Asha forgot the last working day, so there is one to fill.
  const forgotten = daysFromToday(-1);
  sprintDays
    .filter((date) => date < today)
    .forEach((date, day) => DAYS[day % DAYS.length]!.filter(([who]) => who !== asha || date !== forgotten).forEach((entry) => log(entry, date)));
  // Today is only begun, so there is something left to log.
  if (workday(today)) {
    log([asha, 10, '09:30', 90, 'Error messages'], today);
    log([ben, 15, '09:15', 120], today);
    log([daniel, 19, '09:30', 60], today);
  }

  site.comments.clear();
  site.comments.set('APP-10', [
    {
      id: '9001',
      author: chitra,
      body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Support asks if the last four digits can be shown. Is that much work?' }] }] },
      created: at(daysFromToday(-1), '11:20'),
      updated: at(daysFromToday(-1), '11:20'),
    },
  ]);

  site.comments.set('APP-18', [
    {
      id: '9002',
      author: asha,
      body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'The receipt looks right on my phone, also with a voucher.' }] }] },
      created: at(daysFromToday(-1), '11:30'),
      updated: at(daysFromToday(-1), '11:30'),
    },
  ]);

  site.pages.clear();
  const page = (id: string, title: string, position: number, editor: Person, storage = '<p></p>', parentId?: string) =>
    site.pages.set(id, { id, spaceId: '100', title, storage, version: 1, position, editor: editor.accountId, ...(parentId ? { parentId, parentType: 'page' as const } : {}) });
  page('120', 'Customer app', 1, chitra);
  page('121', 'How checkout works', 10, asha, '<p>Notes for APP-10 and APP-12.</p>', '120');
  page('122', 'Search: what we measured', 20, ben, '<p>Numbers from APP-17.</p>', '120');
  page('123', 'Launch plan', 30, chitra, '<p>Dates for APP-21.</p>', '120');
  page('124', 'Sprint reports', 40, chitra, '<p></p>', '120');

  site.jira
    .override('GET', /^\/rest\/agile\/1\.0\/board\/1\/sprint$/, () => ({ values: SPRINTS, startAt: 0, maxResults: 50, isLast: true }))
    .override('GET', /^\/rest\/agile\/1\.0\/sprint\/(\d+)$/, (match) => SPRINTS.find((one) => one.id === Number(match[1])))
    .override('GET', /^\/rest\/api\/3\/issue\/[^/]+\/remotelink$/, () => [])
    .override('GET', /^\/rest\/api\/3\/myself$/, (_match, _options, client) => ({ ...client.currentUser, timeZone: zone, emailAddress: DEMO_EMAIL }));
  return site;
}
