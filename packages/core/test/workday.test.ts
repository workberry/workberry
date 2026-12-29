import { describe, expect, it } from 'vitest';
import { EXAMPLE_WINDOWS, checkWindows, dayWords, describeWindows, finishWords, followDay, nextWindow, stepPairs, type Punch, type WorkWindow } from '../src/workday/index';

const DAY = EXAMPLE_WINDOWS; // 09:00–13:00, 13:30–16:00, 16:30–18:00
/** `in 09:00, out 13:00` */
const taps = (text: string): Punch[] => (text ? text.split(', ').map((t) => ({ kind: t.split(' ')[0] as Punch['kind'], time: t.split(' ')[1]! })) : []);
const at = (now: string, marked = '', windows: readonly WorkWindow[] = DAY) => followDay(windows, taps(marked), now);
/** Marked in full, assumed in brackets, due with `!`, planned with `~`. */
const line = (day: ReturnType<typeof at>) => day.steps.map((s) => ({ marked: `${s.kind} ${s.time}`, assumed: `(${s.kind} ${s.time})`, due: `!${s.kind} ${s.time}`, planned: `~${s.kind} ${s.time}` })[s.state]).join(' ');

describe('checking windows', () => {
  it('accepts 8 hours of work within 9', () => {
    expect(checkWindows(DAY)).toMatchObject({ workMinutes: 480, spanMinutes: 540, offMinutes: 0, overSpanMinutes: 0, usable: true, complete: true, problems: [null, null, null] });
    expect(checkWindows([{ start: '10:00', end: '18:00' }]).complete).toBe(true);
  });

  it('says how much work is missing or too much', () => {
    expect(checkWindows(DAY.slice(0, 2))).toMatchObject({ usable: true, complete: false, offMinutes: -90 });
    expect(checkWindows([{ start: '09:00', end: '13:00' }, { start: '13:30', end: '18:00' }])).toMatchObject({ complete: false, offMinutes: 30 });
  });

  it('says how far a day runs over 9 hours', () => {
    expect(checkWindows([{ start: '09:00', end: '13:00' }, { start: '15:00', end: '19:00' }])).toMatchObject({ workMinutes: 480, usable: true, complete: false, overSpanMinutes: 60 });
  });

  it('puts what is wrong into words', () => {
    const say = (...windows: Array<[string, string]>) => describeWindows(windows.map(([start, end]) => ({ start, end })));
    expect(describeWindows(DAY)).toBeNull();
    expect(say(['09:00', '13:00'], ['13:30', '16:00'])).toBe('Add 1h 30m of work to reach 8h.');
    expect(say(['09:00', '13:00'], ['13:30', '18:00'])).toBe('That is 30m more than 8h.');
    expect(say(['09:00', '13:00'], ['15:00', '18:30'])).toBe('Add 30m of work to reach 8h. The last check-out is 30m past the 9 hours.');
    expect(say(['09:00', '13:00'], ['12:00', '17:00'])).toBe('Overlaps 12:00 to 17:00.');
    expect(say()).toBe('Add at least one window.');
  });

  it('refuses windows that cannot be followed', () => {
    const problems = (...windows: Array<[string, string]>) => checkWindows(windows.map(([start, end]) => ({ start, end }))).problems;
    expect(problems(['09:00', '09:00'])[0]).toMatch(/after check-in/);
    expect(problems(['22:00', '06:00'])[0]).toMatch(/after check-in/);
    expect(problems(['', '10:00'])[0]).toMatch(/both times/);
    expect(problems(['09:00', '13:00'], ['12:00', '17:00'])).toEqual(['Overlaps 12:00 to 17:00', 'Overlaps 09:00 to 13:00']);
    expect(problems(['09:00', '13:00'], ['13:00', '17:00'])).toEqual([null, 'Leave a break before this, or make it one window']);
    expect(checkWindows([]).usable).toBe(false);
    expect(checkWindows(Array.from({ length: 7 }, (_, i) => ({ start: `${10 + i}:00`, end: `${10 + i}:30` }))).usable).toBe(false);
  });

  it('offers a next window that completes the day', () => {
    expect(nextWindow(DAY.slice(0, 1))).toEqual({ start: '13:30', end: '17:30' });
    expect(nextWindow([])).toEqual({ start: '09:00', end: '13:00' });
    expect(checkWindows([...DAY.slice(0, 2), nextWindow(DAY.slice(0, 2))]).complete).toBe(true);
    expect(nextWindow([{ start: '20:00', end: '23:50' }])).toEqual({ start: '23:00', end: '23:59' });
  });
});

