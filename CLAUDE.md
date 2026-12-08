# Claude Code: Arch

Arch is a browser-only React app (Vite, TypeScript) that keeps meeting follow-ups, decisions, standards, topics and
campaigns in GitLab. There is no backend: GitLab is the only store.

Before changing anything, read:

- @AGENTS.md: commands and hard rules (data contract, security, tests).
- `docs/SPEC.md`: the source of truth for behaviour. Start with §13, "Where things stand", for the current state and
  what's next; read the section on the screen or module you change.

## How we work

- **One feature per session**, on its own branch from `main` (e.g. `feat/add-to-meeting`), merged through a merge
  request. Never push to `main` directly, never force-push a shared branch.
- **Done means all checks pass**: `npm test`, `npx tsc -p .`, `npm run build`, `npm run build:sync` and
  `npm run test:e2e` (once per machine: `npx playwright install chromium`). Say which ones you ran.
- **The spec changes with the code**: update `docs/SPEC.md` (the screen's section, the file map, the tests list and the
  changelog row) and `README.md` if users see the change. Move backlog items out of §13 when done, and keep §13's
  "Where things stand" current at the end of the session.
- **Commits**: a title line of at most ~72 characters ("Arch v0.7: add items to an existing meeting"), a blank line,
  then a short list of what changed. One commit per feature or version. Write the message to a file and use
  `git commit -F`, so the line breaks stay.
- **Never commit** `.DS_Store`, `node_modules`, build output, or any token. A GitLab token lives only in the browser
  (Arch's Settings) or in the `GITLAB_TOKEN` variable for `npm run seed:test-gitlab`.
- **Try it**: `npm run dev` (always http://localhost:5173), then "Try it with demo data"; or connect to the test group
  on GitLab.com (see README, "Try it on a free GitLab.com account").
- Ask before anything that changes data on a real GitLab instance, other than the test group.
