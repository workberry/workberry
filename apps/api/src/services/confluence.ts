/**
 * Confluence with the same credential: pick a space and parent, publish the sprint
 * capacity report as a page (create once, then update in place), and list the pages linked to a ticket.
 */
import {
  AtlassianHttpError,
  confluencePageUrl,
  createPage,
  findPageByTitle,
  formatDateLabel,
  getFolder,
  getPage,
  getRemoteLinks,
  getSpace,
  getSpacePages,
  getTeamSpaces,
  getUserNames,
  searchCql,
  updatePage,
  xhtml,
  type ConfluenceFolder,
  type ConfluencePage,
  type ConfluenceSpace,
} from '@workberry/core';
import { confluencePages, teams, writeAudit } from '@workberry/db';
import { and, eq } from 'drizzle-orm';
import type { AppContext } from '../context';
import { getTeam, listCalendar, sprintGrid, type SprintGridResponse } from './capacity';
import { isWeek } from './weeks';
import { HttpError, badRequest } from './errors';
import { getIssueByKey } from './queries';
import { requireLead } from './team';
import { jiraErrorMessage } from './worklogs';

export interface SpaceDto {
  id: string;
  key: string;
  name: string;
  url: string;
}

const toSpaceDto = (ctx: AppContext, s: ConfluenceSpace): SpaceDto => ({ id: s.id, key: s.key, name: s.name, url: confluencePageUrl(ctx.env.JIRA_SITE_URL, s._links?.webui) });

export async function listSpaces(ctx: AppContext): Promise<SpaceDto[]> {
  try {
    const spaces = await getTeamSpaces(ctx.jira);
    return spaces
      .filter((s) => s.status !== 'archived')
      .map((s) => toSpaceDto(ctx, s));
  } catch (error) {
    throw new HttpError(502, `Confluence: ${jiraErrorMessage(error)}`);
  }
}

export interface ConfluenceSettingsDto {
  spaceId: string | null;
  spaceKey: string | null;
  spaceName: string | null;
  parentPageId: string | null;
  configured: boolean;
}

export async function getConfluenceSettings(ctx: AppContext): Promise<ConfluenceSettingsDto> {
  const team = await getTeam(ctx);
  return {
    spaceId: team.confluenceSpaceId,
    spaceKey: team.confluenceSpaceKey,
    spaceName: team.confluenceSpaceName,
    parentPageId: team.confluenceParentPageId,
    configured: Boolean(team.confluenceSpaceId),
  };
}

/** Reads one thing from Confluence; a 404 stays a 404, anything else is Confluence's trouble. */
async function readConfluence<T>(read: Promise<T>): Promise<T> {
  try {
    return await read;
  } catch (error) {
    throw new HttpError(error instanceof AtlassianHttpError && error.status === 404 ? 404 : 502, `Confluence: ${jiraErrorMessage(error)}`);
  }
}

export async function updateConfluenceSettings(
  ctx: AppContext,
  patch: { spaceId?: string | null; parentPageId?: string | null },
): Promise<ConfluenceSettingsDto> {
  const set: Partial<typeof teams.$inferInsert> = {};
  const current = (await getTeam(ctx)).confluenceSpaceId;
  const spaceId = patch.spaceId === undefined ? current : patch.spaceId || null;
  // A parent page belongs to one space, so it does not survive a move to another.
  if (spaceId !== current) set.confluenceParentPageId = null;
  if (patch.spaceId !== undefined) {
    if (patch.spaceId === null || patch.spaceId === '') {
      set.confluenceSpaceId = null;
      set.confluenceSpaceKey = null;
      set.confluenceSpaceName = null;
    } else {
      const space = await readConfluence(getSpace(ctx.jira, patch.spaceId));
      set.confluenceSpaceId = space.id;
      set.confluenceSpaceKey = space.key;
      set.confluenceSpaceName = space.name;
    }
  }
  if (patch.parentPageId !== undefined) {
    if (patch.parentPageId) {
      const page = await readConfluence(getPage(ctx.jira, patch.parentPageId));
      if (page.spaceId !== spaceId) throw badRequest(`“${page.title}” is not a page in the chosen Confluence space`);
    }
    set.confluenceParentPageId = patch.parentPageId || null;
  }
  if (Object.keys(set).length) await ctx.db.update(teams).set(set).where(eq(teams.id, ctx.teamId));
  return getConfluenceSettings(ctx);
}

