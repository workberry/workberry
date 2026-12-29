/** The first screen: this phone's own connection to Jira. Also where a refused token is replaced. */
import Ionicons from '@expo/vector-icons/Ionicons';
import { useMutation } from '@tanstack/react-query';
import { createPhoneJira, jiraSite, PhoneError, phoneErrorMessage, whoAmI } from '@workberry/core/phone';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View, type TextInputInstance } from 'react-native';
import { useAuth } from '../src/auth';
import { ALL_EDGES, Button, Card, ErrorBox, Field, Link, Loading, Muted, Screen, Title } from '../src/components/ui';
import { askToDisconnect, DEVICE, KEYCHAIN } from '../src/device';
import { colors, space } from '../src/theme';

const TOKEN_PAGE = 'https://id.atlassian.com/manage-profile/security/api-tokens';

export default function SignIn() {
  const auth = useAuth();
  // Until the keychain is read, it is not known whether there is a connection to repair.
  if (!auth.ready) return <Screen scroll={false}><Loading /></Screen>;
  return <Connect />;
}

function Connect() {
  const { phone, connect, signOut } = useAuth();
  const [site, setSite] = useState(phone?.connection.siteUrl.replace(/^https:\/\//, '') ?? '');
  const [email, setEmail] = useState(phone?.connection.email ?? '');
  const [token, setToken] = useState('');
  const emailField = useRef<TextInputInstance>(null);
  const tokenField = useRef<TextInputInstance>(null);

  const go = useMutation({
    mutationFn: async () => {
      const siteUrl = jiraSite(site, __DEV__);
      if (!siteUrl) throw new PhoneError('Workberry works with Jira Cloud. Its address looks like your-company.atlassian.net.');
      const login = { siteUrl, email: email.trim(), apiToken: token.replace(/\s+/g, '') };
      return connect({ ...login, ...(await whoAmI(createPhoneJira(login))) });
    },
    onSuccess: (hasProject) => router.replace(hasProject ? '/(tabs)' : '/project'),
  });
  const ready = site.trim() !== '' && email.trim() !== '' && token.trim() !== '';
  const submit = () => ready && !go.isPending && go.mutate();

  return (
    <Screen edges={ALL_EDGES} style={styles.page}>
      <View style={{ gap: space.xs, marginBottom: space.sm }}>
        <Title>{phone ? 'Connect again' : 'Connect to your Jira'}</Title>
        <Muted>{phone ? 'Your project and work times are still here.' : `This ${DEVICE} talks to Jira itself. Your computer does not have to be on.`}</Muted>
      </View>
      {phone && !go.error ? <ErrorBox message={`Jira no longer accepts the token on this ${DEVICE}. It may have expired or been cancelled. Create a new one and paste it here.`} /> : null}
      <View>
        <Field label="Jira address" value={site} onChangeText={setSite} placeholder="your-company.atlassian.net" autoCapitalize="none" autoCorrect={false} keyboardType="url" returnKeyType="next" onSubmitEditing={() => emailField.current?.focus()} />
        <Field label="Atlassian email" ref={emailField} value={email} onChangeText={setEmail} placeholder="you@your-company.com" autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" returnKeyType="next" onSubmitEditing={() => tokenField.current?.focus()} />
        {/* Named a one-time code so iOS does not offer to copy the token to Passwords, which syncs to other devices. */}
        <Field label="API token" ref={tokenField} value={token} onChangeText={setToken} secureTextEntry autoCapitalize="none" autoCorrect={false} autoComplete="off" textContentType="oneTimeCode" returnKeyType="go" onSubmitEditing={submit} />
        <Link text="Create a token on Atlassian’s site" onPress={() => void WebBrowser.openBrowserAsync(TOKEN_PAGE)} />
      </View>
      {go.error ? <ErrorBox message={phoneErrorMessage(go.error)} /> : null}
      <Card style={styles.promise}>
        <Ionicons name="lock-closed-outline" size={22} color={colors.primary} />
        <Text style={styles.promiseText}>
          The token is kept in this {DEVICE}’s {KEYCHAIN} and sent only to your Jira. Make one just for this phone, so you can cancel it if the phone is lost.
        </Text>
      </Card>
      <Muted>For a work Jira, check first that your company allows this on a personal phone.</Muted>
      <View style={{ flex: 1 }} />
      <Button title="Connect" onPress={submit} loading={go.isPending} disabled={!ready} />
      {phone ? <Button kind="ghost" title={`Disconnect this ${DEVICE}`} onPress={() => askToDisconnect(() => void signOut())} disabled={go.isPending} /> : <Button kind="ghost" title="Use a Workberry server instead" onPress={() => router.push('/server')} disabled={go.isPending} />}
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, padding: 20 },
  promise: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
  promiseText: { flex: 1, fontSize: 14, lineHeight: 20, color: colors.text },
});
