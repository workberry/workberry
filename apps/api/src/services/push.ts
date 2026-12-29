/**
 * Push reminders for the mobile app through Expo's push service, which fronts
 * APNs and FCM. Devices register their Expo push token; the reminder tick sends to every active
 * device of a person who is due, and a `DeviceNotRegistered` receipt disables that token.
 */
import { devices } from '@workberry/db';
import { and, eq, isNull } from 'drizzle-orm';
import type { AppCore } from '../context';
import { badRequest } from './errors';

export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const TOKEN_RE = /^Expo(nent)?PushToken\[[^\]]+\]$/;

export type PushFetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export interface PushMessage {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

export async function registerDevice(core: AppCore, userId: string, input: { pushToken: string; platform?: string | undefined; name?: string | undefined }): Promise<void> {
  const pushToken = input.pushToken.trim();
  if (!TOKEN_RE.test(pushToken)) throw badRequest('That is not an Expo push token');
  await core.db
    .insert(devices)
    .values({ pushToken, userId, platform: input.platform ?? null, name: input.name?.slice(0, 80) ?? null, createdAt: core.now(), lastSeenAt: core.now() })
    .onConflictDoUpdate({
      target: devices.pushToken,
      set: { userId, platform: input.platform ?? null, name: input.name?.slice(0, 80) ?? null, lastSeenAt: core.now(), disabledAt: null },
    });
}

export async function removeDevice(core: AppCore, userId: string, pushToken: string): Promise<boolean> {
  const gone = await core.db
    .delete(devices)
    .where(and(eq(devices.pushToken, pushToken), eq(devices.userId, userId)))
    .returning({ t: devices.pushToken });
  return gone.length > 0;
}

export async function devicesOf(core: AppCore, userId: string): Promise<string[]> {
  const rows = await core.db
    .select({ pushToken: devices.pushToken })
    .from(devices)
    .where(and(eq(devices.userId, userId), isNull(devices.disabledAt)));
  return rows.map((r) => r.pushToken);
}

interface ExpoTicket {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: { error?: string };
}

/** Sends in chunks of 100 (Expo's limit). Returns how many messages Expo accepted. */
export async function sendPush(core: AppCore, messages: readonly PushMessage[], fetchImpl: PushFetch = fetch as unknown as PushFetch): Promise<number> {
  let accepted = 0;
  const dead: string[] = [];
  for (let i = 0; i < messages.length; i += 100) {
    const chunk = messages.slice(i, i + 100);
    const response = await fetchImpl(EXPO_PUSH_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(chunk.map((m) => ({ ...m, sound: 'default', priority: 'high' }))),
    });
    if (!response.ok) throw new Error(`Expo push answered HTTP ${response.status}`);
    const { data } = (await response.json()) as { data?: ExpoTicket[] };
    (data ?? []).forEach((ticket, index) => {
      if (ticket.status === 'ok') {
        accepted += 1;
        return;
      }
      const token = chunk[index]?.to;
      core.log.warn({ token, error: ticket.details?.error, message: ticket.message }, 'push rejected');
      if (token && ticket.details?.error === 'DeviceNotRegistered') dead.push(token);
    });
  }
  for (const token of dead) {
    await core.db.update(devices).set({ disabledAt: core.now() }).where(eq(devices.pushToken, token));
  }
  return accepted;
}
