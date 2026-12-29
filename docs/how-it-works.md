# How Workberry works

For people who want to change Workberry or run it for a team. To only use it, the [README](../README.md) is enough.

Jira stays the system of record. Workberry keeps a copy of what it needs in its own database, reads changes every few
minutes, and writes to Jira first whenever you log, move or plan something.

## Layout

```
apps/api            Fastify API: Jira sync, worklog writes, capacity grid, transitions, comments,
                    reports, reminders, Confluence publishing, webhook receiver (TypeScript, Node 24)
apps/web            React web app: Today bar, ticket explorer, quick log, bulk move, dashboard, plan,
                    team grid, reports, settings
packages/core       Jira + Confluence clients, ADF text/mentions, time-zone math, capacity and
                    planning rules
packages/db         Drizzle schema + migrations (Postgres 16; PGlite in tests)
packages/api-client openapi-fetch client generated from the API's OpenAPI document
```

`apps/mobile` is the Expo app: Expo Router, the same typed client, a bearer session in the
device keychain. It is not part of `pnpm dev`; see "Sign-in, teams and the phone app" below for how to run it.

`apps/desktop` is Workberry as a program for Windows and Mac (Electron), with a terminal and local git; see
"Desktop app" below.

## Setting it up

`pnpm env:create` makes `apps/api/.env`, `pnpm dev` starts everything, and http://localhost:5180 opens the setup guide. It can be opened first, too: without an env file `pnpm dev` starts
only the guide, which says what is missing and goes on by itself each time the file is saved.

| When | Where | What |
| --- | --- | --- |
| First | `apps/api/.env` | 1. the file itself, 2. Jira (`JIRA_SITE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`), 3. the database (`DATABASE_URL`, filled in) |
| Then | the guide | 4. project, board, team name, time zone and daily hours, 5. people, with their job and colour, 6. your own day: work times, reminder, time clock page |
| Later, if wanted | `apps/api/.env`, `apps/mobile/.env`, Settings | 7. GitHub branches, Confluence space, phone app; for a shared server: Sign in with Atlassian, Jira webhooks |

The env file holds what Workberry needs before it can start and everything secret; those values are never
asked for or shown in the browser. All the rest is kept in the database and changes under Settings and Plan.
`apps/api/.env.example` documents every setting. While developing, a saved change to `apps/api/.env` starts the
API again by itself; an empty line counts as not set.

- **Database**: `pglite:.data` is built in and keeps its files in `apps/api/.data`. For Postgres 16:
  `createuser workberry --pwprompt && createdb -O workberry workberry`, then
  `DATABASE_URL=postgres://workberry:password@localhost:5432/workberry`.
- **Token or sign-in**: with `JIRA_EMAIL` and `JIRA_API_TOKEN`, their owner uses Workberry without signing in, and
  teammates may still sign in. With both empty and `ALLOW_ENV_USER=false`, everyone signs in with their own
  Atlassian account; that needs `APP_SECRET`, which `pnpm env:create` fills in. Someone who joins a team that
  is set up only gets step 6.
- **Deployed** (`NODE_ENV=production`): there is no guide for the env part. The API stops with the list of what is
  missing.

How it works: `apps/api/src/setup/check.ts` judges the file and tries Jira and the database, `setup/wait.ts` holds
the start and serves `GET /api/v1/setup` meanwhile, `setup/watch.ts` notices later changes, and the screens are in
`apps/web/src/components/guide`.

## Commands

```bash
pnpm dev            # api on :3000 + web on :5180 (web proxies /api to the api)
pnpm demo           # the same on a pretend Jira, nothing to set up (apps/api/demo)
pnpm test           # vitest in every workspace (api tests run on an in-memory PGlite + a fake Jira)
pnpm type-check
pnpm --filter @workberry/db db:generate        # new migration after editing packages/db/src/schema.ts
pnpm --filter @workberry/api openapi && pnpm --filter @workberry/api-client generate   # refresh the client
```

Migrations run automatically when the API starts.

## Teams that work differently

