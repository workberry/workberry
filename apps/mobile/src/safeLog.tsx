/**
 * Logging time without ever logging it twice. When Jira's answer is lost, the only way on is to look
 * in Jira first; the shared logic refuses the same ticket and day until then.
 */
import { Unconfirmed, type Attempt, type PhoneLog } from '@workberry/core/phone';
import { formatDateLabel, formatDuration } from '@workberry/core/time';
import { useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { errorMessage, isUnreachable, useAttempts, useLogWork, useSettle } from './api';
import { notify } from './notice';
import { Button, ErrorBox } from './components/ui';
import { colors, radius, space } from './theme';

export interface SafeLog {
  /** Logs once, however often it is tapped. */
  submit: (key: string, body: PhoneLog) => void;
  busy: boolean;
  /** Something may be saved already, so nothing can be logged yet. */
  blocked: boolean;
  reset: () => void;
  /** What went wrong, and what to do about it. */
  problem: React.ReactNode;
}

export function useSafeLog(key: string | undefined, date: string, onLogged: () => void): SafeLog {
  const log = useLogWork();
  const settle = useSettle();
  const attempts = useAttempts();
  const saving = useRef(false);
  const here = (a: { key: string; date: string } | undefined) => a?.key === key && a?.date === date;
  // Another ticket or day may be picked after a lost answer; that one is not in doubt.
  const lost = log.error instanceof Unconfirmed && here(log.error.attempt) ? log.error : null;
  const waiting = log.isPending ? null : (lost?.attempt ?? attempts.data?.find(here) ?? null);

  const submit = (issue: string, body: PhoneLog) => {
    // Set at once and kept while the page closes: a second tap must not save twice.
    if (saving.current || waiting) return;
    saving.current = true;
    settle.reset();
    log.mutate(
      { key: issue, body },
      {
        onSuccess: ({ worklog, warnings }) => {
          notify([`Logged ${worklog.timeSpent} on ${issue}`, ...warnings].join('. '));
          onLogged();
        },
        onError: () => {
          saving.current = false;
        },
      },
    );
  };
  const check = (attempt: Attempt) =>
    settle.mutate(attempt, {
      onSuccess: ({ saved, timeSpent }) => {
        log.reset();
        if (!saved) return;
        notify(`Jira has it: ${timeSpent} on ${attempt.key}`);
        onLogged();
      },
    });

  let problem: React.ReactNode = null;
  if (waiting) {
    problem = <Unsure message={lost?.message ?? waitingWords(waiting)} error={settle.error} busy={settle.isPending} onCheck={() => check(waiting)} />;
  } else if (settle.data?.saved === false && here(settle.variables) && !log.error) {
    problem = (
      <View style={[styles.box, { backgroundColor: colors.goodBg }]} accessibilityRole="alert">
        <Text style={styles.text}>Checked: Jira does not have this entry. You can log it again.</Text>
      </View>
    );
  } else if (log.error && !(log.error instanceof Unconfirmed)) {
    problem = <ErrorBox message={isUnreachable(log.error) ? 'Workberry could not be reached. Look at Today before you try again, in case this was saved.' : errorMessage(log.error)} />;
  }
  const reset = () => {
    log.reset();
    settle.reset();
  };
  return { submit, busy: log.isPending, blocked: waiting !== null, reset, problem };
}

const waitingWords = (a: Attempt) => `${formatDuration(a.timeSpentSeconds)} on ${a.key} for ${formatDateLabel(a.date)} was sent, but the answer never came. It may already be saved. Check first, so it is not logged twice.`;

function Unsure({ message, error, busy, onCheck }: { message: string; error: Error | null; busy: boolean; onCheck: () => void }) {
  return (
    <View style={[styles.box, { backgroundColor: colors.warningBg }]} accessibilityRole="alert">
      <Text style={styles.text}>{message}</Text>
      {error ? <Text style={[styles.text, { color: colors.critical }]}>{errorMessage(error)}</Text> : null}
      <Button title="Check in Jira" kind="secondary" onPress={onCheck} loading={busy} />
    </View>
  );
}

/** Entries nobody has looked for yet, also from before the app was closed. */
export function UnsureEntries() {
  const attempts = useAttempts();
  const settle = useSettle();
  return attempts.data?.map((attempt) => {
    const mine = settle.variables?.key === attempt.key && settle.variables.date === attempt.date;
    return (
      <Unsure
        key={`${attempt.key} ${attempt.date}`}
        message={waitingWords(attempt)}
        error={mine ? settle.error : null}
        busy={settle.isPending && mine}
        onCheck={() => settle.mutate(attempt, { onSuccess: ({ saved, timeSpent }) => notify(saved ? `Jira has it: ${timeSpent} on ${attempt.key}` : `Jira does not have it. You can log ${attempt.key} again.`) })}
      />
    );
  });
}

const styles = StyleSheet.create({
  box: { borderRadius: radius.md, padding: space.md, gap: space.md },
  text: { fontSize: 15, lineHeight: 21, color: colors.text },
});
