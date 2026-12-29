/**
 * Confluence Cloud, same credential as Jira. v2 for spaces and pages; v1 only for CQL search,
 * which v2 does not offer.
 */
import { AtlassianHttpError, type AtlassianHttp } from './http';

export interface ConfluenceSpace {
  id: string;
  key: string;
  name: string;
  type?: string;
  status?: string;
  homepageId?: string;
  _links?: { webui?: string };
}

export type ConfluenceParentType = 'page' | 'whiteboard' | 'database' | 'embed' | 'folder';

export interface ConfluencePage {
  id: string;
  title: string;
  status?: string;
  spaceId?: string;
  parentId?: string | null;
  parentType?: ConfluenceParentType | null;
  /** Order among the pages with the same parent. */
  position?: number | null;
  version?: { number: number; message?: string; createdAt?: string; authorId?: string };
  body?: { storage?: { representation: 'storage'; value: string } };
  _links?: { webui?: string; base?: string; tinyui?: string };
}

export interface ConfluenceFolder {
  id: string;
  title: string;
  parentId?: string | null;
  parentType?: ConfluenceParentType | null;
  position?: number | null;
  _links?: { webui?: string };
}

interface V2Page<T> {
  results: T[];
  _links?: { next?: string; base?: string };
}

async function v2All<T>(http: AtlassianHttp, path: string, query: Record<string, string | number>, maxRequests = 50): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | undefined;
  for (let guard = 0; guard < maxRequests; guard++) {
    const page = await http.request<V2Page<T>>('GET', path, { query: { ...query, ...(cursor ? { cursor } : {}) } });
    out.push(...page.results);
    const next = page._links?.next;
    if (!next) return out;
    const parsed = new URL(next, 'https://x.invalid');
    const nextCursor = parsed.searchParams.get('cursor');
    if (!nextCursor || nextCursor === cursor) return out;
    cursor = nextCursor;
  }
  return out;
}

/** Every kind of space a team shares; newer ones are `collaboration` or `knowledge_base`, not `global`. */
const TEAM_SPACE_TYPES = ['global', 'collaboration', 'knowledge_base'] as const;

/**
 * Current team spaces the credential can see, by name. Personal spaces are left out: a large site
 * has thousands of them, and they are not where a team report belongs. The API takes one type per
 * request, and a site that does not know a newer type answers 400.
 */
export async function getTeamSpaces(http: AtlassianHttp): Promise<ConfluenceSpace[]> {
  const lists = await Promise.all(
    TEAM_SPACE_TYPES.map((type) =>
      v2All<ConfluenceSpace>(http, '/wiki/api/v2/spaces', { limit: 250, status: 'current', sort: 'name', type }).catch((error: unknown) => {
        if (type !== 'global' && error instanceof AtlassianHttpError && error.status === 400) return [];
        throw error;
      }),
    ),
  );
  const byId = new Map(lists.flat().map((space) => [space.id, space]));
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function getSpace(http: AtlassianHttp, spaceId: string): Promise<ConfluenceSpace> {
  return http.request<ConfluenceSpace>('GET', `/wiki/api/v2/spaces/${encodeURIComponent(spaceId)}`);
}

/** The space's current pages, without their text; the first 1000 of a larger space. */
export async function getSpacePages(http: AtlassianHttp, spaceId: string): Promise<{ pages: ConfluencePage[]; truncated: boolean }> {
  const limit = 250;
  const requests = 4;
  const pages = await v2All<ConfluencePage>(http, `/wiki/api/v2/spaces/${encodeURIComponent(spaceId)}/pages`, { limit, status: 'current' }, requests);
  return { pages, truncated: pages.length >= limit * requests };
}

export function getFolder(http: AtlassianHttp, folderId: string): Promise<ConfluenceFolder> {
  return http.request<ConfluenceFolder>('GET', `/wiki/api/v2/folders/${encodeURIComponent(folderId)}`);
}

/** Titles are unique per space, so this finds at most one current page. */
export async function findPageByTitle(http: AtlassianHttp, spaceId: string, title: string): Promise<ConfluencePage | undefined> {
  const page = await http.request<V2Page<ConfluencePage>>('GET', '/wiki/api/v2/pages', {
    query: { 'space-id': spaceId, title, status: 'current', limit: 1 },
  });
  return page.results[0];
}

export function getPage(http: AtlassianHttp, pageId: string): Promise<ConfluencePage> {
  return http.request<ConfluencePage>('GET', `/wiki/api/v2/pages/${encodeURIComponent(pageId)}`, {
    query: { 'body-format': 'storage' },
  });
}

export interface CreatePageInput {
  spaceId: string;
  title: string;
  parentId?: string;
  /** XHTML storage body. */
  storage: string;
}

export function createPage(http: AtlassianHttp, input: CreatePageInput): Promise<ConfluencePage> {
  return http.request<ConfluencePage>('POST', '/wiki/api/v2/pages', {
    body: {
      spaceId: input.spaceId,
      status: 'current',
      title: input.title,
      ...(input.parentId ? { parentId: input.parentId } : {}),
      body: { representation: 'storage', value: input.storage },
    },
  });
}

export function updatePage(
  http: AtlassianHttp,
  pageId: string,
  input: { title: string; storage: string; version: number; message?: string },
): Promise<ConfluencePage> {
  return http.request<ConfluencePage>('PUT', `/wiki/api/v2/pages/${encodeURIComponent(pageId)}`, {
    body: {
      id: pageId,
      status: 'current',
      title: input.title,
      body: { representation: 'storage', value: input.storage },
      version: { number: input.version, message: input.message ?? 'Updated by Workberry' },
    },
  });
}

export interface ConfluenceSearchResult {
  content?: {
    id: string;
    type: string;
    title: string;
    space?: { key: string; name: string };
    _links?: { webui?: string };
  };
  title: string;
  /** Relative to `/wiki`. */
  url: string;
  lastModified?: string;
  excerpt?: string;
  resultGlobalContainer?: { title?: string; displayUrl?: string };
}

/** v1 CQL search, the only search Confluence Cloud still offers. */
export async function searchCql(http: AtlassianHttp, cql: string, limit = 25): Promise<ConfluenceSearchResult[]> {
  const page = await http.request<{ results: ConfluenceSearchResult[] }>('GET', '/wiki/rest/api/search', {
    query: { cql, limit, expand: 'content.space' },
  });
  return page.results ?? [];
}

/** Absolute URL of a page from its `_links.webui`. */
export function confluencePageUrl(siteUrl: string, webui: string | undefined, pageId?: string): string {
  const base = `${siteUrl.replace(/\/+$/, '')}/wiki`;
  if (webui) return webui.startsWith('http') ? webui : `${base}${webui.startsWith('/') ? '' : '/'}${webui}`;
  return pageId ? `${base}/pages/${pageId}` : base;
}

/** Escapes text for an XHTML storage body. */
export function xhtml(text: string | number | null | undefined): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