Chosen in the setup guide, changed later under Settings by a Workberry lead:

- **Board**: any board of the project. If it has sprints, Workberry shows those. If it has none (Kanban), Workberry counts
  by the week: a week holds the tickets worked on, finished or due in it, and the running week also those in progress
  or overdue. Tickets changed in the last 45 days are read, and open ones that belong to the core team.
- **Working days**: Monday to Friday unless changed. The week starts on the first working day after the days off.
- **Hours in a story point**: 1 unless changed; 0 if points do not stand for time, then only estimates count.
- **Start work moves a ticket to**: a status of the project, so it works in any language and workflow.

## Desktop app

The whole of Workberry in one window, without a browser, Node or pnpm on that computer: the same web app and API,
the built-in database, a terminal, and git.

```bash
cd apps/desktop
pnpm installer:win  # release/Workberry-Setup-<version>.exe, for Windows 10/11 x64; works on a Mac, too
pnpm installer:mac  # release/Workberry-<version>-mac-<arm64|x64>.zip, only on a Mac
pnpm app:mac        # release/mac-arm64/Workberry.app, to try on this Mac
pnpm start          # from the sources
```

- **Installing**: one click, for this person only, no administrator. The installer is not signed, so Windows shows
  "Windows protected your PC": More info, then Run anyway. A company laptop may refuse it altogether.
- **First start**: the setup guide, with a button that opens the env file. It is made automatically.
- **Its data** is in `%LOCALAPPDATA%\Workberry` (Mac: `~/Library/Application Support/Workberry`): the env file, the
  database, the logs. It stays when Workberry is uninstalled. `WORKBERRY_HOME` names another folder. Every computer has a
  database of its own; what was logged is the same everywhere, because that is in Jira.
