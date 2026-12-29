import { getMyself, type AtlassianHttp } from '@workberry/core';
import { teamMembers, teams, users, type Db } from '@workberry/db';
import { eq, sql } from 'drizzle-orm';
import type { Env } from '../config/env';
import { DEFAULT_TEAM_ID } from '../context';

/**
 * Token mode with a `JIRA_PROJECT_KEY`: creates the first team from env on first boot; later boots
 * leave edited settings alone. Otherwise the setup guide creates it, from what a person picks.
 */
export async function ensureTeam(db: Db, env: Env): Promise<void> {
  if (!env.JIRA_API_TOKEN || !env.JIRA_PROJECT_KEY) return;
  await db
    .insert(teams)
    .values({
      id: DEFAULT_TEAM_ID,
      name: env.TEAM_NAME,
      projectKey: env.JIRA_PROJECT_KEY,
      boardId: env.JIRA_BOARD_ID ?? null,
      timeZone: env.TEAM_TIMEZONE,
      dailyTargetMinutes: env.DAILY_TARGET_MINUTES,
    })
    .onConflictDoNothing();
}

/**
 * Resolves the token owner through `/myself`, stores them and makes them a lead of the team from
 * env, if there is one. Requests without a session act as this account when `ALLOW_ENV_USER` permits.
 */
export async function ensureCurrentUser(db: Db, jira: AtlassianHttp): Promise<string> {
  const me = await getMyself(jira);
  await db
    .insert(users)
    .values({
      id: me.accountId,
      displayName: me.displayName,
      emailAddress: me.emailAddress ?? null,
      avatarUrl: me.avatarUrls?.['48x48'] ?? null,
      timeZone: me.timeZone ?? null,
    })
    .onConflictDoUpdate({
      target: users.id,
      set: {
        displayName: sql`excluded.display_name`,
        emailAddress: sql`excluded.email_address`,
        avatarUrl: sql`excluded.avatar_url`,
      },
    });
  const [team] = await db.select({ id: teams.id }).from(teams).where(eq(teams.id, DEFAULT_TEAM_ID));
  if (team) await db.insert(teamMembers).values({ teamId: team.id, userId: me.accountId, role: 'lead' }).onConflictDoNothing();
  return me.accountId;
}