export interface SpaceEntryDto {
  id: string;
  kind: 'page' | 'folder';
  title: string;
  /** Null at the top, or when Confluence would not say. */
  parentId: string | null;
  depth: number;
  url: string;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface SpacePagesDto {
  space: SpaceDto;
  homePageId: string | null;
  /** Every page and folder in the order Confluence shows them, each parent before its children. */
  entries: SpaceEntryDto[];
  /** The space has more pages than are listed. */
  truncated: boolean;
}

/** Folders are not in the page list; look up the ones the pages sit in, then the ones those sit in. */
async function foldersAround(ctx: AppContext, pages: ConfluencePage[]): Promise<ConfluenceFolder[]> {
  const folders = new Map<string, ConfluenceFolder>();
  let inside: Pick<ConfluencePage, 'parentId' | 'parentType'>[] = pages.filter((p) => p.parentType === 'folder' && p.parentId);
  while (inside.length) {
    const ids = [...new Set(inside.map((x) => x.parentId!))].filter((id) => !folders.has(id));
    const found = await Promise.all(
      ids.map((id) =>
        getFolder(ctx.jira, id).catch((error: unknown): ConfluenceFolder => {
          ctx.log.warn({ err: error, folderId: id }, 'confluence folder unavailable');
          return { id, title: 'Folder' };
        }),
      ),
    );
    for (const folder of found) folders.set(folder.id, folder);
    inside = found.filter((f) => f.parentType === 'folder' && f.parentId);
  }
  return [...folders.values()];
}

/** Parents before children, siblings in Confluence's own order. */
export function treeOrder<T extends { id: string; parentId: string | null; position: number }>(nodes: T[]): (T & { depth: number })[] {
  const ids = new Set(nodes.map((n) => n.id));
  const children = new Map<string | null, T[]>();
  for (const node of nodes) {
    // A parent that is not listed (a whiteboard, or past the limit) leaves its children at the top.
    const parent = node.parentId && ids.has(node.parentId) ? node.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), node]);
  }
  const out: (T & { depth: number })[] = [];
  const add = (parent: string | null, depth: number) => {
    for (const node of (children.get(parent) ?? []).sort((a, b) => a.position - b.position)) {
      out.push({ ...node, parentId: parent, depth });
      add(node.id, depth + 1);
    }
  };
  add(null, 0);
  return out;
}

/** What is in a space. Reads titles and dates only; page text stays in Confluence. */
export async function spacePages(ctx: AppContext, spaceId: string): Promise<SpacePagesDto> {
  const team = await getTeam(ctx);
  if (spaceId !== team.confluenceSpaceId) await requireLead(ctx, 'look into a Confluence space the team has not chosen');
  const [space, { pages, truncated }] = await readConfluence(Promise.all([getSpace(ctx.jira, spaceId), getSpacePages(ctx.jira, spaceId)]));
  const editors = [...new Set(pages.map((p) => p.version?.authorId).filter((id): id is string => Boolean(id)))];
  const [folders, names] = await Promise.all([
    foldersAround(ctx, pages),
    getUserNames(ctx.jira, editors).catch((error: unknown) => {
      ctx.log.warn({ err: error }, 'names of page editors unavailable');
      return new Map<string, string>();
    }),
  ]);
  const link = (webui: string | undefined, id: string) => confluencePageUrl(ctx.env.JIRA_SITE_URL, webui, id);
  const nodes = [
    ...pages.map((p) => ({
      id: p.id,
      kind: 'page' as const,
      title: p.title,
      parentId: p.parentId ?? null,
      position: p.position ?? 0,
      url: link(p._links?.webui, p.id),
      updatedAt: p.version?.createdAt ?? null,
      updatedBy: names.get(p.version?.authorId ?? '') ?? null,
    })),
    ...folders.map((f) => ({
      id: f.id,
      kind: 'folder' as const,
      title: f.title,
      parentId: f.parentId ?? null,
      position: f.position ?? 0,
      url: link(f._links?.webui ?? `/spaces/${space.key}/folder/${f.id}`, f.id),
      updatedAt: null,
      updatedBy: null,
    })),
  ];
  return {
    space: toSpaceDto(ctx, space),
    homePageId: space.homepageId ?? null,
    entries: treeOrder(nodes).map(({ position: _position, ...entry }) => entry),
    truncated,
  };
}

