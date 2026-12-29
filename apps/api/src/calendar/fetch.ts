/**
 * Downloads a calendar from a link someone pasted. The server makes this request, so the link must
 * not be able to reach anything the person could not: HTTPS on the usual port only, and never an
 * address inside our own network, checked on the address actually connected to and on every redirect.
 */
import { lookup } from 'node:dns';
import { request } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

const MAX_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 3;

export class CalendarLinkError extends Error {
  override name = 'CalendarLinkError';
}

// Two lists: a single one also matches IPv4 addresses against the IPv6 ranges.
const internal4 = new BlockList();
const internal6 = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) internal4.addSubnet(net, bits, 'ipv4');
// Everything but global unicast, plus the ranges inside it that wrap or stand in for IPv4.
for (const [net, bits] of [['::', 3], ['4000::', 2], ['8000::', 1], ['2001::', 32], ['2001:db8::', 32], ['2002::', 16]] as const) internal6.addSubnet(net, bits, 'ipv6');

export function isInternalAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return internal4.check(address, 'ipv4');
    case 6:
      return internal6.check(address, 'ipv6');
    default:
      return true;
  }
}

/** `webcal://` is how calendar apps write an https link. */
export function calendarUrl(link: string): URL {
  let url: URL;
  try {
    url = new URL(link.trim().replace(/^webcals?:\/\//i, 'https://'));
  } catch {
    throw new CalendarLinkError('That is not a link. Paste the whole address, starting with https://');
  }
  if (url.protocol !== 'https:') throw new CalendarLinkError('The link must start with https://');
  if (url.port || url.username || url.password) throw new CalendarLinkError('The link must not contain a port or a password');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  // A name is checked again when it is looked up; an address never is.
  if ((isIP(host) && isInternalAddress(host)) || !/[.:]/.test(host)) throw new CalendarLinkError('That link points inside a private network');
  return url;
}

const publicLookup: LookupFunction = (hostname, options, done) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return done(error, '', 4);
    if (addresses.length === 0 || addresses.some((a) => isInternalAddress(a.address))) return done(new CalendarLinkError('That link points inside a private network'), '', 4);
    if (options.all) return done(null, addresses);
    done(null, addresses[0]!.address, addresses[0]!.family);
  });
};

export async function fetchCalendar(url: URL): Promise<string> {
  let at = url;
  const deadline = Date.now() + TIMEOUT_MS;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const answer = await get(at, deadline);
    if ('text' in answer) return answer.text;
    at = calendarUrl(new URL(answer.location, at).href);
  }
  throw new CalendarLinkError('The link redirects too many times');
}

function get(url: URL, deadline: number): Promise<{ text: string } | { location: string }> {
  return new Promise((resolve, reject) => {
    const signal = AbortSignal.timeout(Math.max(1, deadline - Date.now()));
    const fail = (error: Error & { code?: string }) => {
      if (error instanceof CalendarLinkError) return reject(error);
      if (signal.aborted) return reject(new CalendarLinkError('The calendar took too long to answer'));
      reject(new CalendarLinkError(error.code === 'ENOTFOUND' ? `There is no site called ${url.hostname}` : 'The calendar could not be reached'));
    };
    request(url, { lookup: publicLookup, signal, headers: { accept: 'text/calendar, */*;q=0.1', 'user-agent': 'Workberry calendar reader' } }, (response) => {
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume();
        return resolve({ location: response.headers.location });
      }
      if (status !== 200) {
        response.resume();
        const gone = status === 404 || status === 410;
        const refused = status === 401 || status === 403;
        return reject(new CalendarLinkError(gone ? 'The link no longer works. Publish the calendar again and paste the new link.' : refused ? 'The calendar refused the link. It has to work without signing in.' : `The calendar answered with an error (${status})`));
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BYTES) return response.destroy(new CalendarLinkError('The calendar is larger than 10 MB'));
        chunks.push(chunk);
      });
      response.on('end', () => resolve({ text: Buffer.concat(chunks).toString('utf8') }));
      response.on('error', fail);
    })
      .on('error', fail)
      .end();
  });
}
