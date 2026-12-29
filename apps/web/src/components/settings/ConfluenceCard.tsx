/** The Confluence space the team works in, what is in it, and where capacity reports go. */
import { ExternalLink } from 'lucide-react';
import { useState } from 'react';
import type { ConfluenceSettings } from '@workberry/api-client';
import { useConfluenceSettings, useMe, useSpacePages } from '../../api';
import { LoadError } from '../LoadError';
import { LeadsOnly } from './Field';
import { SpaceContents } from './SpaceContents';
import { SpacePicker } from './SpacePicker';

export function ConfluenceCard() {
  const settings = useConfluenceSettings();
  const me = useMe();
  const lead = me.data?.role === 'lead';
  const [changing, setChanging] = useState(false);

  return (
    <section className="card p-5">
      <h2 className="text-lg font-semibold">Confluence</h2>
      <p className="mt-1 text-sm text-slate-500">
        Uses the same Atlassian credential as Jira. Workberry only reads the space, except when someone publishes a capacity report from the Team page.
      </p>
      <LoadError query={settings} what="the Confluence settings" className="mt-4" />
      {settings.data && me.data ? (
        <Body key={settings.data.spaceId} settings={settings.data} lead={lead} changing={changing} setChanging={setChanging} />
      ) : (
        !settings.isError && <div className="mt-4 h-32 animate-pulse rounded bg-slate-100" />
      )}
    </section>
  );
}

function Body({ settings, lead, changing, setChanging }: { settings: ConfluenceSettings; lead: boolean; changing: boolean; setChanging: (on: boolean) => void }) {
  if (!settings.spaceId) {
    if (lead) return <SpacePicker currentId={null} onDone={() => setChanging(false)} />;
    return (
      <div className="mt-4 space-y-3 text-sm text-slate-700">
        <p>No space is connected yet.</p>
        <LeadsOnly>A lead of the team chooses the space.</LeadsOnly>
      </div>
    );
  }
  if (lead && changing) return <SpacePicker currentId={settings.spaceId} onDone={() => setChanging(false)} />;
  return <ConnectedSpace settings={settings} spaceId={settings.spaceId} lead={lead} onChange={() => setChanging(true)} />;
}

function ConnectedSpace({ settings, spaceId, lead, onChange }: { settings: ConfluenceSettings; spaceId: string; lead: boolean; onChange: () => void }) {
  const url = useSpacePages(spaceId).data?.space.url;
  return (
    <div className="mt-4 space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
        <span className="min-w-0 basis-full sm:flex-1 sm:basis-0">
          <span className="block truncate font-medium text-slate-900">{settings.spaceName}</span>
          <span className="block text-xs text-slate-500">Connected space · {settings.spaceKey}</span>
        </span>
        {url && (
          <a href={url} target="_blank" rel="noreferrer" className="btn btn-sm">
            Open in Confluence
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
        {lead && (
          <button type="button" className="btn btn-sm" onClick={onChange}>
            Change
          </button>
        )}
      </div>
      <SpaceContents spaceId={spaceId} parentPageId={settings.parentPageId} lead={lead} />
    </div>
  );
}
