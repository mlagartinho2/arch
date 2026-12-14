# Agent instructions: Arch

Read `docs/SPEC.md` before changing anything. It is the source of truth for behaviour, the GitLab data contract, invariants and the enhancement backlog.

## Commands

```bash
npm install
npm test          # vitest; must pass
npx tsc -p .      # strict type-check; must be clean
npm run build     # must succeed
npm run build:sync  # must succeed (bundles the CI wiki sync)
npm run test:e2e    # browser tests in demo mode; must pass (once: npx playwright install chromium)
npm run dev       # manual check on http://localhost:5173; click "Try it with demo data" (no GitLab needed)
npm run seed:test-gitlab -- --group <group> [--dry-run]   # made-up test setup on a real GitLab (needs GITLAB_TOKEN)
```

## Hard rules

- **Don't break stored data.** These are read back from existing data: label names (`fu::*`, `topic::<id>` lead, `topic:<id>` related, `severity::<level>`), issue markers (`<!-- fu:key=value -->`, including the campaign ones `campaign`, `team`, `outcome`, `severity`, `link`, `check`, `components`, `exceptions`), a meeting's `### Updated` lines, the standard file format (front matter, `## Changelog`) and paths, the wiki, merge request and request-answer markers (`<!-- arch:… -->`, e.g. `<!-- arch:request=accepted -->`), the request answer labels on teams' issues (`arch::accepted`, `arch::planning`, `arch::declined`), the early request label and template lines (`capacity-request`; `Team:`, `Quarter:`, `Days:`, `Who:`, `Link:`), the committed quarter plans (`plans/<year>.yml` in the follow-ups project: increment keys, `people`, `epics`), the stored absences (`plans/absences.yml`: `absences` with `user`, `type`, `start`, `end`, `half`, `comment`) and the planning comment markers (`<!-- arch:planning=move -->`, `<!-- arch:planning=handover -->`), the `topics.yml` format (topics, teams, contacts, baseline, capacity), and the teams' planning conventions the capacity planner reads (`Increment::YYQn` on epics, weight in man-days, `status::In Progress`, `status::Done`; spec §3.6). Changes must stay backward compatible (spec §3, §8.10, §8.11, §11).
- **`topics.yml` is read with YAML's failsafe schema** (every value is text, so `3.10` stays `3.10`); it never throws: problems are reported in `TopicsConfig.problems`. Keep both.
- **Browser storage keys** (`arch.settings.v1`, `arch.settings.real.v1`, `arch.components.v1`, `arch.demo-db.v*`) are read back too; bump the demo key when the demo seed changes (spec §9).
- **`src/lib/standards.ts` is shared with the CI wiki sync** (`npm run build:sync`), which runs in the standards repository: keep it pure and dependency-free.
- **Browser-only, GitLab is the only store.** Don't add a backend, a database or a UI component library.
- **Prefer GitLab's GraphQL API** for new reads, and keep requests few (one per group, aliased fields, a fallback when GitLab finds a query too complex); performance matters (Marco's rule).
- **Every new GitLab endpoint** in `src/lib/gitlab.ts` must also be implemented in the fake (`src/lib/demo.ts`) and covered by a test in `tests/`.
- **Never render issue content as HTML** except through `src/editor/markdown.ts` and `MarkdownView` (escape-first renderer plus DOMPurify); the page holds a PAT.
- **The editor in `src/editor/` is ported from GitLab Everything** (not a shared package). Keep Arch-specific behaviour (keywords, `@`/`#`/`due:` completions, Arch checks, meeting preview) in clearly separate functions so fixes can be carried between the two.
- Full-screen screens must not lose text: keep the draft (`editor/drafts.ts` or the capture draft) and the conflict check before saving a description.
- Keep `parser.ts`, `dates.ts`, `model.ts`, `topics.ts` and `components.ts` pure (no I/O, no React). Put orchestration in `service.ts`.
- Use the local-date helpers in `dates.ts`. Never use `toISOString()` for calendar dates.
- No `alert`, `confirm` or `prompt`.
- Update `docs/SPEC.md` (and `README.md` if user-facing) in the same change as the behaviour change. Move backlog items to "done" or remove them when implemented.
- **Keep the browser tests green.** A UI change that renames an id, a `data-view`/`data-tab` or a visible label used in `e2e/` must update the tests in the same change; a new screen or flow gets a test there.
- **Text fields:** follow the rule in `docs/SPEC.md` §8.9: Markdown that goes to GitLab uses the editor (full or compact), capture syntax uses `LineEditor`, configuration stays a plain input. Don't add a bare `<textarea>` for GitLab text.
