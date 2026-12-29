/** No team yet: switch to one you belong to, or set one up on the web. */
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Text, View } from 'react-native';
import { errorMessage, useMe, useSignOut, useSwitchTeam } from '../src/api';
import { useAuth } from '../src/auth';
import { Button, Card, ErrorBox, Loading, Muted, Row, Screen, Subtitle } from '../src/components/ui';
import { WEB_URL } from '../src/config';
import { colors, space } from '../src/theme';

export default function Welcome() {
  const me = useMe();
  const auth = useAuth();
  const switchTeam = useSwitchTeam();
  const signOut = useSignOut();

  const leave = () => signOut.mutate(undefined, { onSettled: () => void auth.signOut().then(() => router.replace('/sign-in')) });

  if (me.isPending) return <Screen scroll={false}><Loading /></Screen>;
  return (
    <Screen>
      {me.error ? <ErrorBox message={errorMessage(me.error)} /> : null}
      {me.data ? (
        <Card>
          <Subtitle>Hi {me.data.displayName}</Subtitle>
          <Muted>
            {me.data.teams.length
              ? 'Pick the team to work in.'
              : 'Your account is not in a Workberry team yet. If a teammate already set one up, you join automatically once one of its tickets is assigned to you; otherwise create the team on the web.'}
          </Muted>
          <View style={{ marginTop: space.md, gap: space.sm }}>
            {me.data.teams.map((team) => (
              <Row key={team.id} style={{ justifyContent: 'space-between' }}>
                <View>
                  <Text style={{ fontSize: 15, fontWeight: '600', color: colors.text }}>{team.name}</Text>
                  <Muted>
                    {team.projectKey ?? 'no project'} · {team.role}
                  </Muted>
                </View>
                <Button
                  kind="secondary"
                  title="Use"
                  onPress={() => switchTeam.mutate(team.id, { onSuccess: () => router.replace('/(tabs)'), onError: () => undefined })}
                  loading={switchTeam.isPending}
                />
              </Row>
            ))}
            {switchTeam.error ? <ErrorBox message={errorMessage(switchTeam.error)} /> : null}
          </View>
        </Card>
      ) : null}
      <Button title="Create a team on the web" kind="secondary" onPress={() => void WebBrowser.openBrowserAsync(`${WEB_URL}/welcome`)} />
      <Button title="Check again" kind="ghost" onPress={() => void me.refetch().then((r) => r.data?.teamId && router.replace('/(tabs)'))} />
      <Button title="Sign out" kind="ghost" onPress={leave} />
    </Screen>
  );
}
