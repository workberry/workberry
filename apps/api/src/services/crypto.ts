/**
 * AES-256-GCM for credentials at rest: tokens are encrypted, never logged and never returned.
 * The key is derived from `APP_SECRET` with scrypt; rotating the secret means re-encrypting rows,
 * which `reencrypt` supports by taking the old encryptor.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const VERSION = 'v1';
/** Has the app's first name in it. Never change it: everything saved encrypted would become unreadable. */
const KEY_SALT = 'worklog-credentials';

export interface Encryptor {
  encrypt(plain: string): string;
  decrypt(cipher: string): string;
}

export function createEncryptor(secret: string): Encryptor {
  if (secret.length < 16) throw new Error('APP_SECRET must be at least 16 characters');
  const key = scryptSync(secret, KEY_SALT, 32);
  return {
    encrypt(plain) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();
      return [VERSION, iv.toString('base64url'), tag.toString('base64url'), body.toString('base64url')].join('.');
    },
    decrypt(value) {
      const [version, ivText, tagText, bodyText] = value.split('.');
      if (version !== VERSION || !ivText || !tagText || !bodyText) throw new Error('Unrecognised ciphertext');
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivText, 'base64url'));
      decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
      return Buffer.concat([decipher.update(Buffer.from(bodyText, 'base64url')), decipher.final()]).toString('utf8');
    },
  };
}

export function reencrypt(from: Encryptor, to: Encryptor, value: string): string {
  return to.encrypt(from.decrypt(value));
}

/** URL-safe random token for sessions and OAuth state. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** Sessions store only this; a database leak does not yield usable tokens. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('base64url');
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
