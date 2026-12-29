import { describe, expect, it } from 'vitest';
import {
  checkClockConfig,
  clockEnvKeys,
  MASK,
  renderClockRequest,
  tokenFromResponse,
  type ClockFacts,
  type ClockRequest,
  type TimeClockConfig,
} from '../src/workday/timeclock';

const request: ClockRequest = {
  method: 'POST',
  url: 'https://clock.example.test/punch?day={{date}}',
  headers: [{ name: 'Content-Type', value: 'application/json' }],
  body: '{"type":"{{kind}}","at":"{{time}}","key":"{{env:CLOCK_KEY}}"}',
};

const facts = (over: Partial<ClockFacts> = {}): ClockFacts => ({
  date: '2026-12-24',
  time: '09:30',
  kind: 'in',
  env: (key) => (key === 'CLOCK_KEY' ? 's3cret' : undefined),
  ...over,
});

describe('filling a request in', () => {
  it('replaces the placeholders and adds the auth header', () => {
    const out = renderClockRequest(request, { kind: 'apiKey', header: 'X-API-KEY', envKey: 'CLOCK_KEY' }, facts());
    expect(out.url).toBe('https://clock.example.test/punch?day=2026-12-24');
    expect(out.body).toBe('{"type":"in","at":"09:30","key":"s3cret"}');
    expect(out.headers).toEqual([
      { name: 'Content-Type', value: 'application/json' },
      { name: 'X-API-KEY', value: 's3cret' },
    ]);
    expect(out.missing).toEqual([]);
  });

  it('masks every secret, and only the secrets', () => {
    const out = renderClockRequest(request, { kind: 'token', request, tokenPath: '', lifetimeMinutes: 5 }, facts({ token: 'jwt-abc' }), true);
    expect(out.url).toBe('https://clock.example.test/punch?day=2026-12-24');
    expect(out.body).toContain(`"key":"${MASK}"`);
    expect(out.body).toContain('"type":"in"');
    expect(out.headers.at(-1)).toEqual({ name: 'Authorization', value: `Bearer ${MASK}` });
    expect(JSON.stringify(out)).not.toContain('s3cret');
    expect(JSON.stringify(out)).not.toContain('jwt-abc');
  });

  it('says which env names are not set', () => {
    const out = renderClockRequest(request, { kind: 'bearer', envKey: 'CLOCK_TOKEN' }, facts({ env: () => undefined }));
    expect(out.missing).toEqual(['CLOCK_KEY', 'CLOCK_TOKEN']);
  });

  it('keeps a header the request sets itself over the auth one', () => {
    const own: ClockRequest = { ...request, headers: [{ name: 'authorization', value: 'Basic abc' }] };
    const out = renderClockRequest(own, { kind: 'bearer', envKey: 'CLOCK_KEY' }, facts());
    expect(out.headers).toEqual([{ name: 'authorization', value: 'Basic abc' }]);
  });
});

describe('picking the token out of the answer', () => {
  it('walks a dot path, takes the whole body when empty, and gives null otherwise', () => {
    expect(tokenFromResponse('{"access_token":"abc"}', 'access_token')).toBe('abc');
    expect(tokenFromResponse('{"data":{"jwt":"xyz"}}', 'data.jwt')).toBe('xyz');
    expect(tokenFromResponse('{"expires":3600}', 'expires')).toBe('3600');
    expect(tokenFromResponse('  raw-token \n', '')).toBe('raw-token');
    expect(tokenFromResponse('{"a":1}', 'b')).toBeNull();
    expect(tokenFromResponse('not json', 'a')).toBeNull();
    expect(tokenFromResponse('', '')).toBeNull();
  });
});

describe('what a config mentions and whether it can be saved', () => {
  const config: TimeClockConfig = {
    mode: 'direct',
    auth: { kind: 'token', request: { ...request, url: 'https://auth.example.test/login?k={{env:LOGIN_KEY}}' }, tokenPath: 'jwt', lifetimeMinutes: 30 },
    checkIn: request,
    checkOut: { ...request, url: 'https://clock.example.test/out/{{env:SITE_ID}}' },
  };

  it('lists every env name once, sorted', () => {
    expect(clockEnvKeys(config)).toEqual(['CLOCK_KEY', 'LOGIN_KEY', 'SITE_ID']);
    expect(clockEnvKeys({ mode: 'open', auth: { kind: 'apiKey', header: 'X', envKey: 'MY_KEY' }, checkIn: null, checkOut: null })).toEqual(['MY_KEY']);
  });

  it('takes a good config and refuses a broken one, saying why', () => {
    expect(checkClockConfig(config)).toBeNull();
    expect(checkClockConfig({ ...config, checkIn: null, checkOut: null })).toMatch(/needs a check-in or a check-out/);
    expect(checkClockConfig({ ...config, checkIn: { ...request, url: 'punch' } })).toMatch(/full web address/);
    expect(checkClockConfig({ ...config, checkIn: { ...request, url: 'ftp://x.test/a' } })).toMatch(/https/);
    expect(checkClockConfig({ ...config, checkIn: { ...request, headers: [{ name: 'bad header', value: 'x' }] } })).toMatch(/not a header name/);
    expect(checkClockConfig({ ...config, auth: { kind: 'bearer', envKey: 'lower' } })).toMatch(/CAPITALS/);
    expect(checkClockConfig({ ...config, auth: { kind: 'token', request: { ...request, url: 'nope' }, tokenPath: '', lifetimeMinutes: 1 } })).toMatch(/token address/);
  });
});
