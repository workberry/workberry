import { isUnreachable } from '@workberry/api-client';
import { formatDateLabel } from '@workberry/core/time';
import { useLogWork } from '../api';
import type { LogEntry } from './LogForm';
import { errorMessage, useToast } from './Toast';

/** Logs what a form holds and says how it went; resolves true when it was saved. */
export function useLogEntry() {
  const log = useLogWork();
  const toast = useToast();
  const submit = async (key: string, values: LogEntry, seconds: number, meetingId?: string): Promise<boolean> => {
    try {
      const result = await log.mutateAsync({ key, body: { timeSpentSeconds: seconds, date: values.date, time: values.time, comment: values.comment.trim(), ...(meetingId ? { meetingId } : {}) } });
      toast.push('success', `Logged ${result.worklog.timeSpent} on ${key} for ${formatDateLabel(values.date)}`);
      for (const warning of result.warnings) toast.push('warning', warning);
      return true;
    } catch (error) {
      toast.push('error', 'Could not log work', isUnreachable(error) ? 'Workberry could not be reached. Look at the entries of that day before you try again, in case it was saved.' : errorMessage(error));
      return false;
    }
  };
  return { submit, busy: log.isPending };
}
