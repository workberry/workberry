/**
 * Who this phone works as: it either talks to Jira itself, with a token of its own, or has a session
 * on a Workberry server. Both are kept in the device keychain.
 */
import { useQueryClient } from '@tanstack/react-query';
import type { PhoneChoices } from '@workberry/core/phone';
import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { setBearerToken, startOver } from './api';
import { chooseProject, connectPhone, disconnectPhone, restorePhone, type JiraConnection, type PhoneSession } from './direct';

const KEY = 'workberry_session_token';

interface AuthState {
  /** False until the keychain has been read. */
  ready: boolean;
  signedIn: boolean;
  /** Set while this phone talks to Jira itself. */
  phone: PhoneSession | null;
  /** Takes the session of a Workberry server. */
  signIn: (token: string) => Promise<void>;
  /** Answers whether a project was chosen before. */
  connect: (connection: JiraConnection) => Promise<boolean>;
  choose: (choices: PhoneChoices) => Promise<void>;
  /** Forgets the session or the connection, and what was kept with it. */
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [phone, setPhone] = useState<PhoneSession | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([restorePhone().catch(() => null), SecureStore.getItemAsync(KEY).catch(() => null)]).then(([restored, stored]) => {
      if (cancelled) return;
      setBearerToken(stored);
      setToken(stored);
      setPhone(restored);
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const signIn = useCallback(async (next: string) => {
    await disconnectPhone();
    await SecureStore.setItemAsync(KEY, next);
    setBearerToken(next);
    qc.clear(); // whoever was signed in before may have been someone else
    setPhone(null);
    setToken(next);
  }, [qc]);

  const forgetServer = useCallback(async () => {
    await SecureStore.deleteItemAsync(KEY).catch(() => undefined);
    setBearerToken(null);
    setToken(null);
  }, []);

  const connect = useCallback(async (connection: JiraConnection) => {
    const session = await connectPhone(connection);
    await forgetServer();
    qc.clear();
    setPhone(session);
    return session.direct !== null;
  }, [qc, forgetServer]);

  const choose = useCallback(async (choices: PhoneChoices) => {
    setPhone(await chooseProject(choices));
    await startOver(qc);
  }, [qc]);

  const signOut = useCallback(async () => {
    await disconnectPhone();
    await forgetServer();
    setPhone(null);
    qc.clear();
  }, [qc, forgetServer]);

  const value = useMemo(() => ({ ready, signedIn: phone !== null || token !== null, phone, signIn, connect, choose, signOut }), [ready, token, phone, signIn, connect, choose, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth needs an AuthProvider');
  return value;
}