- **Terminal** (Ctrl+`): PowerShell, Git Bash or Command Prompt, opened in the project folder. The bar below shows the
  branch and opens the folder in Cursor or VS Code. Settings > This computer turns the terminal off: the button, the
  menu and the shortcut go, running shells end, and none can be started until it is on again. The bar stays.
- **Start work** makes the branch in the project folder, from the newest state of the main branch, and switches to it.
  Nothing is pushed. No GitHub token is needed.

How it works: `src/main` is the program, `src/server` runs the API in a process of its own on 127.0.0.1, and
`src/frame` is the page with the terminal around Workberry. The API answers only requests with a key that is made at
every start and that only this window sends (`apps/api/src/ownWindow.ts`). Workberry shows text other people wrote in
Jira, so its page cannot reach the terminal; what it may ask for is the short list in `src/preload/page.ts`.

## Tickets, time and capacity

- **Sync**: on boot the API resolves the board, loads its sprints and runs a full sync of
  every issue in the active sprint, the most recently closed sprint and everything assigned to the
  token owner, with all worklogs. An incremental sync runs every `SYNC_INTERVAL_MS` from the last
  watermark (`worklog/updated`, `worklog/deleted`, `updated >= -Nm`), plus a full sync once a day at
  the first tick from 02:00 team time, so a laptop that slept through the night still gets it.
  Every run is recorded in `sync_runs`; `POST /api/v1/sync/refresh` triggers one by hand.
- **Ticket explorer**: `/api/v1/issues?view=my-sprint|my-open|team-sprint|search` with text,
  status, type and assignee filters and per-ticket logged-in-sprint / total / mine aggregates. Jira's
  sprint field lists every sprint an issue has been in, so carried-over tickets count for each
  sprint (`issues.sprint_ids`).
- **Quick log**: create, edit and delete worklogs. Jira is written first; only a 2xx reaches the
  cache. Durations accept `2h`, `1h 30m`, `45m`, `1.5` (no days/weeks). Only the author can change
  an entry. Soft warnings for >12h days and dates before the current sprint; a date after today (in
  the team's zone) is refused. Every attempt lands in `write_audit`.
- **Today / week**: `/api/v1/me/summary` gives the Today bar (logged, target, remaining,
  good/warning/critical), the Mon–Sun strip and the viewer's sprint standing;
  `/api/v1/me/days/:date/worklogs` lists one day across tickets.
- **Capacity grid**: `/api/v1/sprints/:id/grid`, person × day, with half-days/holidays from
  the team calendar and a to-date view while the sprint is running.
- **Settings**: team name, time zone, daily target, board, calendar days. Only a lead can change the
  team's settings, members, calendar and Confluence target, and a team always keeps at least one lead;
  everyone can set their own hours a day.
- **Members**: the Team page lists everyone with their job, hours a day and access
  (`PUT /api/v1/team/members/:accountId`). The job (`planning/jobs.ts`: developer, data engineer, QA, DevOps,
  designer, business analyst, scrum master, product owner, lead) says what someone does and is shown and
  sorted by; access (`role`: developer, shown as "Member", lead or viewer) says what they may change.
  Hours a day are per team and person, 0 to 24, and the team's default when empty. With 0 someone stays
  on the plan and can log time, but adds no capacity, is expected to log nothing and is not reminded.
- **Focus (Today)**: your open tickets by due date, each in one group: overdue, due today, due in the next
  7 days, in progress without a near date, then those that only need closing. A short list is filled to
  five from the sprint, then by due date and priority (`planning/focus.ts`).
- **Between sprints**: with no sprint running, `GET /api/v1/sprints/between` gives what the last one left
  unfinished and what the next one holds; Today shows both, and "My sprint" and "Team sprint" switch
  between the two.
- **Web**: TanStack Router + Query over the typed client. Keyboard: `L` opens the log panel for the
  first ticket, `↑`/`↓` move, `Enter` opens, `/` filters, `Esc` closes.

In single-user token mode (the local default) the API token's owner is the current user and team
lead. Sign-in and several teams are described below.

The OpenAPI document is served at `/api/v1/openapi.json`.

## Moving tickets, reports, reminders and Confluence

- **Transitions**: `POST /api/v1/transitions/plan` previews, `POST /api/v1/transitions/execute`
  moves one or many tickets to a target status, up to three hops each, with per-ticket results.
  Jira only exposes the transitions out of a ticket's current status, so every answer is remembered
  in `workflow_edges`; the full sync asks once per issue type × status so the preview works from the
  start, and a ticket moved through an intermediate status teaches the route for the rest. Each hop
  re-reads the live transitions and is audited. Web: a checkbox per row, "Move to…" on the selection
  bar (`Space` selects, `M` opens) and on the ticket drawer.
- **Start work**: `GET /api/v1/issues/:key/start` previews and `POST` moves a ticket that has not begun
  (or is Blocked) to the team's start status (In Progress unless changed) and creates its branch, `feat/KEY-title` or `fix/KEY-title` for a bug.
  A ticket already further along is never pulled back, and a branch that exists is left as it is. The
  branch needs `GITHUB_REPO` and `GITHUB_API_TOKEN`; without them the dialog gives the git commands.
  The token acts only for the `JIRA_*` token owner. Web: "Start" on your own and unassigned tickets.
- **Comments**: `GET`/`POST /api/v1/issues/:key/comments`, read live from Jira. Plain text
  goes out as ADF (paragraphs, `- ` bullets); `@Display Name` of a team member becomes a real mention.
- **Reports**: `GET /api/v1/reports/bugs?accountId=` lists every bug a person has or had, from
  the assignee changelog mirrored into `assignee_history` on each full sync (bugs updated in the last
  year); `GET /api/v1/reports/sprints/:id/tickets` splits each ticket's time inside the sprint window
  by author. Web: the Reports page.
- **Reminders**: per-user time and channels in `reminders`. The web app polls
  `GET /api/v1/me/reminders/pending` once a minute and shows a banner (plus a browser notification
  when allowed); "Dismiss for today" acknowledges it. An optional Slack incoming webhook gets one
  message a day from the server's minute tick. Email is not included.
- **Export**: `GET /api/v1/sprints/:id/grid.csv` (decimal hours, a Team row). XLSX and share
  links are not included.
- **Confluence**: `GET /api/v1/confluence/spaces` (every kind of team space),
  `GET /api/v1/confluence/spaces/:id/pages` (its pages and folders as a tree, titles and dates only; shown
  on the Settings card, where a lead picks the page reports go under), `PUT /api/v1/confluence/settings`
  (space + optional parent page), `POST /api/v1/sprints/:id/report` creates or updates
  "Sprint <name> — capacity" as a storage-format page (tracked in `confluence_pages`, so republishing
  bumps the version instead of duplicating), `GET /api/v1/issues/:key/pages` lists Confluence pages
  linked to a ticket (remote links) or mentioning its key (CQL `text ~`). Web: Team page buttons,
  Settings card, "Confluence" tab in the drawer, and the Confluence page: pages about your focus tickets
  and which tickets have none, the sprint report, what changed last, every page, and a search of titles
  and text (`GET /api/v1/confluence/search?q=`). That page only reads.
- **Webhooks**: `POST /api/v1/webhooks/jira?secret=…` applies `worklog_created/updated/deleted`
  and `jira:issue_created/updated/deleted` straight to the cache (recorded as `sync_runs` of kind
  `webhook`). Enabled by `JIRA_WEBHOOK_SECRET` + `PUBLIC_URL`; Settings shows the URL to register in
  Jira → System → WebHooks. API-token mode cannot register webhooks through the REST API, so that
  step is manual, and Jira must be able to reach the URL.

## Sign-in, teams and the phone app

- **Per-user sign-in**: `POST /api/v1/auth/token` takes an Atlassian email + API token, checks it
  against `/myself` on the deployment's site, stores it AES-256-GCM-encrypted under `APP_SECRET`
  (`jira_connections`) and opens a session (`sessions`: random token, only its SHA-256 kept). The
  web gets an HttpOnly `workberry_session` cookie; `client: mobile` gets a bearer token. Every Jira
  read and write for a signed-in person uses *their* credential, so Jira attributes worklogs and
  comments correctly. Cookie sessions on non-GET requests must carry a matching `Origin`/`Referer`.
  `GET /auth/config` tells clients which modes are on; `POST /auth/sign-out` ends the session.
- **Sign in with Atlassian (OAuth 2.0 3LO)**: `GET /auth/atlassian/start` → Atlassian →
  `GET /auth/atlassian/callback` exchanges the code, picks the deployment's site among the
  account's accessible resources, stores access + refresh token encrypted and refreshes them ahead
  of expiry (rotating refresh tokens). Needs an app registered in the Atlassian developer console
  (`ATLASSIAN_CLIENT_ID`/`SECRET`); the web gets a cookie, the phone a `workberry://auth?token=` link.
- **Team self-onboarding**: a signed-in person with no team lands on `/welcome`,
  searches the Jira projects they can see (`GET /onboarding/projects`), picks a scrum board
  (`GET /onboarding/boards`), names the team and `POST /teams` creates it with them as lead and as
  the team's sync credential, then runs the first full sync in the background. Everyone assigned
  work in the sprint joins as a developer on sync, and their sessions land in the team when they
  sign in. People in several teams switch with `PUT /me/team` (web header, mobile Settings).
- **Per-team scheduler**: incremental, nightly and reminder ticks iterate every team and run with
  that team's sync user's credential (`teams.sync_user_id`); a team whose credential is gone logs a
  warning once an hour instead of failing the others. Webhooks name their team
  (`?team=<id>&secret=…`).
- **Single-user mode still works**: with `JIRA_API_TOKEN` set and no session, the API acts as the
  token owner (`ALLOW_ENV_USER`, default on outside production).
- **Mobile app** (`apps/mobile`, Expo SDK 58, Expo Router) works in one of two ways, chosen on its first screen:
  - **On its own** (the default): "Connect to your Jira" takes the Jira address, the Atlassian email and an
    API token, then the project, hours a day, working days and the status that means working. The phone
    talks to Jira directly; no Workberry server is involved and the computer can be off. The token
    is in the device keychain (this device only) and goes only to that Jira, over https. The rules are
    in `@workberry/core/phone`. A token Jira refuses leads back to "Connect again", with the project
    and work times kept.
  - **With a Workberry server** ("Use a Workberry server instead"): sign in with an API token, or Atlassian
    OAuth through the system browser. The session is in the keychain. This adds teams, time off
    and the reminder that the server sends.
- **What the phone app does**: Today (logged against the target, a week to tap a day in, the day's
  entries, work times), a page per day with "Fill this day" (the same suggestions as on the desktop, each
  checked and logged on its own), My sprint, a Log work sheet, editing and deleting your own entries,
  and Settings.
- **Never logged twice**: on its own, the phone notes an entry before it sends it. If the answer is lost, that
  ticket and day stay closed until "Check in Jira" has looked for the entry, also after the app was closed.
- **What stays apart**: a phone on its own does not share anything with the desktop app except through
  Jira. Work times set or marked on the phone stay on the phone, there is no time off, so a day of
  leave still expects hours, and it counts your hours on every ticket, where the desktop counts
  what it has synced.
- `POST /me/devices` registers the Expo push token and the reminder tick
  sends through Expo's push service (`DeviceNotRegistered` disables the device). On a single-user
  server the server sign-in offers "Continue as the server's user" (`POST /auth/env-user`), so the
  phone works with a token-mode API without typing a credential. Run it with:

  ```bash
  cp apps/mobile/.env.example apps/mobile/.env   # only for a phone that uses a Workberry server
  cd apps/mobile && npx expo start --ios         # installs Expo Go on the booted iOS simulator; --android for Android
  ```

  To try it without an account, start the pretend Jira with `pnpm --filter @workberry/api demo:jira` and
  connect the simulator to `http://localhost:4010` with the email it prints and any token.

  The simulator reaches the API at `http://localhost:3000`. The API listens on this Mac only; for a
  real phone start it with `HOST=0.0.0.0` in `apps/api/.env` and put the Mac's LAN address in
  `EXPO_PUBLIC_API_URL` (Expo inlines it at bundle time, so restart after changing it). While
  `JIRA_API_TOKEN` is set, anyone on that network can then log work as you, so set
  `ALLOW_ENV_USER=false` and sign in on the phone instead.
  Remote push needs a development build (Expo Go stopped supporting it in SDK 53); the Settings
  screen says so. `pnpm --filter @workberry/mobile type-check` and `npx expo export` are the CI checks.

Known limits: one Atlassian site per deployment (sign-ins from
another site are refused, because Jira ids collide across sites); a team's sync only pulls its
sprint tickets plus the sync user's own tickets, so other members' out-of-sprint tickets appear once
they are in a sprint; the phone app has run in the iOS simulator through Expo Go, on its own only against
the pretend Jira, and not yet on a physical device or Android.

## Meetings

Each person can add their own calendar under Settings > My meetings. Only they see it, and logging is up to them.

- **Where they come from**: the file Google Calendar saves with "Export calendar" (`.ics`, or the `.zip` as it
  comes, up to 10 MB), or a private iCal link, which is read every half hour while the API runs. A file covers
  repeating meetings by itself; for new, moved or cancelled ones a newer file is added. Workberry reminds after 7
  days, which can be changed or turned off.
- **What is kept**: title, start and end, the person's own answer and the link to join, from 30 days back to 60
  days ahead. Notes, guests, attachments and the file are not stored. Declined, cancelled and all-day events are
  only counted. A link is encrypted under `APP_SECRET` (required) and never returned. "Remove my meetings" deletes it all.
- **Logging is off until someone turns it on**, on Today, in "Fill this day" or in Settings. Off, meetings are only
  shown. On, each one is a form to check and save; nothing is logged by itself. One meeting can be left out this
  time ("Don't log") or for good ("Never log this meeting", undone in Settings).
- **Fill this day**: accepted meetings are ticked and take their planned time first; the tickets share what is left.
  Unanswered ones are shown unticked, and of two accepted at the same time only the earlier one is ticked. On today
  only meetings that are over count. The rules are in `@workberry/core/workday` (`meetings.ts`).
- **Tickets**: chosen once and remembered for every occurrence, or used once. A ticket outside the sprint is found
  by its whole key and then read from Jira. The meeting's title is offered as the comment, which the team can read
  in Jira; for an event marked private it is left out.
- **Join** is offered for Google Meet, Microsoft Teams and Zoom links only (`joinSite`).
- **API**: `/api/v1/me/meetings` and `/api/v1/me/days/:date/meetings`, always the caller's own. Logging uses the
  usual `POST /issues/:key/worklogs` with a `meetingId`, which refuses to log the same meeting twice.

The phone app does not show meetings yet.

## Planning: capacity, time off, work tree, timeline

- **Core team**: the people the planning screens are about, each with a job and a fixed colour
  (`team_members.in_core`, `core_role` for the job, `color`). It is separate from access, so a developer
  can still be a Workberry lead, and someone who leaves the core team keeps their job. A Workberry lead picks it with "Core team" (`PUT /api/v1/team/core`).
- **Points and dates**: the sync reads story points, original estimate, start date, due date and the
  parent chain (Initiative > Epic > Story/Task/Bug > Sub-task) from Jira. One story point is one
  hour unless the team says otherwise; without points the original estimate is used. A story whose sub-tasks are planned counts only
  what the sub-tasks leave over, so nothing is counted twice.
- **Time off**: whole or half days per person (`PUT /api/v1/team/time-off`), kept in Workberry only. Everyone
  marks their own, from Today, Dashboard or Plan on the web, or Today on a phone that uses the server; a lead marks
  anyone's, plus (web only) named team holidays and half days. A leave is opened, changed and removed
  as a whole (`replaces` clears its old days). The shared rules are in `@workberry/core/capacity`.
- **Automatic leave** (built, not in use: leave is marked by hand, and its card on the Time off tab
  only shows once a calendar is connected through the API): a person's calendar link (ICS), read every
  half hour while the API runs, plus "Check now" (`/api/v1/team/calendar-feeds`). Leave is a day marked "Out of office", or a whole-day
  event titled like leave that is not marked free; 6 hours or more is a day, 3 or more is half. A
  separate link gives the team's holidays, where every all-day event counts. Cancelled leave goes
  away at the next check, a failing link keeps what it gave last time, and what someone sets by hand
  wins. Only dates are stored for people, never event titles. Links are encrypted under `APP_SECRET`
  (required) and never returned; only public https addresses are opened (`src/calendar/fetch.ts`).
  HR systems are not contacted: approved leave has to reach the person's Outlook or Google calendar,
  or the days are marked in Workberry.
- **Sprint capacity**: working days x daily target, less holidays and leave. A sprint with no dates in
  Jira gets suggested ones from the team's rhythm; a lead can change them (`PUT /api/v1/sprints/:id/dates`)
  and Jira's own dates win once they exist. Tickets finished before a sprint started stay out of it.
- **Checks**: overdue, over plan (past both the points and the Jira estimate), waiting to close (late, but
  finished, going by statuses like Merged or Ready for release; they are listed in `planning/checks.ts`), points and estimate that disagree,
  no due date, no points, done with nothing logged, unassigned. Someone with no tickets in the sprint
  gets their open tickets from outside it on the dashboard.
- **Editing points and dates**: `PUT /api/v1/issues/:key/plan` writes story points, start and due date
  to Jira first, then to the cache, and is audited.
- **Web**: Dashboard (capacity by person and day, burndown, tickets by type, time logged, load against
  capacity, tickets needing attention, who is off; for the team or one person), Plan (timeline, work
  tree, time off with capacity by sprint) and a tracker above the ticket list on Today.
  Everything comes from one call, `GET /api/v1/plan?sprintId=`; the rules are in `@workberry/core/planning`.

The phone app has no planning screens yet, apart from marking time off when it uses a server.
