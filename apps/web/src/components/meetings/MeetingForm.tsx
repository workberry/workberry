import type { Meeting } from '@workberry/api-client';
import { formatDuration, toTime } from '@workberry/core/time';
import { useState } from 'react';
import { useChooseForMeeting } from '../../api';
import { fillDraftKey } from '../../lib/drafts';
import { LogForm } from '../LogForm';
import { errorMessage, useToast } from '../Toast';
import { useLogEntry } from '../useLogEntry';
import { TicketChooser } from './TicketChooser';

/** One meeting, opened: first the ticket it goes on, then the entry to check and save. */
export function MeetingForm({ meeting, date, today, timeZone, changeTicket, onClose }: { meeting: Meeting; date: string; today: string; timeZone: string; changeTicket: boolean; onClose: () => void }) {
  const [choosing, setChoosing] = useState(changeTicket || !meeting.issueKey);
  const choose = useChooseForMeeting();
  const { submit, busy } = useLogEntry();
  const toast = useToast();
  const failed = (e: unknown) => toast.push('error', 'Could not save that', errorMessage(e));
  const draftKey = fillDraftKey(date, `meeting:${meeting.id}`);

  return (
    <div className="mt-3 rounded-md border border-indigo-100 bg-indigo-50/50 p-3">
      {choosing || !meeting.issueKey ? (
        <TicketChooser
          title={meeting.title}
          current={meeting.issueKey}
          repeats={meeting.repeats}
          busy={choose.isPending}
          onUse={(issueKey, remember) => choose.mutate({ id: meeting.id, choice: { issueKey, remember } }, { onSuccess: () => (changeTicket ? onClose() : setChoosing(false)), onError: failed })}
          onNever={
            meeting.repeats
              ? () =>
                  choose.mutate(
                    { id: meeting.id, choice: { never: true } },
                    {
                      onSuccess: () => {
                        toast.push('success', `${meeting.title} will not be offered for logging any more`, 'You can change that in Settings');
                        onClose();
                      },
                      onError: failed,
                    },
                  )
              : undefined
          }
          onCancel={onClose}
        />
      ) : (
        <>
          <LogForm
            key={draftKey}
            draftKey={draftKey}
            initial={{ duration: formatDuration((meeting.end - meeting.start) * 60), date, time: toTime(meeting.start), comment: meeting.confidential ? '' : meeting.title }}
            today={today}
            timeZone={timeZone}
            submitLabel={`Log on ${meeting.issueKey}`}
            busy={busy}
            autoFocus
            onSubmit={async (values, seconds) => {
              const saved = await submit(meeting.issueKey!, values, seconds, meeting.id);
              if (saved) onClose();
              return saved;
            }}
            onCancel={onClose}
          />
          <p className="mt-2 text-xs text-slate-500">
            This is the planned time: change it if the meeting ran longer. Your team can read the comment in Jira{meeting.confidential && ', so the title of this private meeting is left out'}.
          </p>
        </>
      )}
    </div>
  );
}
