/** Entry: wait for the keychain, then go to the first step that is missing, or the app. */
import { Redirect } from 'expo-router';
import { isUnauthenticated, useMe } from '../src/api';
import { useAuth } from '../src/auth';
import { Loading, Screen } from '../src/components/ui';

export default function Index() {
  const auth = useAuth();
  const me = useMe(auth.ready && auth.signedIn);
  if (!auth.ready) return <Screen scroll={false}><Loading /></Screen>;
  if (!auth.signedIn) return <Redirect href="/sign-in" />;
  if (auth.phone) return <Redirect href={auth.phone.direct ? '/(tabs)' : '/project'} />;
  if (me.error && isUnauthenticated(me.error)) return <Redirect href="/sign-in" />;
  if (me.data) return <Redirect href={me.data.teamId ? '/(tabs)' : '/welcome'} />;
  if (me.error) return <Redirect href="/(tabs)" />; // let the tab show the error with a retry
  return <Screen scroll={false}><Loading label="Signing you in…" /></Screen>;
}
