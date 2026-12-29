/** Work times kept on the phone itself. They are not sent anywhere, and the computer does not know them. */
import { addDays, localTime, todayIn } from '../time/zone';
import { toMinutes } from '../time/clock';
import type { Punch, PunchKind } from '../workday/follow';
import { atWork, punchProblem, workTimes, type AtWork, type WorkTimes } from '../workday/today';
import { checkWindows, describeWindows, sortWindows, type WorkWindow } from '../workday/windows';
import { PhoneError } from './connection';
import { readJson, writeJson, type PhoneStore } from './store';

const USUAL = 'usual_day';
const DAYS = 'days';
/** Earlier days are only needed to fill them in, which happens within days. */
const KEEP_DAYS = 14;

interface KeptDay {
  windows?: WorkWindow[];
  punches: Punch[];
}
type KeptDays = Record<string, KeptDay>;

export interface PhoneWorkTimes extends WorkTimes {
  /** The team's time clock and whether Workberry may punch it are known to a computer only. */
  clockUrl: null;
  clockDirect: null;
}

export interface WorkTimesOptions {
  store: PhoneStore;
  timeZone: string;
  isWeekend: (date: string) => boolean;
  now: () => Date;
}

export function createWorkTimes({ store, timeZone, isWeekend, now }: WorkTimesOptions) {
  const usualDay = async () => (await readJson<{ windows: WorkWindow[]; notify: boolean }>(store, USUAL)) ?? { windows: [], notify: true };
  const days = async () => (await readJson<KeptDays>(store, DAYS)) ?? {};

  async function get(): Promise<PhoneWorkTimes> {
    const date = todayIn(timeZone, now());
    const { windows, notify } = await usualDay();
    const today = (await days())[date];
    return {
      ...workTimes({
        date,
        time: localTime(now(), timeZone),
        timeZone,
        usual: windows,
        own: today?.windows ?? null,
        punches: today?.punches ?? [],
        notify,
        offOn: (day) => (isWeekend(day) ? 'weekend' : null),
        half: false,
      }),
      clockUrl: null,
      clockDirect: null,
    };
  }

  async function changeToday(change: (day: KeptDay) => KeptDay): Promise<PhoneWorkTimes> {
    const date = todayIn(timeZone, now());
    const all = await days();
    const kept = Object.fromEntries(Object.entries(all).filter(([day]) => day > addDays(date, -KEEP_DAYS)));
    await writeJson(store, DAYS, { ...kept, [date]: change(all[date] ?? { punches: [] }) });
    return get();
  }

  function usable(windows: readonly WorkWindow[]): WorkWindow[] {
    if (!checkWindows(windows).usable) throw new PhoneError(describeWindows(windows) ?? 'These windows cannot be used');
    return sortWindows(windows);
  }
  const usualAgain = ({ punches }: KeptDay): KeptDay => ({ punches });

  return {
    get,

    /** No windows at all stops using work times, today's own included. */
    async setUsual(input: { windows: readonly WorkWindow[]; notify: boolean }): Promise<PhoneWorkTimes> {
      if (!input.windows.length) {
        await store.remove(USUAL);
        return changeToday(usualAgain);
      }
      await writeJson(store, USUAL, { windows: usable(input.windows), notify: input.notify });
      return get();
    },

    /** Other times for today only; null goes back to the usual ones. */
    setToday: async (windows: readonly WorkWindow[] | null): Promise<PhoneWorkTimes> => {
      const own = windows && usable(windows);
      return changeToday((day) => (own ? { ...day, windows: own } : usualAgain(day)));
    },

    async punch({ kind, time }: { kind: PunchKind; time?: string }): Promise<PhoneWorkTimes> {
      const { windows, date, now: clock } = await get();
      if (!windows.length) throw new PhoneError('There are no work times for today');
      const at = time ?? clock;
      if (at > clock) throw new PhoneError(`${at} is still to come`);
      const problem = punchProblem(windows, (await days())[date]?.punches ?? [], { kind, time: at }, clock);
      if (problem) throw new PhoneError(problem);
      return changeToday((day) => ({ ...day, punches: [...day.punches, { kind, time: at }] }));
    },

    undo: () => changeToday((day) => ({ ...day, punches: day.punches.slice(0, -1) })),

    /** When they were at work on a day, today or earlier. */
    async on(date: string, targetMinutes: number): Promise<AtWork> {
      const day = (await days())[date];
      const until = date === todayIn(timeZone, now()) ? toMinutes(localTime(now(), timeZone)) : 24 * 60;
      return atWork(day?.windows ?? (await usualDay()).windows, day?.punches ?? [], until, targetMinutes);
    },
  };
}
