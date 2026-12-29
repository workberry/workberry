/**
 * The pretend Jira on its own, for trying the phone app without an account: `pnpm --filter @workberry/api demo:jira`,
 * then connect the app in the simulator to http://localhost:4010. It answers this computer only, forgets
 * everything when it stops, and takes any token for the email it prints.
 */
import { AtlassianHttpError, type HttpMethod } from '@workberry/core';
import { createServer } from 'node:http';
import { clientForCredential } from '../test/helpers';
import { DEMO_EMAIL, demoSite } from './site';

const port = Number(process.env.PORT ?? 4010);
const siteUrl = `http://localhost:${port}`;
const site = demoSite();

createServer((request, response) => {
  void (async () => {
    const url = new URL(request.url ?? '/', siteUrl);
    const [email = '', apiToken = ''] = Buffer.from(request.headers.authorization?.replace(/^Basic /, '') ?? '', 'base64').toString('utf8').split(/:(.*)/s);
    let text = '';
    for await (const part of request) text += String(part);
    const answer = (status: number, body?: string) => response.writeHead(status, { 'content-type': 'application/json' }).end(body);
    try {
      const jira = clientForCredential(site, { siteUrl, auth: { kind: 'basic', email, apiToken } });
      const result = await jira.request<unknown>(request.method as HttpMethod, url.pathname, { query: Object.fromEntries(url.searchParams), ...(text ? { body: JSON.parse(text) as unknown } : {}) });
      if (result === undefined) answer(204);
      else answer(request.method === 'POST' && url.pathname.endsWith('/worklog') ? 201 : 200, JSON.stringify(result));
    } catch (error) {
      if (error instanceof AtlassianHttpError) answer(error.status, error.responseBody);
      else answer(500, JSON.stringify({ errorMessages: [String(error)] }));
    }
  })();
}).listen(port, '127.0.0.1', () => console.log(`\nThe pretend Jira is ready: ${siteUrl}\nEmail ${DEMO_EMAIL}, and any token (one that starts with bad-token is refused). Ctrl+C stops it.\n`));
