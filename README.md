# Workberry

**Your day in Jira and Confluence, in one calm window.** See what to work on today, log time in seconds, plan the
sprint with everyone's holidays in it, and find the pages about your tickets.

Workberry is free, open source, and runs on your own computer. Jira stays the place where everything is kept.

![The dashboard: who can work how much this sprint, and how it is going](docs/images/dashboard.png)

## What it does

- **Today**: your open tickets by due date, how much you have logged, and what is still missing.
- **Log time quickly**: type `1h 30m`, press Enter. It lands in Jira as a normal worklog in your name.
- **Work times**: plan your check-in and check-out times and get a reminder when one is due.
- **Dashboard and timeline**: capacity by person and day, burndown, what is overdue, who is off.
- **Time off**: mark holidays and leave, and the sprint's capacity follows.
- **Move many tickets at once**: pick a status, see the route each ticket takes, then go.
- **Start work**: moves the ticket on and makes its git branch.
- **Confluence**: what changed in your team's space, pages about your tickets, and a sprint report in one click.
- **A terminal in the window**, in the program for Windows and Mac. You can turn it off.

It works with teams that use sprints and with Kanban boards, in any language and with any workflow.

| | |
| --- | --- |
| ![Today: hours logged, work times and tickets by due date](docs/images/today.png) | ![The timeline of a sprint, person by person](docs/images/plan.png) |

![The program for Windows and Mac, with its terminal open](docs/images/desktop.png)

## Try it without a Jira account

With [Node 24](https://nodejs.org) and [pnpm](https://pnpm.io) installed, in a copy of this repository:

```bash
pnpm install
pnpm demo
```

Then open http://localhost:5180. The team, tickets and hours are made up, and nothing leaves your computer.

## Install it

You need **Jira Cloud** (an address that ends in `atlassian.net`). Jira Data Center and Server do not work.

1. Download the file for your computer from [Releases](../../releases): `Workberry-Setup-….exe` for Windows 10 and 11,
   or the `mac` zip for a Mac (`arm64` for Apple chips, `x64` for Intel).
2. Open it. The files are **not signed yet**, so your computer warns you:
   - Windows: "Windows protected your PC" → **More info** → **Run anyway**.
   - Mac: after the first try, **System Settings → Privacy & Security → Open Anyway**.
3. Workberry shows what it needs: your Jira address, your email, and an
   [API token](https://id.atlassian.com/manage-profile/security/api-tokens).

On a work computer, ask first whether you may install it and connect it to your company's Jira.

### Or run it from the source

```bash
pnpm install
pnpm env:create     # makes apps/api/.env: fill in the three JIRA_ lines and save
pnpm dev            # then open http://localhost:5180
```

There is no database to install. [How Workberry works](docs/how-it-works.md) covers Postgres, a shared server where
everyone signs in, and the phone app, which can connect to your Jira on its own.

## Privacy

Workberry has no server of its own, no tracking and no accounts. Your token and data stay on your computer, or on
your phone if you connect the phone app. It connects only to:

- your Jira and Confluence, as you; pictures of people come from the addresses that Jira gives;
- and, only if you set them up: GitHub (to make branches), Slack (your own reminder), Expo (reminders on your phone) and
  the calendar link you paste. A calendar file you add is read on your computer and goes nowhere.

What you log, move or publish is written to your Jira and Confluence, where your colleagues see it. Time off, work
times and your list of meetings stay in Workberry. Removing the program leaves your data in place: delete the folder
`%LOCALAPPDATA%\Workberry` (Mac: `~/Library/Application Support/Workberry`) to be rid of that, too.

## Good to know

- Workberry is young. The Windows program is new, and the phone app has to be built from the source.
- Each install works with one Jira project for now. Your own tickets from other projects still show up.
- The bug charts count tickets of the type called "Bug".
- Your meetings come from a calendar file or a private link that you add under Settings. The phone app does not show
  them yet. The times are the planned ones, not how long you were in the meeting.

Something broken or missing? [Open an issue](../../issues). Want to help? Start with [CONTRIBUTING](CONTRIBUTING.md).
For anything about security, see [SECURITY](SECURITY.md).

## Licence

[GNU AGPL 3.0](LICENSE). Use, change and share it freely. If you offer a changed version to others, also over a
network, you have to share your changes under the same licence.

Workberry is an independent project. It is not made or endorsed by Atlassian. Jira and Confluence are trademarks of
Atlassian.