describe('following a day', () => {
  it('has nothing due before the first check-in', () => {
    const day = at('08:59');
    expect(day).toMatchObject({ due: null, working: false, workedMinutes: 0, targetMinutes: 480, finish: '18:00', spanMinutes: 540, over: false });
    expect(line(day)).toBe('~in 09:00 ~out 13:00 ~in 13:30 ~out 16:00 ~in 16:30 ~out 18:00');
  });

  it('asks for each punch at its time', () => {
    expect(at('09:00').due).toEqual({ kind: 'in', time: '09:00', id: 'in@09:00' });
    expect(at('12:59', 'in 09:00').due).toBeNull();
    expect(at('13:00', 'in 09:00').due).toMatchObject({ kind: 'out', time: '13:00' });
    expect(at('13:29', 'in 09:00, out 13:00').due).toBeNull();
    expect(at('13:30', 'in 09:00, out 13:00').due).toMatchObject({ kind: 'in', time: '13:30' });
    expect(at('18:00', 'in 09:00, out 13:00, in 13:30, out 16:00, in 16:30').due).toMatchObject({ kind: 'out', time: '18:00' });
  });

  it('is over once the hours are full', () => {
    const day = at('18:05', 'in 09:00, out 13:00, in 13:30, out 16:00, in 16:30, out 18:00');
    expect(day).toMatchObject({ over: true, due: null, working: false, workedMinutes: 480, finish: null });
  });

  it('moves the finish after a late start', () => {
    const day = at('09:25', 'in 09:20');
    expect(day).toMatchObject({ working: true, sure: true, since: '09:20', workedMinutes: 5, finish: '18:20', spanMinutes: 540 });
    expect(line(day)).toBe('in 09:20 ~out 13:00 ~in 13:30 ~out 16:00 ~in 16:30 ~out 18:20');
  });

  it('moves the finish after a break that ran over, and says the day passes 9 hours', () => {
    expect(at('14:00', 'in 09:00, out 13:00, in 13:50')).toMatchObject({ finish: '18:20', spanMinutes: 560 });
  });

  it('announces the moved finish at its new time, under the same id', () => {
    const marked = 'in 09:20, out 13:00, in 13:30, out 16:00, in 16:30';
    expect(at('18:00', marked).due).toBeNull();
    expect(at('18:20', marked).due).toEqual({ kind: 'out', time: '18:20', id: 'out@18:00' });
  });

  it('finishes earlier after an early start', () => {
    expect(at('09:00', 'in 08:45').finish).toBe('17:45');
  });

  it('keeps the length of a break that began late', () => {
    const late = at('13:36', 'in 09:00, out 13:35');
    expect(late).toMatchObject({ due: null, finish: '18:00', spanMinutes: 540 });
    expect(line(late)).toBe('in 09:00 out 13:35 ~in 14:05 ~out 16:00 ~in 16:30 ~out 18:00');
    expect(at('14:05', 'in 09:00, out 13:35').due).toMatchObject({ kind: 'in', time: '14:05', id: 'in@13:30' });
    // Before they check out, the same is expected of the moment they do.
    expect(line(at('13:20', 'in 09:00'))).toBe('in 09:00 !out 13:00 ~in 13:50 ~out 16:00 ~in 16:30 ~out 18:00');
  });

  it('counts a break that was worked through', () => {
    const day = at('14:00', 'in 09:00');
    expect(day).toMatchObject({ due: null, workedMinutes: 300, finish: '17:30' });
    expect(line(day)).toBe('in 09:00 ~out 16:00 ~in 16:30 ~out 17:30');
    expect(at('17:00', 'in 09:00')).toMatchObject({ due: { kind: 'out', time: '17:00' } });
    expect(at('17:05', 'in 09:00, out 17:00')).toMatchObject({ over: true, due: null, workedMinutes: 480 });
  });

  it('takes an unplanned break in its stride', () => {
    const away = at('11:10', 'in 09:00, out 11:00');
    expect(away).toMatchObject({ working: false, due: null, workedMinutes: 120 });
    const back = at('11:20', 'in 09:00, out 11:00, in 11:15');
    expect(line(back)).toBe('in 09:00 out 11:00 in 11:15 ~out 13:00 ~in 13:30 ~out 16:00 ~in 16:30 ~out 18:15');
  });

  it('says so when someone stops early', () => {
    expect(at('17:45', 'in 09:00, out 13:00, in 13:30, out 16:00, in 16:30, out 17:40')).toMatchObject({ over: true, workedMinutes: 460, targetMinutes: 480, finish: null });
  });

  it('lets them go on after the day was over', () => {
    const day = at('19:10', 'in 09:00, out 13:00, in 13:30, out 16:00, in 16:30, out 17:40, in 19:00');
    expect(day).toMatchObject({ over: false, working: true, finish: '19:20', due: null });
    // The hours were full already: nothing is left to ask for.
    expect(at('19:10', 'in 09:00, out 13:00, in 13:30, out 16:00, in 16:30, out 18:00, in 19:00')).toMatchObject({ working: true, due: null, finish: null, workedMinutes: 490 });
  });

  describe('when nothing is marked', () => {
    it('still asks for every punch', () => {
      expect(['09:10', '13:10', '13:40', '16:10', '16:40', '21:00'].map((now) => at(now).due?.id)).toEqual(['in@09:00', 'out@13:00', 'in@13:30', 'out@16:00', 'in@16:30', 'out@18:00']);
    });

    it('shows the plan as assumed, never as marked', () => {
      const day = at('13:40');
      expect(line(day)).toBe('(in 09:00) (out 13:00) !in 13:30 ~out 16:00 ~in 16:30 ~out 18:00');
      expect(day).toMatchObject({ working: false, sure: false, workedMinutes: 240 });
      expect(at('14:00', '').steps.some((s) => s.state === 'marked')).toBe(false);
    });

    it('counts no time past the planned check-out', () => {
      expect(at('13:20').workedMinutes).toBe(240);
      expect(at('16:15').workedMinutes).toBe(390);
      expect(at('22:00').workedMinutes).toBe(480);
      // Someone who marked the check-in is still at work.
      expect(at('13:20', 'in 09:00').workedMinutes).toBe(260);
    });

    it('fills in a check-in that was forgotten', () => {
      expect(line(at('13:05', 'out 13:02'))).toBe('(in 09:00) out 13:02 ~in 13:32 ~out 16:00 ~in 16:30 ~out 18:00');
    });

    it('drops the assumption when the first check-in comes later', () => {
      const day = at('13:12', 'in 13:10');
      expect(day).toMatchObject({ workedMinutes: 2, since: '13:10' });
      expect(line(day)).toMatch(/^in 13:10 ~out 16:00/);
    });
  });

  it('ignores a punch that changes nothing', () => {
    expect(line(at('09:10', 'in 09:00, in 09:01'))).toMatch(/^in 09:00 ~out 13:00/);
    expect(line(at('08:00', 'out 07:55'))).toMatch(/^~in 09:00/);
    expect(line(at('13:05', 'in 09:00, out 13:00, out 13:01'))).toMatch(/^in 09:00 out 13:00 ~in 13:30/);
  });

  it('promises no finish past midnight', () => {
    expect(at('21:00', 'in 20:50').finish).toBe('22:20');
    expect(at('23:10', 'in 23:00').finish).toBeNull();
  });

  it('never loses or invents time, whatever is marked', () => {
    const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    let seed = 7;
    const random = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let run = 0; run < 3000; run += 1) {
      const marks: Punch[] = [];
      let t = 480 + random(120);
      let kind: Punch['kind'] = random(8) ? 'in' : 'out';
      while (t < 1300 && marks.length < 8) {
        marks.push({ kind, time: clock(t) });
        if (random(6)) kind = kind === 'in' ? 'out' : 'in';
        t += 1 + random(200);
      }
      const now = Math.min(1439, t + random(60));
      const day = followDay(DAY, marks, clock(now));
      const times = day.steps.map((s) => s.time);
      expect([...times].sort(), JSON.stringify({ marks, now: clock(now), day })).toEqual(times);
      day.steps.forEach((s, i) => expect(s.kind).toBe(i % 2 ? 'out' : 'in'));
      expect(day.steps.filter((s) => s.state === 'due')).toHaveLength(day.due ? 1 : 0);
      expect(day.workedMinutes).toBeGreaterThanOrEqual(0);
      const made = day.steps.filter((s) => s.state === 'marked').map((s) => `${s.kind} ${s.time}`);
      expect(marks.map((m) => `${m.kind} ${m.time}`)).toEqual(expect.arrayContaining(made));
    }
  });
});

