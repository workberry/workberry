/** Lead only: how many hours a day one person has for the team's work. */
import { useState, type FormEvent } from 'react';
import type { Member } from '@workberry/api-client';
import { useMembers, useSettings, useUpdateMember } from '../../api';
import { hours } from '../../lib/planView';
import { LoadError } from '../LoadError';
import { Modal } from '../Modal';
import { errorMessage, useToast } from '../Toast';

export function HoursDialog({ accountId, onClose }: { accountId: string; onClose: () => void }) {
  const members = useMembers();
  const settings = useSettings();
  const member = members.data?.find((m) => m.accountId === accountId);
  return (
    <Modal title="Hours a day" description={member && `What ${member.displayName} can work on a full day. Holidays and leave come off this.`} onClose={onClose}>
      <LoadError query={members} what="the members" />
      <LoadError query={settings} what="the team’s default" />
      {member && settings.data ? (
        <Editor member={member} teamMinutes={settings.data.dailyTargetMinutes} onClose={onClose} />
      ) : (
        !members.isError && !settings.isError && <div className="h-40 animate-pulse rounded-lg bg-slate-100" />
      )}
    </Modal>
  );
}

function Editor({ member, teamMinutes, onClose }: { member: Member; teamMinutes: number; onClose: () => void }) {
  const save = useUpdateMember();
  const toast = useToast();
  const before = member.dailyTargetMinutes;
  const [own, setOwn] = useState(before !== null);
  const [text, setText] = useState(String((before ?? teamMinutes) / 60));
  const typed = text.trim() === '' ? NaN : Number(text);
  const valid = Number.isFinite(typed) && typed >= 0 && typed <= 24;
  const minutes = own ? Math.round(typed * 60) : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (own && !valid) return;
    save.mutate(
      { accountId: member.accountId, patch: { dailyTargetMinutes: minutes } },
      {
        onSuccess: () => {
          toast.push('success', `${member.displayName} has ${hours(minutes ?? teamMinutes)} a day`, 'Capacity is updated');
          onClose();
        },
        onError: (e) => toast.push('error', 'Could not save the hours', errorMessage(e)),
      },
    );
  };

  return (
    <form onSubmit={submit} className="space-y-4 text-sm">
      <fieldset className="space-y-2">
        <legend className="sr-only">Hours a day</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name="hours" checked={!own} onChange={() => setOwn(false)} />
          The team’s default, {hours(teamMinutes)}
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2">
            <input type="radio" name="hours" checked={own} onChange={() => setOwn(true)} />
            Their own
          </label>
          <input
            type="number"
            min={0}
            max={24}
            step={0.5}
            aria-label="Their own hours a day"
            className="input w-20 text-right"
            value={text}
            onFocus={() => setOwn(true)}
            onChange={(e) => setText(e.target.value)}
          />
          <span className="text-slate-500">hours</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setOwn(true);
              setText('0');
            }}
          >
            Set to 0
          </button>
        </div>
      </fieldset>
      <p className="min-h-14 rounded-md bg-slate-50 px-3 py-2 text-slate-700" aria-live="polite">
        {own && !valid
          ? 'Enter 0 to 24 hours.'
          : minutes === 0
            ? 'They stay on the plan and can still log time, but add no capacity. No hours are expected of them, and they get no reminders.'
            : `${hours((minutes ?? teamMinutes) * 5)} in a full week of five days.`}
      </p>
      <div className="flex items-center justify-end gap-2">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={save.isPending || (own && !valid) || minutes === before}>
          {save.isPending ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  );
}
