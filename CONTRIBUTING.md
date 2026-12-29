# Helping with Workberry

Thank you for looking! Bug reports, ideas, clearer wording and code are all welcome.

## Without code

Open an [issue](../../issues). Say what you did, what you expected and what happened. **Never paste a token, an `.env`
file or a screenshot of your company's tickets.** If you can, repeat the problem in the demo (`pnpm demo`) and take the
picture there.

## With code

You need [Node 24](https://nodejs.org) and [pnpm 10](https://pnpm.io). You do not need a Jira account.

```bash
pnpm install
pnpm demo           # Workberry on a made-up team: http://localhost:5180
```

Before you open a pull request:

```bash
pnpm type-check
pnpm test
```

- For anything bigger than a small fix, open an issue first, so nobody works for nothing.
- One change per pull request, with a test when it changes how something behaves.
- Tests never talk to a real Jira. They use the pretend one in `apps/api/test/helpers.ts`; so does the demo.
- Names, tickets and companies in tests are made up. Keep it that way.
- Changed `packages/db/src/schema.ts`? Run `pnpm --filter @workberry/db db:generate`.
- Changed a route? Run `pnpm --filter @workberry/api openapi && pnpm --filter @workberry/api-client generate`.
- Words on screen are short and plain, and say what to do next.

[How Workberry works](docs/how-it-works.md) explains where things are.

## The rules

Be kind and patient. People here have different jobs, languages and experience.

By sending a change you agree that it is published under the project's [licence](LICENSE), and you confirm that you may
share it. If you wrote it at work, check with your employer first.

## Making a release

For people who can publish:

1. Raise `version` in `apps/desktop/package.json` and merge that.
2. Push a tag with the same number, like `v0.2.0`.
3. GitHub tests everything, builds the programs for Windows and Mac, starts each one, and puts them in a **draft**
   release. Read it through, then publish it.
