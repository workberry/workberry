/** Settings: for a phone on its own, its connection and choices; else who you are, which team, reminders, sign out. */
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, StyleSheet, Switch, Text, View } from 'react-native';
import { errorMessage, useMe, useRegisterDevice, useReminder, useSignOut, useSwitchTeam, useUpdateReminder } from '../../src/api';
import { useAuth } from '../../src/auth';
import { Button, Card, ErrorBox, LoadError, Loading, Muted, Row, Screen, Subtitle } from '../../src/components/ui';
import { API_ORIGIN } from '../../src/config';
import { askToDisconnect, DEVICE } from '../../src/device';
import type { PhoneSession } from '../../src/direct';
import { deviceName, obtainPushToken } from '../../src/push';
import { colors, fmtMinutes, space } from '../../src/theme';

const LABELS: Record<string, string> = { token: 'API token', oauth: 'Atlassian OAuth', env: 'server token', none: 'none' };

export default function Settings() {
  const { phone } = useAuth();
  return phone ? <OnItsOwn phone={phone} /> : <WithServer />;
}

function OnItsOwn({ phone: { connection, direct } }: { phone: PhoneSession }) {
  const { signOut } = useAuth();
  const choices = direct?.choices;
  return (
    <Screen>
      <Card>
        <Subtitle>{connection.displayName}</Subtitle>
        <Muted>{connection.siteUrl.replace(/^https?:\/\//, '')}</Muted>
        <Muted>{connection.email}</Muted>
      </Card>
      {choices ? (
        <Card>
          <Subtitle>{choices.projectName}</Subtitle>
          <Muted>{fmtMinutes(choices.dailyTargetMinutes)} a day · working means {choices.workStatus}</Muted>
          <Muted>Times are in {choices.timeZone.replace(/_/g, ' ')}</Muted>
          <Button kind="secondary" title="Change project or hours" onPress={() => router.push('/project')} style={{ marginTop: space.md }} />
        </Card>
      ) : null}
      <Card>
        <Subtitle>Work times</Subtitle>
        <Muted>Kept on this {DEVICE} only. Your computer does not know them.</Muted>
        <Button kind="secondary" title="Change work times" onPress={() => router.push('/work-times')} style={{ marginTop: space.md }} />
      </Card>
      <Button kind="danger" title={`Disconnect this ${DEVICE}`} onPress={() => askToDisconnect(() => void signOut().then(() => router.replace('/sign-in')))} />
    </Screen>
  );
}

function WithServer() {
  const me = useMe();
  const auth = useAuth();
  const signOut = useSignOut();
  const switchTeam = useSwitchTeam();
  const reminder = useReminder();
  const updateReminder = useUpdateReminder();
  const registerDevice = useRegisterDevice();
  const [pushMessage, setPushMessage] = useState<string | null>(null);

  const leave = () => signOut.mutate(undefined, { onSettled: () => void auth.signOut().then(() => router.replace('/sign-in')) });

  const enablePush = async () => {
    setPushMessage(null);
    const result = await obtainPushToken();
    if (!result.ok) {
      setPushMessage(result.reason);
      return;
    }
    registerDevice.mutate(
      { pushToken: result.token, platform: Platform.OS === 'ios' ? 'ios' : 'android', name: deviceName() },
      {
        onSuccess: () => {
          // Asking for reminders here means wanting them: a phone is only told while the reminder is on.
          if (reminder.data?.enabled) setPushMessage('This phone will get the daily reminder.');
          else updateReminder.mutate({ enabled: true }, { onSuccess: () => setPushMessage('The daily reminder is on, and this phone will get it.') });
        },
        onError: (error) => setPushMessage(errorMessage(error)),
      },
    );
  };

  const toggleReminder = (enabled: boolean) => {
    setPushMessage(null);
    updateReminder.mutate({ enabled });
  };
  // The switch moves at once, and back again if the change is refused.
  const reminderOn = (updateReminder.isPending ? updateReminder.variables.enabled : undefined) ?? reminder.data?.enabled ?? false;

  if (me.isPending) return <Screen scroll={false}><Loading /></Screen>;
  return (
    <Screen>
      <LoadError query={me} what="your account" />
      {me.data ? (
        <>
          <Card>
            <Subtitle>{me.data.displayName}</Subtitle>
            <Muted>
              {me.data.siteUrl.replace(/^https?:\/\//, '')} · signed in with {LABELS[me.data.connection.type] ?? me.data.connection.type}
            </Muted>
            <Muted>
              Target {Math.round((me.data.dailyTargetMinutes / 60) * 10) / 10}h a day · {me.data.timeZone}
            </Muted>
          </Card>

          <Card>
            <Subtitle>Team</Subtitle>
            <View style={{ marginTop: space.sm, gap: space.sm }}>
              {me.data.teams.map((team) => {
                const current = team.id === me.data?.teamId;
                return (
                  <Row key={team.id} style={{ justifyContent: 'space-between' }}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.team, current && { color: colors.primary }]}>{team.name}</Text>
                      <Muted>
                        {team.projectKey ?? 'no project'} · {team.role}
                      </Muted>
                    </View>
                    {current ? (
                      <Muted>current</Muted>
                    ) : (
                      <Button kind="secondary" title="Switch" onPress={() => switchTeam.mutate(team.id)} loading={switchTeam.isPending} />
                    )}
                  </Row>
                );
              })}
            </View>
            {switchTeam.error ? <ErrorBox message={errorMessage(switchTeam.error)} /> : null}
            <Button kind="ghost" title="Create or join another team" onPress={() => router.push('/welcome')} style={{ marginTop: space.sm }} />
          </Card>

          <Card>
            <Subtitle>Daily reminder</Subtitle>
            <Muted>If you are behind your target at the reminder time, Workberry nudges you here and on Slack.</Muted>
            {reminder.data ? (
              <>
                <Row style={{ justifyContent: 'space-between', marginTop: space.md }}>
                  <Text style={{ color: colors.text }}>Remind me at {reminder.data.time}</Text>
                  <Switch
                    accessibilityLabel="Daily reminder"
                    value={reminderOn}
                    onValueChange={toggleReminder}
                    trackColor={{ true: colors.primary }}
                    disabled={updateReminder.isPending}
                  />
                </Row>
                {updateReminder.error ? (
                  <View style={{ marginTop: space.sm }}>
                    <ErrorBox message={`The reminder was not changed. ${errorMessage(updateReminder.error)}`} />
                  </View>
                ) : null}
                <Button
                  kind="secondary"
                  title="Send reminders to this phone"
                  onPress={() => void enablePush()}
                  loading={registerDevice.isPending}
                  style={{ marginTop: space.md }}
                />
                {pushMessage ? <Muted style={{ marginTop: space.sm } as never}>{pushMessage}</Muted> : null}
              </>
            ) : reminder.error ? (
              <View style={{ marginTop: space.md }}>
                <LoadError query={reminder} what="the reminder" />
              </View>
            ) : (
              <Loading />
            )}
          </Card>

          <Card>
            <Muted>Server: {API_ORIGIN}</Muted>
            <Button kind="danger" title="Sign out" onPress={leave} loading={signOut.isPending} style={{ marginTop: space.md }} />
          </Card>
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  team: { fontSize: 15, fontWeight: '600', color: colors.text },
});
