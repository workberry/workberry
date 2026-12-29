/** What the phone keeps for itself: small JSON values under a name. */
export interface PhoneStore {
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  remove(name: string): Promise<void>;
}

export async function readJson<T>(store: PhoneStore, name: string): Promise<T | null> {
  const text = await store.get(name);
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export const writeJson = (store: PhoneStore, name: string, value: unknown): Promise<void> => store.set(name, JSON.stringify(value));
