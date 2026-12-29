import { useLiveUpdates, useMembers, useRefreshSync, useSyncStatus } from '../../api';
import { LoadError } from '../LoadError';
import { CoreTeamEditor } from '../plan/CoreTeamDialog';
import { errorMessage } from '../Toast';
import { Working } from './EnvSteps';
import { StepHeading } from './GuideFrame';

/** People come from Jira, so the first read of the project has to be over before anyone can be picked. */
export function PeopleStep({ onNext }: { onNext: () => void }) {
  useLiveUpdates();
  const sync = useSyncStatus();
  const members = useMembers();
  const refresh = useRefreshSync();
  const reading = Boolean(sync.data?.running || refresh.isPending);
  const last = sync.data?.runs[0];
  const failed = !reading && sync.data?.lastOkAt === null && last?.status === 'failed';
  const ready = sync.data?.lastOkAt && members.data;

  return (
    <>
      <StepHeading title="People">Tick who is on your team. The dashboard and the plan are about these people, each with their own colour. You can change this later under Plan.</StepHeading>
      <LoadError query={members} what="the people" className="mb-4" />
      {ready ? (
        <CoreTeamEditor members={members.data} suggested={members.data.filter((m) => m.me)} onClose={onNext} onSaved={onNext} labels={{ cancel: 'Skip', save: 'Save and go on' }} />
      ) : (
        <>
          {failed ? (
            <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
              <p className="font-medium">Your tickets could not be read from Jira.</p>
              <p className="mt-0.5">{refresh.error ? errorMessage(refresh.error) : last.error}</p>
              <button type="button" className="btn btn-sm mt-2" onClick={() => refresh.mutate(true)}>
                Try again
              </button>
            </div>
          ) : (
            <Working title="Reading your tickets from Jira…">This takes up to a minute the first time. The people who work on them show up here.</Working>
          )}
          <div className="mt-6 flex justify-end">
            <button type="button" className="btn" onClick={onNext}>
              Skip
            </button>
          </div>
        </>
      )}
    </>
  );
}
