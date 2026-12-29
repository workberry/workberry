# Security

Workberry holds a token that works like your Jira password, so problems here matter.

## Reporting a problem

Please do **not** open a public issue. Use **Security → Report a vulnerability** on this repository's GitHub page; only
the maintainers can read it. Say what is affected and how to repeat it. Leave out real tokens and company data.

This is a volunteer project. You should hear back within a week, and you are welcome to ask again if you do not.

Only the newest release gets fixes.

## How your data is protected

- Tokens are read from the env file on your computer, or stored encrypted (AES-256-GCM) when people sign in. They are never
  logged and never sent back to the browser.
- The program for Windows and Mac listens on this computer only, and answers only its own window.
- From the source, Workberry also listens on this computer only. With `HOST=0.0.0.0`, everyone on the network can use it as
  you, unless everyone signs in. Read the notes in `apps/api/.env.example` first.

If a token got out, revoke it at https://id.atlassian.com/manage-profile/security/api-tokens and make a new one.
