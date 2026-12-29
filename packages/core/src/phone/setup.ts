/** Connecting a phone to Jira and choosing the project, before there is anything to show. */
import { AtlassianHttpError, type AtlassianHttp } from '../atlassian/http';
import { getBoards, getBoardSprints, getMyself, getProjects, getProjectStatuses } from '../atlassian/jira';
import { startStatuses } from '../planning/start';
import { PhoneError } from './connection';

export interface PhonePerson {
  accountId: string;
  displayName: string;
}

/** What the person chose; it stays on the phone. */
export interface PhoneChoices {
  projectKey: string;
  projectName: string;
  /** The board whose sprints count; null for a project without sprints. */
  sprintBoardId: number | null;
  workStatus: string;
  dailyTargetMinutes: number;
  /** 0 = Sunday. */
  weekendDays: number[];
  timeZone: string;
}

/** Asks Jira who the token belongs to. */
export async function whoAmI(jira: AtlassianHttp): Promise<PhonePerson> {
  try {
    const me = await getMyself(jira);
    if (!me?.accountId) throw new PhoneError('Something else than Jira answers at this address.');
    return { accountId: me.accountId, displayName: me.displayName };
  } catch (error) {
    if (error instanceof SyntaxError) throw new PhoneError('Something else than Jira answers at this address.');
    if (!(error instanceof AtlassianHttpError)) throw error;
    if (error.status === 401) throw new PhoneError('Jira does not accept this email and token together. Check both, and that the token has not expired.');
    if (error.status === 404) throw new PhoneError('There is no Jira at this address. Copy it from the address bar when Jira is open in a browser.');
    throw error;
  }
}

export async function findProjects(jira: AtlassianHttp, query?: string): Promise<Array<{ key: string; name: string }>> {
  return (await getProjects(jira, query)).map(({ key, name }) => ({ key, name }));
}

export const findStatuses = async (jira: AtlassianHttp, projectKey: string) => startStatuses(await getProjectStatuses(jira, projectKey));

/** The first board with sprints, the way the computer picks it; null when there is none or boards are closed to this person. */
export async function findSprintBoard(jira: AtlassianHttp, projectKey: string): Promise<number | null> {
  try {
    const [board] = await getBoards(jira, projectKey);
    return board && (await getBoardSprints(jira, board.id)).length > 0 ? board.id : null;
  } catch (error) {
    if (error instanceof AtlassianHttpError && [400, 403, 404].includes(error.status)) return null;
    throw error;
  }
}
