/**
 * Creates branches on GitHub. That is all it can do: it never moves, overwrites or deletes one.
 * Errors say what to fix, and never carry the token.
 */

const API = 'https://api.github.com';
const TIMEOUT_MS = 15_000;

export class GitHubError extends Error {
  override name = 'GitHubError';
  constructor(
    message: string,
    /** What GitHub answered; 0 when it did not. */
    readonly status: number,
  ) {
    super(message);
  }
}

export interface GitHubRepo {
  /** `owner/name`. */
  repo: string;
  token: string;
  fetchImpl: typeof fetch;
}

async function call(github: GitHubRepo, method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; headers: Headers; data: { message?: string; object?: { sha?: string } } }> {
  let response: Response;
  try {
    response = await github.fetchImpl(`${API}/repos/${github.repo}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${github.token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Workberry',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new GitHubError('GitHub could not be reached', 0);
  }
  const data = (await response.json().catch(() => ({}))) as { message?: string; object?: { sha?: string } };
  return { status: response.status, headers: response.headers, data };
}

function refusal(github: GitHubRepo, answer: Awaited<ReturnType<typeof call>>): GitHubError {
  const { status, headers, data } = answer;
  const limited = headers.get('x-ratelimit-remaining') === '0' || status === 429;
  if (status === 401) return new GitHubError('GitHub did not accept the token. It may have expired', status);
  if (limited) return new GitHubError('GitHub is limiting requests for now. Try again later', status);
  if (status === 403 && headers.has('x-github-sso')) return new GitHubError('The organisation wants the GitHub token authorised for single sign-on first', status);
  if (status === 403 || status === 404) return new GitHubError(`The GitHub token may not create branches in ${github.repo}. It needs “Contents: read and write” there`, status);
  if (status >= 500) return new GitHubError('GitHub is having trouble. Try again later', status);
  return new GitHubError(`GitHub said: ${data.message ?? `HTTP ${status}`}`, status);
}

/** Creates `name` where `base` is now. A branch that already has the name is left as it is. */
export async function createBranch(github: GitHubRepo, name: string, base: string): Promise<'created' | 'exists'> {
  const from = await call(github, 'GET', `/git/ref/heads/${base}`);
  if (from.status === 404) {
    // GitHub answers 404 both for a branch that is not there and for a repo the token cannot see.
    const repo = await call(github, 'GET', '');
    if (repo.status === 200) throw new GitHubError(`There is no branch “${base}” in ${github.repo}`, 404);
    if (repo.status === 404) throw new GitHubError(`The GitHub token cannot see ${github.repo}`, 404);
    throw refusal(github, repo);
  }
  const sha = from.data.object?.sha;
  if (from.status !== 200 || !sha) throw refusal(github, from);
  const made = await call(github, 'POST', '/git/refs', { ref: `refs/heads/${name}`, sha });
  if (made.status === 201) return 'created';
  if (made.status === 422 && /already exists/i.test(made.data.message ?? '')) return 'exists';
  throw refusal(github, made);
}
