/** Jira without a server: the connection in the keychain, and the shared logic working on it. */
import { createDirect, createPhoneJira, readJson, writeJson, type Direct, type JiraLogin, type PhoneChoices, type PhonePerson, type PhoneStore } from '@workberry/core/phone';
import * as SecureStore from 'expo-secure-store';

const CONNECTION = 'workberry_jira';
const CHOICES = 'choices';
const PREFIX = 'workberry_phone_';
/** Everything kept under `PREFIX`, so disconnecting leaves nothing. */
const KEPT = [CHOICES, 'attempts', 'recent', 'usual_day', 'days'];

/** Stays on this phone: not in a backup that another one could be set up from. */
const HERE: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

const store: PhoneStore = {
  get: (name) => SecureStore.getItemAsync(PREFIX + name),
  set: (name, value) => SecureStore.setItemAsync(PREFIX + name, value, HERE),
  remove: (name) => SecureStore.deleteItemAsync(PREFIX + name),
};
const keychain: PhoneStore = {
  get: (name) => SecureStore.getItemAsync(name),
  set: (name, value) => SecureStore.setItemAsync(name, value, HERE),
  remove: (name) => SecureStore.deleteItemAsync(name),
};

export interface JiraConnection extends JiraLogin, PhonePerson {}

/** What the screens work with while the phone talks to Jira itself. */
export interface PhoneSession {
  connection: JiraConnection;
  jira: ReturnType<typeof createPhoneJira>;
  /** Null until a project is chosen. */
  direct: Direct | null;
}

let current: PhoneSession | null = null;
export const phoneSession = (): PhoneSession | null => current;

function open(connection: JiraConnection, choices: PhoneChoices | null): PhoneSession {
  const jira = createPhoneJira(connection);
  const { accountId, displayName } = connection;
  current = { connection, jira, direct: choices && createDirect({ jira, store, person: { accountId, displayName }, choices }) };
  return current;
}

export async function restorePhone(): Promise<PhoneSession | null> {
  const connection = await readJson<JiraConnection>(keychain, CONNECTION);
  return connection && open(connection, await readJson<PhoneChoices>(store, CHOICES));
}

/** With the same person on the same Jira, as after a new token, everything else stays. */
export async function connectPhone(connection: JiraConnection): Promise<PhoneSession> {
  const before = await readJson<JiraConnection>(keychain, CONNECTION);
  if (before && (before.accountId !== connection.accountId || before.siteUrl !== connection.siteUrl)) await disconnectPhone();
  await writeJson(keychain, CONNECTION, connection);
  return open(connection, await readJson<PhoneChoices>(store, CHOICES));
}

export async function chooseProject(choices: PhoneChoices): Promise<PhoneSession> {
  if (!current) throw new Error('This phone is not connected to Jira');
  await writeJson(store, CHOICES, choices);
  return open(current.connection, choices);
}

export async function disconnectPhone(): Promise<void> {
  current = null;
  // The token first: if anything fails after it, the phone at least no longer opens Jira.
  await keychain.remove(CONNECTION);
  await Promise.all(KEPT.map((name) => store.remove(name)));
}