const hours = (minutes: number) => (Math.round((minutes / 60) * 10) / 10).toString();

/** XHTML storage body for the sprint capacity report. */
export function sprintReportStorage(data: SprintGridResponse, notes: Record<string, string>, generatedAt: Date): string {
  const { grid, sprint, toDate } = data;
  const weekly = isWeek(sprint.id);
  const period = weekly ? 'week' : 'sprint';
  const over = grid.days.every((d) => d.date <= data.today);
  const dayHeader = grid.days
    .map((d) => `<th>${xhtml(formatDateLabel(d.date))}<br/><small>${xhtml(d.kind === 'full' ? `${hours(d.capacityMinutes)}h` : d.kind)}</small></th>`)
    .join('');
  const rows = grid.rows
    .map((row) => {
      const cells = grid.days
        .map((d) => {
          const minutes = row.minutesByDay[d.date] ?? 0;
          // Days off, the team's or their own, are grey; why someone is away stays in Workberry.
          const capacity = row.capacityByDay[d.date] ?? d.capacityMinutes;
          const style =
            capacity === 0
              ? ' style="background-color:#f4f5f7"'
              : d.date > data.today
                ? ''
                : minutes >= capacity
                  ? ' style="background-color:#e3fcef"'
                  : minutes > 0
                    ? ' style="background-color:#fffae6"'
                    : ' style="background-color:#ffebe6"';
          return `<td${style}>${minutes > 0 ? xhtml(hours(minutes)) : ''}</td>`;
        })
        .join('');
      const pt = toDate.perPerson.find((p) => p.accountId === row.accountId);
      const expected = over ? row.expectedMinutes : (pt?.expectedMinutes ?? row.expectedMinutes);
      const missing = over ? row.missingMinutes : (pt?.missingMinutes ?? row.missingMinutes);
      return `<tr><td><strong>${xhtml(row.displayName)}</strong></td>${cells}<td><strong>${hours(row.loggedMinutes)}h</strong></td><td>${hours(expected)}h</td><td>${missing > 0 ? `${hours(missing)}h` : expected > 0 ? '✓' : '–'}</td><td>${row.outsideWindowMinutes > 0 ? `${hours(row.outsideWindowMinutes)}h` : ''}</td></tr>`;
    })
    .join('');
  const teamCells = grid.days
    .map((d) => {
      const minutes = grid.rows.reduce((s, r) => s + (r.minutesByDay[d.date] ?? 0), 0);
      return `<td>${minutes > 0 ? hours(minutes) : ''}</td>`;
    })
    .join('');
  const special = grid.days.filter((d) => d.kind === 'half' || d.kind === 'holiday');
  const specialList = special.length
    ? `<ul>${special.map((d) => `<li>${xhtml(formatDateLabel(d.date))}: ${xhtml(d.kind)}${notes[d.date] ? ` (${xhtml(notes[d.date])})` : ''}</li>`).join('')}</ul>`
    : `<p>No half-days or holidays in this ${period}.</p>`;
  const first = grid.days[0]?.date ?? '';
  const last = grid.days.at(-1)?.date ?? '';
  return [
    `<p><em>Generated by Workberry on ${xhtml(generatedAt.toISOString().slice(0, 16).replace('T', ' '))} UTC. Hours logged on ${weekly ? 'the project’s tickets' : 'sprint tickets'} with a start date inside the ${period}${weekly ? '' : ' window'}; totals in decimal hours.</em></p>`,
    `<h2>${xhtml(sprint.name)}</h2>`,
    `<p>${xhtml(formatDateLabel(first, true))} to ${xhtml(formatDateLabel(last, true))} · ${xhtml(sprint.state)} · team expected ${hours(over ? grid.totals.expectedMinutes : toDate.expectedMinutes)}h, logged ${hours(grid.totals.loggedMinutes)}h, missing ${hours(over ? grid.totals.missingMinutes : toDate.missingMinutes)}h.</p>`,
    `<table><tbody><tr><th>Person</th>${dayHeader}<th>Logged</th><th>${over ? 'Expected' : 'Expected so far'}</th><th>Missing</th><th>Outside window</th></tr>${rows}<tr><td><strong>Team</strong></td>${teamCells}<td><strong>${hours(grid.totals.loggedMinutes)}h</strong></td><td>${hours(over ? grid.totals.expectedMinutes : toDate.expectedMinutes)}h</td><td>${hours(over ? grid.totals.missingMinutes : toDate.missingMinutes)}h</td><td>${grid.totals.outsideWindowMinutes > 0 ? `${hours(grid.totals.outsideWindowMinutes)}h` : ''}</td></tr></tbody></table>`,
    `<h3>Calendar</h3>${specialList}`,
    ...(weekly ? [] : [`<p><small>Outside window = hours on these tickets dated before or after the sprint; they are shown so nothing is silently dropped, but they do not count towards the sprint.</small></p>`]),
  ].join('');
}

