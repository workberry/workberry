import { Alert, Platform } from 'react-native';

/** What to call the thing in the person's hand. */
export const DEVICE = Platform.OS === 'ios' ? (Platform.isPad ? 'iPad' : 'iPhone') : 'phone';
/** Where it keeps secrets. */
export const KEYCHAIN = Platform.OS === 'ios' ? 'keychain' : 'secure storage';

export function askToDisconnect(disconnect: () => void): void {
  Alert.alert(`Disconnect this ${DEVICE}?`, 'It forgets the token, your project and your work times. Nothing changes in Jira. Cancel the token on Atlassian’s site too if you no longer need it.', [
    { text: 'Stay connected', style: 'cancel' },
    { text: 'Disconnect', style: 'destructive', onPress: disconnect },
  ]);
}
