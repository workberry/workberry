/**
 * Workberry as a program with a window of its own. The server then hands out the web app as well, and
 * answers nobody but that window: it acts as the owner of the Jira token, so any website or program
 * on this computer that found the port could otherwise read and log work. The window proves itself
 * with a key that is made anew at every start.
 */
import fastifyStatic from '@fastify/static';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHash, timingSafeEqual } from 'node:crypto';
import { HttpError } from './services/errors';

export interface OwnWindow {
  /** The built web app. */
  webDir: string;
  key: string;
  port: number;
}

export const KEY_HEADER = 'x-workberry-key';

/** Only this machine, by number: what `localhost` means can be changed. */
export const OWN_HOST = '127.0.0.1';

/** The page can reach into the computer through the app around it, so it runs nothing from elsewhere. */
const PAGE_POLICY = [
  "default-src 'self'",
  "img-src 'self' https: data:",
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const digest = (text: string) => createHash('sha256').update(text).digest();

type NotFound = (request: FastifyRequest, reply: FastifyReply) => unknown;

/** `notFound` answers what is neither a file nor a page. */
export async function serveOwnWindow(app: FastifyInstance, own: OwnWindow, notFound: NotFound): Promise<void> {
  const expected = digest(own.key);
  app.addHook('onRequest', async (request) => {
    const given = request.headers[KEY_HEADER];
    if (typeof given !== 'string' || !timingSafeEqual(digest(given), expected)) throw new HttpError(403, 'Workberry only answers its own window');
  });
  await app.register(fastifyStatic, {
    root: own.webDir,
    setHeaders: (reply, path) => {
      if (path.endsWith('.html')) reply.header('content-security-policy', PAGE_POLICY);
    },
  });
  app.setNotFoundHandler((request, reply) => {
    // The web app has addresses of its own, like /plan: they all start from the same file.
    const page = request.method === 'GET' && !request.url.startsWith('/api/') && request.headers.accept?.includes('text/html');
    return page ? reply.sendFile('index.html') : notFound(request, reply);
  });
}