describe('saying where the day stands', () => {
  const say = (now: string, marked = '') => Object.values(dayWords(at(now, marked))).join(' | ');
  const full = 'in 09:00, out 13:00, in 13:30, out 16:00, in 16:30';

  it('names what is due and what comes next', () => {
    expect(say('08:00')).toBe('Not started yet | Check in at 09:00');
    expect(say('09:03')).toBe('Time to check in | Due at 09:00');
    expect(say('09:30', 'in 09:12')).toBe('Checked in since 09:12 | Check out at 13:00');
    expect(say('13:01', 'in 09:12')).toBe('Time to check out | Due at 13:00');
    expect(say('13:10', 'in 09:00, out 13:00')).toBe('On a break | Check in at 13:30');
    expect(say('18:00', full)).toBe('8h done, time to check out | Due at 18:00');
  });

  it('sums up the day', () => {
    expect(say('18:05', `${full}, out 18:00`)).toBe('Done for today | 8h worked');
    expect(say('17:45', `${full}, out 17:40`)).toBe('Checked out | 7h 40m worked, 20m short of 8h');
    expect(say('19:10', `${full}, out 18:00, in 19:00`)).toBe('Checked in since 19:00 | 8h 10m worked, so check out when you are ready');
  });

  it('gives the finish, and warns once the day passes 9 hours', () => {
    expect(finishWords(at('09:30', 'in 09:12'))).toEqual({ text: '8h at 18:12', long: false });
    expect(finishWords(at('14:00', 'in 09:00, out 13:00, in 13:50'))).toEqual({ text: '8h at 18:20, 9h 20m after your first check-in', long: true });
    expect(finishWords(at('18:05', `${full}, out 18:00`))).toBeNull();
  });

  it('pairs each check-in with its check-out', () => {
    expect(stepPairs(at('09:00').steps).map((p) => `${p.in.time}-${p.out?.time}`)).toEqual(['09:00-13:00', '13:30-16:00', '16:30-18:00']);
    expect(stepPairs(at('19:10', `${full}, out 18:00, in 19:00`).steps).at(-1)).toMatchObject({ in: { time: '19:00' }, out: null });
  });
});