export interface PublishResult {
  pageId: string;
  title: string;
  url: string;
  version: number;
  created: boolean;
}

/** Titles are unique in a space, so a week also says its year. */
export function sprintReportTitle({ id, name }: { id: number; name: string }, firstDay: string): string {
  return isWeek(id) ? `${name} ${firstDay.slice(0, 4)} — capacity` : `Sprint ${name} — capacity`;
}

export async function sprintReportStatus(ctx: AppContext, sprintId: number) {
  const [row] = await ctx.db
    .select()
    .from(confluencePages)
    .where(and(eq(confluencePages.teamId, ctx.teamId), eq(confluencePages.kind, 'sprint-report'), eq(confluencePages.sprintId, sprintId)));
  return row
    ? { pageId: row.pageId, title: row.title, url: row.url, version: row.version, publishedAt: row.publishedAt.toISOString() }
    : null;
}

/** Create or update "Sprint <name> — capacity" under the configured parent. */
export async function publishSprintReport(ctx: AppContext, sprintId: number): Promise<PublishResult> {
  const team = await getTeam(ctx);
  if (!team.confluenceSpaceId) throw badRequest('Choose a Confluence space in Settings first');
  const data = await sprintGrid(ctx, sprintId);
  const noteRows = await listCalendar(ctx);
  const notes = Object.fromEntries(noteRows.filter((r) => r.note).map((r) => [r.date, r.note!]));
  const title = sprintReportTitle(data.sprint, data.grid.days[0]?.date ?? data.today);
  const storage = sprintReportStorage(data, notes, ctx.now());

  const known = await sprintReportStatus(ctx, sprintId);
  let page: ConfluencePage;
  let created = false;
  try {
    let existing: ConfluencePage | undefined;
    if (known) {
      existing = await getPage(ctx.jira, known.pageId).catch((error: unknown) => {
        if (error instanceof AtlassianHttpError && error.status === 404) return undefined;
        throw error;
      });
    }
    existing ??= await findPageByTitle(ctx.jira, team.confluenceSpaceId, title);
    if (existing) {
      const version = (existing.version?.number ?? 0) + 1;
      try {
        page = await updatePage(ctx.jira, existing.id, { title, storage, version, message: 'Workberry sprint report' });
      } catch (error) {
        // Someone else saved in between: re-read the version and retry once.
        if (!(error instanceof AtlassianHttpError && error.status === 409)) throw error;
        const fresh = await getPage(ctx.jira, existing.id);
        page = await updatePage(ctx.jira, existing.id, { title, storage, version: (fresh.version?.number ?? version) + 1, message: 'Workberry sprint report' });
      }
    } else {
      page = await createPage(ctx.jira, {
        spaceId: team.confluenceSpaceId,
        title,
        storage,
        ...(team.confluenceParentPageId ? { parentId: team.confluenceParentPageId } : {}),
      });
      created = true;
    }
  } catch (error) {
    const message = `Confluence: ${jiraErrorMessage(error)}`;
    await ctx.db.insert(writeAudit).values({ userId: ctx.currentUserId, action: 'confluence.page', issueKey: null, request: { sprintId, title }, responseStatus: 502, error: message, createdAt: ctx.now() });
    throw new HttpError(502, message);
  }

  const url = confluencePageUrl(ctx.env.JIRA_SITE_URL, page._links?.webui, page.id);
  const version = page.version?.number ?? 1;
  await ctx.db
    .insert(confluencePages)
    .values({ teamId: ctx.teamId, kind: 'sprint-report', sprintId, pageId: page.id, title, url, version, publishedAt: ctx.now() })
    .onConflictDoUpdate({
      target: [confluencePages.teamId, confluencePages.kind, confluencePages.sprintId],
      set: { pageId: page.id, title, url, version, publishedAt: ctx.now() },
    });
  await ctx.db.insert(writeAudit).values({ userId: ctx.currentUserId, action: 'confluence.page', issueKey: null, request: { sprintId, title, pageId: page.id }, responseStatus: created ? 201 : 200, createdAt: ctx.now() });
  return { pageId: page.id, title, url, version, created };
}

