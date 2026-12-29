/** How to point a Jira system webhook at this Workberry, and whether events are arriving. */
import { useWebhookInfo } from '../../api';
import { relativeTime } from '../../lib/format';
import { useTick } from '../../lib/hooks';
import { LoadError } from '../LoadError';

export function WebhookCard() {
  const info = useWebhookInfo();
  useTick();
  return (
    <section className="card p-5">
      <h2 className="text-lg font-semibold">Jira webhooks</h2>
      <p className="mt-1 text-sm text-slate-500">
        Optional. With a webhook, worklog and ticket changes land here within a second instead of waiting for the next sync. The periodic sync keeps running as the safety net.
      </p>
      {info.data ? (
        <div className="mt-4 space-y-3 text-sm">
          {info.data.configured ? (
            <>
              <p>
                <span className="badge bg-emerald-100 text-emerald-800">Secret set</span>{' '}
                <span className="text-slate-600">
                  {info.data.eventsLast24h} event{info.data.eventsLast24h === 1 ? '' : 's'} in the last 24h · last {relativeTime(info.data.lastEventAt)}
                </span>
              </p>
              <ol className="list-decimal space-y-1 pl-5 text-slate-700">
                <li>
                  In Jira: <span className="font-medium">Settings → System → WebHooks → Create a WebHook</span>.
                </li>
                <li>
                  URL (replace the placeholder with the value of <code className="rounded bg-slate-100 px-1 text-xs">JIRA_WEBHOOK_SECRET</code>):
                  <code className="mt-1 block break-all rounded bg-slate-100 px-2 py-1 text-xs">
                    {info.data.url ?? 'Set PUBLIC_URL in the API environment to see the full URL'}
                  </code>
                </li>
                <li>
                  Events: <span className="text-slate-600">{info.data.events.join(', ')}</span>. Scope it to the team project with a JQL filter.
                </li>
              </ol>
            </>
          ) : (
            <p className="text-slate-600">
              Not enabled. Set <code className="rounded bg-slate-100 px-1 text-xs">JIRA_WEBHOOK_SECRET</code> (16+ characters) and{' '}
              <code className="rounded bg-slate-100 px-1 text-xs">PUBLIC_URL</code> in the API environment, restart, and the registration steps appear here. Jira
              must be able to reach that URL, so a laptop needs a tunnel.
            </p>
          )}
        </div>
      ) : info.isError ? (
        <LoadError query={info} what="the webhook" className="mt-4" />
      ) : (
        <div className="mt-4 h-24 animate-pulse rounded bg-slate-100" />
      )}
    </section>
  );
}
