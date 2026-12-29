/** Sign in to a Workberry server, for teams that run one: with an Atlassian API token, or through the browser with Atlassian OAuth. */
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { errorMessage, useAuthConfig, useEnvSignIn, useSignIn } from '../src/api';
import { useAuth } from '../src/auth';
import { Button, Card, ErrorBox, Field, Muted, Screen, Title } from '../src/components/ui';
import { API_BASE_URL, API_ORIGIN, APP_SCHEME } from '../src/config';
import { space } from '../src/theme';

WebBrowser.maybeCompleteAuthSession();

export default function Server() {
  const auth = useAuth();
  const config = useAuthConfig();
  const signIn = useSignIn();
  const envSignIn = useEnvSignIn();
  const [email, setEmail] = useState('');
  const [apiToken, setApiToken] = useState('');
  const [oauthError, setOauthError] = useState<string | null>(null);
  const [oauthBusy, setOauthBusy] = useState(false);

  const finish = async (token: string, hasTeam: boolean) => {
    await auth.signIn(token);
    router.replace(hasTeam ? '/(tabs)' : '/welcome');
  };

  const submit = () => {
    signIn.mutate(
      { email: email.trim(), apiToken: apiToken.trim() },
      {
        onSuccess: (result) => {
          setApiToken('');
          if (result.token) void finish(result.token, result.teamId !== null);
        },
      },
    );
  };

  const oauth = async () => {
    setOauthError(null);
    setOauthBusy(true);
    try {
      const redirect = Linking.createURL('auth', { scheme: APP_SCHEME });
      const result = await WebBrowser.openAuthSessionAsync(`${API_BASE_URL}/auth/atlassian/start?client=mobile`, redirect);
      if (result.type === 'success') {
        const token = Linking.parse(result.url).queryParams?.token;
        if (typeof token === 'string' && token) {
          await finish(token, true);
          return;
        }
        setOauthError('Atlassian did not return a session');
      } else if (result.type !== 'cancel' && result.type !== 'dismiss') {
        setOauthError('The browser sign-in did not complete');
      }
    } catch (error) {
      setOauthError(errorMessage(error));
    } finally {
      setOauthBusy(false);
    }
  };

  const site = config.data?.siteUrl.replace(/^https?:\/\//, '');
  const error = signIn.error
    ? errorMessage(signIn.error)
    : envSignIn.error
      ? errorMessage(envSignIn.error)
      : oauthError ?? (config.error ? `${errorMessage(config.error)} (${API_ORIGIN})` : null);

  return (
    <Screen style={{ justifyContent: 'center', flexGrow: 1 }}>
      <View style={{ marginBottom: space.lg }}>
        <Title>Your Workberry server</Title>
        <Muted>{site ? `Sign in with your Atlassian account on ${site}.` : 'Connecting to the server…'}</Muted>
      </View>
      {error ? <ErrorBox message={error} /> : null}
      {config.error ? <Button kind="secondary" title="Retry" onPress={() => void config.refetch()} loading={config.isFetching} /> : null}
      {config.data?.oauth ? <Button title="Sign in with Atlassian" onPress={() => void oauth()} loading={oauthBusy} /> : null}
      {config.data?.tokenSignIn ? (
        <Card>
          {config.data.oauth ? <Muted style={{ textAlign: 'center', marginBottom: space.md } as never}>or use an API token</Muted> : null}
          <Field
            label="Atlassian email"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            textContentType="username"
            autoComplete="email"
          />
          <Field
            label="API token"
            value={apiToken}
            onChangeText={setApiToken}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="password"
            hint="Create one at id.atlassian.com → Security → API tokens. It is stored encrypted on the server."
          />
          <Button title="Sign in" onPress={submit} loading={signIn.isPending} disabled={!email.trim() || apiToken.trim().length < 10} />
        </Card>
      ) : config.data && !config.data.oauth ? (
        <Card>
          <Text>Sign-in is not enabled on this server: it needs APP_SECRET in the API environment.</Text>
        </Card>
      ) : null}
      {config.data?.envUser ? (
        <Button
          kind="secondary"
          title="Continue as the server's user"
          onPress={() => envSignIn.mutate(undefined, { onSuccess: (result) => result.token && void finish(result.token, result.teamId !== null) })}
          loading={envSignIn.isPending}
        />
      ) : null}
      {config.data?.envUser ? <Muted>This server runs in single-user mode: its configured Atlassian token owner.</Muted> : null}
    </Screen>
  );
}