export interface FoundPage {
  id: string;
  title: string;
  url: string;
  lastUpdated: string | null;
}

/** Pages of the team's space with these words in the title or the text, the best match first. */
export async function searchPages(ctx: AppContext, text: string): Promise<FoundPage[]> {
  const team = await getTeam(ctx);
  if (!team.confluenceSpaceKey) throw badRequest('Choose a Confluence space in Settings first');
  // Only words reach the query. Quotes, wildcards, a leading dash and AND, OR and NOT in capitals
  // are syntax to Confluence.
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}._-]+/gu, ' ')
    .replace(/(^|\s)[._-]+/g, ' ')
    .trim();
  if (!words) return [];
  const results = await readConfluence(searchCql(ctx.jira, `space = "${team.confluenceSpaceKey}" AND type = page AND (title ~ "${words}*" OR text ~ "${words}")`, 20));
  return results.map((r) => {
    const url = confluencePageUrl(ctx.env.JIRA_SITE_URL, r.content?._links?.webui ?? r.url);
    return { id: r.content?.id ?? url, title: r.content?.title ?? r.title, url, lastUpdated: r.lastModified ?? null };
  });
}

export interface LinkedPage {
  title: string;
  url: string;
  space: string | null;
  lastUpdated: string | null;
  source: 'link' | 'search';
}

/** Confluence pages attached to or mentioning a ticket. */
export async function issuePages(ctx: AppContext, key: string): Promise<LinkedPage[]> {
  const issue = await getIssueByKey(ctx, key);
  const out = new Map<string, LinkedPage>();
  // The same page arrives with different URLs from a remote link and from search; key by page id when present.
  const dedupeKey = (url: string) => /\/pages\/(\d+)/.exec(url)?.[1] ?? url;
  try {
    const links = await getRemoteLinks(ctx.jira, issue.key);
    for (const link of links) {
      const isConfluence = link.application?.type?.includes('confluence') || link.object.url.includes('/wiki/');
      if (!isConfluence) continue;
      out.set(dedupeKey(link.object.url), { title: link.object.title, url: link.object.url, space: null, lastUpdated: null, source: 'link' });
    }
  } catch (error) {
    ctx.log.warn({ err: error, key: issue.key }, 'remote links unavailable');
  }
  try {
    const results = await searchCql(ctx.jira, `text ~ "${issue.key}" AND type = page`, 15);
    for (const r of results) {
      const url = confluencePageUrl(ctx.env.JIRA_SITE_URL, r.content?._links?.webui ?? r.url);
      const id = r.content?.id ?? dedupeKey(url);
      if (out.has(id)) continue;
      out.set(id, {
        title: r.content?.title ?? r.title,
        url,
        space: r.content?.space?.name ?? r.resultGlobalContainer?.title ?? null,
        lastUpdated: r.lastModified ?? null,
        source: 'search',
      });
    }
  } catch (error) {
    ctx.log.warn({ err: error, key: issue.key }, 'confluence search unavailable');
  }
  return [...out.values()];
}
