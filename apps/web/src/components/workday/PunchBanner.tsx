/**
 * Announces a check-in or check-out that is due: a browser notification while Workberry is open in
 * any tab, and a banner on every page but Today, whose own card says it.
 */
import { useLocation } from '@tanstack/react-router';
import { dayWords, punchName } from '@workberry/core/workday';
import { AlarmClock } from 'lucide-react';
import { useEffect } from 'react';
import { useWorkday } from '../../api';
import { notify } from '../../lib/notifications';
import { AlreadyDone, PunchButton } from './PunchButton';

const SEEN = 'workberry.punch-announced';

export function PunchBanner() {
  const workday = useWorkday().data;
  const { pathname } = useLocation();
  const day = workday?.day;
  const due = workday?.notify ? day?.due : null;
  const id = due && `${workday!.date} ${due.id}`;

  useEffect(() => {
    if (!id || !day?.due || localStorage.getItem(SEEN) === id) return;
    localStorage.setItem(SEEN, id);
    notify(dayWords(day).title, `${dayWords(day).detail}. Click to open Workberry, then press ${punchName(day.due.kind)}.`, `workberry-${id}`);
  }, [id, day]);

  if (!workday || !day || !due || pathname === '/') return null;
  const words = dayWords(day);
  return (
    <div className="border-b border-indigo-200 bg-indigo-50" role="status">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 text-sm text-indigo-950">
        <AlarmClock className="h-4 w-4 shrink-0" />
        <span className="flex-1">
          <span className="font-medium">{words.title}</span> · {words.detail}
        </span>
        <AlreadyDone due={due} />
        <PunchButton workday={workday} kind={due.kind} primary />
      </div>
    </div>
  );
}
