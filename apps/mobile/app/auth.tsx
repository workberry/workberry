/** Deep-link target for the OAuth callback (`workberry://auth?token=…`) when it opens the app directly. */
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { useAuth } from '../src/auth';
import { Loading, Screen } from '../src/components/ui';

export default function AuthCallback() {
  const { token } = useLocalSearchParams<{ token?: string }>();
  const auth = useAuth();
  const [done, setDone] = useState(false);

  // Any page can open such a link; it must not replace a connection made on this phone.
  const taken = auth.phone !== null;

  useEffect(() => {
    if (!token || !auth.ready || taken) return;
    void auth.signIn(token).then(() => setDone(true));
  }, [token, auth, taken]);

  if (!token) return <Redirect href="/sign-in" />;
  if (done || taken) return <Redirect href="/" />;
  return (
    <Screen scroll={false}>
      <Loading label="Finishing sign-in…" />
    </Screen>
  );
}
