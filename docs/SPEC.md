# Arch: Product & Technical Specification

> Audience: engineers and AI coding agents extending this codebase.
> Status: v0.25.1 (2026-12-14: teams name who may ask for capacity (`requesters` in topics.yml); v0.25: **one channel for capacity requests**: a request page (`request.html`, published with Arch on GitLab Pages) where other teams ask for capacity and follow the answers, with Sign in with GitLab; Requests shows its requests, assignments without a request are folded, the issue template is retired; v0.24, 2026-12-14: **absences**: an HR export (CSV) imported into `plans/absences.yml`; each person's absences come off their days per increment before the reserve; v0.23, 2026-12-13: **capacity planner, step 4**: Quarter Planning, the next quarter per person with carry-over and requests, moving our epics, handing issues over, setting weights and committing the plan to `plans/<year>.yml`; v0.22: early capacity requests from a *Capacity request* issue template in the follow-ups project, answered on Requests; v0.21: **capacity planner, step 3**: Requests, other teams' assignments of our people answered on their issues (Accept, Quarter Planning, Decline); v0.20: **capacity planner, step 2**: a Capacity overview for management with Copy as Markdown and Publish to wiki; v0.19.2: Team load, one person's view and Team board show several quarters at once (Ctrl/Shift-click) or **Now**: this quarter plus work in progress from other quarters; v0.19.1: the capacity planner finds groups on a real GitLab (token sent as on REST calls, pasted group URLs accepted, a clear reason when a group isn't found); v0.19: **capacity planner, step 1**: a `capacity:` block in topics.yml, Team load, one person's view and a read-only Team board, read from the teams' epics with GraphQL; v0.18.3, 2026-12-11: rich text on the new campaign or initiative form; v0.18.2: the people list holds every project member and everyone topics.yml names; v0.18.1: the lead domain on the new campaign or initiative form is no longer a link, the people list shows names; v0.18: **+ Meeting notes** and **Prepare** move to the right end of the top bar; v0.17: background refresh; v0.16.3: rich text and the preview use the full width of full-screen editors; v0.16.2: Cancel on the click-to-edit bar undoes every change made since it opened; v0.16.1: OK and Cancel on the click-to-edit bar; v0.16: click to edit state, entity relationship and C4 diagrams too; v0.15: click to edit flowcharts and sequence diagrams on their drawing; v0.14: paste or drop images and files; v0.13.1: small fixes L23 to L26; v0.13: draw.io diagrams, uploaded images shown with the token; v0.12, 2026-12-09: Mermaid diagram templates, diagrams shown as drawings in rich text, errors explained; v0.11: rich text callouts, links, code, comments and standards; v0.10: rich text descriptions; v0.9.1: light/dark theme menu on @name; v0.9: navigation in foldable groups; v0.8.1: topics are called domains in the UI; v0.8: weekly digest; v0.7.1: retry the items that failed when a meeting was saved; v0.7: add items to a saved meeting; v0.6.1: fixes from the first real-GitLab run; v0.6, 2026-12-04: component updates: version grid and update campaigns checked against the code; v0.5: decentral and cross-cutting topics, team × topic matrix, campaigns; v0.4.3: Mermaid diagrams are drawn in the page; v0.4.2: Quick add and the nudge message use the editor; v0.4.1: browser tests with Playwright; v0.4: full-screen editors built on GitLab Everything's Markdown editor, read-only quick look; see §15 Changelog). This document describes **what exists today**. §12 lists known gaps and §13 a prioritized enhancement backlog.
> Keep this file current: any change to behaviour, data contracts or architecture must update the matching section in the same change.

---

## 1. Purpose

Marco is a software architect who has many meetings where decisions are made. Each meeting leaves "loose ends" that must be followed up:

1. **Actions**: something assigned to him or to someone else, which he must chase.
2. **Decisions**: something agreed, which must stay findable later ("when did we decide X, and why?").
3. **Standards**: a rule that is written up as a document, reviewed, published to a wiki, versioned, and optionally **adopted by teams** (crews), each with a responsible person and a deadline.

Arch is a capture-and-follow-up tool on top of **GitLab**, which the organisation already uses. GitLab issues are the system of record. The app adds:

- fast capture of meeting notes, with inline syntax that turns lines into issues
- views organised around *following up* (overdue, waiting on others, per person) rather than around projects
- **meeting preparation**: an agenda gathered from earlier sessions and the attendees' open items, which becomes the meeting's notes and updates those items in place
- standards as versioned documents: proposed in merge requests, mirrored to a wiki, grouped by category, and optionally adopted team by team. The document and its adoption are independent

### Name & identity

**Arch** draws on architecture and on structural support. An arch only stands because each wedge stone (voussoir) leans on its neighbours and the keystone locks them together. Decisions, actions and standards are the stones; following up is what keeps the structure standing.

- **Mark:** a Roman arch with nine voussoirs on two piers and a plinth. The keystone is raised slightly and drawn in the accent colour; the other stones use `currentColor`.
  - `public/arch.svg` is the favicon: light stones on a dark rounded square.
  - `src/components/ArchMark.tsx` holds the same geometry as an inline component, used in the nav brand and the setup screen.
  - The geometry was generated (springing centre (32, 32.5), radii 12.5/23.5, 1.1° joints). If you change it, regenerate both files from the same numbers.
- **History:** the app was first called *Loose Ends*. Browser storage is migrated from the old keys (§9). GitLab data never contained the app's name, except in label descriptions, which are cosmetic.

### Non-goals (deliberate)

- No backend or database of its own. Nothing is stored outside GitLab except browser-local settings and drafts.
- Not a general project-management tool. Issues are deliberately flat. Boards, milestones and epics are left to GitLab itself.
- No UI component library. The app uses its own small components; this matches Marco's other portal, "GitLab Everything".

---

## 2. Architecture

```
┌──────────────────────────── Browser (SPA, Vite + React 18 + TS) ───────────────────────────┐
│  components/*  (views, quick look, full-screen editors) ── editor/* (CodeMirror, Markdown)│
│        │  React context `AppCtx` (components/ctx.tsx)                                      │
│        ▼                                                                                   │
│  lib/service.ts  ── use cases (capture meeting, updates, nudge); svc.std = standards      │
│        │             uses lib/parser.ts, lib/model.ts, lib/dates.ts                        │
│        ▼                                                                                   │
│  lib/gitlab.ts   ── thin REST v4 client, injectable `fetch`                                │
│        │                                   ▲                                               │
│        ▼                                   │ demo mode / tests                             │
│  window.fetch → GitLab API      lib/demo.ts (in-memory fake GitLab implementing the same   │
│  (PRIVATE-TOKEN header, CORS)   endpoints, returns real `Response` objects)                │
└────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Browser-only.** Calls go directly to `${baseUrl}/api/v4` with header `PRIVATE-TOKEN`. GitLab allows cross-origin API calls with token auth by default.
- **Dependency rule:** `components → (editor, service) → (parser, model, dates, markers, gitlab)`. `lib/*` must not import React or `editor/*`. `parser`, `model`, `dates` and `markers` are pure and synchronous. In `editor/`, `markdown`, `diff`, `tables`, `checks`, `meetingPreview` and `completions` (apart from CodeMirror types) are pure; `setup`, `commands`, `MarkdownEditor` and `parts` need the DOM.
- **Testability:** the `GitLab` class takes a `FetchFn`. Tests and demo mode pass `createFakeGitLab().fetch`. Any new endpoint added to `gitlab.ts` **must** also be implemented in `demo.ts`.

### Tooling

| Command | What |
|---|---|
| `npm run dev` | Vite dev server (http://localhost:5173) |
| `npm test` | Vitest, node environment, `tests/**/*.test.ts` |
| `npm run build` | `tsc -b && vite build` → static `dist/` (relative `base: './'`, so it can be hosted under any path, e.g. GitLab Pages) |
| `npm run test:e2e` | Builds, serves `dist/` with `vite preview` on port 4174 and runs the Playwright browser tests in `e2e/` (§10). Needs `npx playwright install chromium` once, or `ARCH_E2E_CHROME=<path to Chrome>` |
| `npm run build:sync` | Bundles the CI wiki sync into one dependency-free Node script, `dist-sync/sync-standards-wiki.mjs` (§3.5) |

Runtime dependencies: React 18, CodeMirror 6 (`@codemirror/*`, `@lezer/highlight`) for the editors, DOMPurify for rendered Markdown, Mermaid for diagrams, `yaml`, and since v0.10 ProseMirror (`prosemirror-*`) with `markdown-it` for rich text (its own lazy chunk, `RichEditor-*.js`). `vite.config.ts` puts CodeMirror in its own `editor` chunk and React in a `react` chunk.

TypeScript is `strict` with `noUnusedLocals` and `noUnusedParameters`. There is no ESLint config yet, although the source contains a couple of `eslint-disable` comments for future use.

### File map

| Path | Responsibility |
|---|---|
| `src/lib/settings.ts` | `Settings` type, defaults (incl. categories), demo settings, localStorage load/save, `isConfigured`, `wikiTarget`, `categoryLabel`, `migrateLegacyStorage` |
| `scripts/sync-standards-wiki.ts` | Entry point of the CI wiki sync; bundled by `npm run build:sync` (`vite.sync.config.ts`) into `dist-sync/sync-standards-wiki.mjs` |
| `docs/ci/standards-wiki-sync.gitlab-ci.yml` | The CI job to add to the standards repository |
| `src/lib/gitlab.ts` | REST client + GitLab types (`GlIssue`, `GlUser`, `GlNote`, `GlProject`, `GlMergeRequest`), pagination, user lookup cache; `graphql()` (POST `/api/graphql`, v0.19) |
| `src/lib/quarter.ts` | Quarter Planning (v0.23), pure: `quarterPeople` (next increment per person, carry-over, requests, early requests), `handoverCandidates`, the notes (`moveEpicNote`, `handoverNote`), the plan file (`planSnapshot`, `planPath`, `planYaml`) |
| `src/components/Quarter.tsx` | Quarter Planning screen (`QuarterView`, v0.23) |
| `src/lib/absences.ts` | Absences (v0.24), pure: the HR export (`parseCsv`, `usDate`, `readAbsenceCsv`), `mergeAbsences`, working days of an absence (`absenceDays`), the stored file (`parseAbsencesYaml`, `absencesYaml`); `absentDays` and `absencesIn` are in `capacity.ts` |
| `src/components/Absences.tsx` | Import absences panel on Team load and a person's absences (v0.24) |
| `src/lib/capacity.ts` | Capacity planner (v0.19), pure: increments (`incrementOf`, `shiftIncrement`, `incrementDates`, `incrementWindow`), the `capacity:` block (`parseCapacity`, `parseShare`), status (`issueStatus`), load (`personLoad`, `teamLoad`, `daysByTeam`, `loadMarkdown`), scopes (`parseScope`, `scopeKey`, `toggleScope`, `inScope`), the overview (`capacityOverview`, `incrementBars`, `overviewMarkdown`, `overviewSlug`), the GraphQL query and its mapping (`epicsQuery`, `planIssuesFromEpics`) |
| `src/lib/dates.ts` | ISO local-date helpers, `resolveDate` (due-date tokens), `humanDue` |
| `src/lib/parser.ts` | Meeting-notes syntax → new items (`Draft`) and updates (`UpdateDraft`): `parseLine`, `parseUpdate`, `parseMeeting`, `parseNotes`, `updateNote` |
| `src/lib/markers.ts` | Hide the `<!-- fu:… -->` markers while a description is edited and put them back on save (`splitMarkers`, `joinMarkers`); tick a task on the latest text (`toggleTask`) |
| `src/lib/model.ts` | Label constants, `Item` domain type, `toItem` mapping, hidden markers, adoption issue title/description, view predicates, `slugify`, `updateProblem`, `meetingUpdates` |
| `src/lib/standards.ts` | Standard documents (pure, dependency-free): front matter, versions, changelog, paths and wiki slugs, wiki page and index rendering |
| `src/lib/standardsService.ts` | `StandardsService` (`svc.std`): catalog, proposals as merge requests, wiki publishing, history, adoption cycles; `adoptionCycles()` |
| `src/lib/syncWiki.ts` | The optional CI wiki sync as a function (`syncWiki(env)`) |
| `src/lib/digest.ts` | The weekly digest: `buildDigest` (pure) |
| `src/lib/refresh.ts` | Background refresh (§5), pure: `refreshDelay`, `changedSince`, `mergeChanged`, `updatedAgo` |
| `src/lib/prep.ts` | Meeting preparation: series detection, attendee resolution, `buildPrep`, agenda and notes rendering |
| `src/lib/service.ts` | `Service`: all use cases that touch GitLab |
| `src/lib/demo.ts` | Fake GitLab (`createFakeGitLab`, `seedDb`, `resetDemo`) |
| `src/App.tsx` | Shell: settings/connection lifecycle, routing, keyboard (incl. `g` jumps), toasts, `QuickAdd`, context provider |
| `src/components/Requests.tsx` | Capacity planner step 3 (v0.21): Requests (`RequestsView`), the answer box; requests from the request page first, the request page's link (v0.25), assignments without a request folded |
| `request.html`, `src/request/main.tsx` | The request page's entry (v0.25), a second page of the same build (`vite.config.ts` `rollupOptions.input`) |
| `src/request/RequestApp.tsx` | The request page (§8.13): sign-in, the form, *My team's requests* |
| `src/request/config.ts` | The request page's target (build variables `VITE_ARCH_*`, else Arch's settings), its session and draft storage |
| `src/lib/requestService.ts` | `RequestService`: the request page's GitLab use cases (`init`, `list` in one GraphQL request, `send`); `guessTeam` |
| `src/lib/oauth.ts` | Sign in with GitLab: OAuth authorization code with PKCE (`startSignIn`, `finishSignIn`, `refreshToken`, `codeChallenge`, `authorizeUrl`) |
| `src/components/Planning.tsx` | Capacity planner screens (v0.19): Capacity overview (`OverviewView`, v0.20), Team load (`LoadView`), one person's view, Team board (`BoardView`, read-only) |
| `src/components/Nav.tsx` | The navigation: foldable groups (`NAV_GROUPS`, `JUMP_KEYS`), badges, footer with the @name menu (theme, Settings); `MeetingActions`, the top bar's Prepare and + Meeting notes |
| `src/components/ctx.tsx` | `AppCtx` / `useApp()`, `View` union |
| `src/components/Views.tsx` | Focus, Mine, Waiting, Decisions, Meetings |
| `src/components/Standards.tsx` | Standards screen: catalog, detail panel, editor, adoption-cycle form (§8.8) |
| `src/components/Capture.tsx` | Meeting notes, full screen (§8.4); capture-draft storage helpers |
| `src/components/ItemScreen.tsx` | An item, full screen: description editor, comment composer, rail (§8.3b) |
| `src/components/QuickLook.tsx` | Read-only quick look beside the lists (§8.3a) |
| `src/components/StandardEditor.tsx` | A standard, full screen (§8.8) |
| `src/components/editorData.ts` | Hooks that feed the editors: people (attendees first, then project members), unknown-user lookups, completion source and highlighter knowledge |
| `src/components/Prepare.tsx` | Prepare screen (§8.7) |
| `src/components/ItemRow.tsx` | `ItemRow`, `ItemList` (passes the list's IIDs as the quick-look navigation order) |
| `src/editor/markdown.ts` | Markdown → HTML (escape-first GitLab Flavored subset, ported from GitLab Everything), outline, word count |
| `src/editor/setup.ts` | CodeMirror extensions: keys, theme, lint, Arch keyword/mention/reference/due highlighting |
| `src/editor/commands.ts` | Formatting commands, tables, Arch lines (`ACTION @`, `DONE #`, `due:`, `MUST` rules…) |
| `src/editor/completions.ts` | `/` menu, `@` people, `#` items, `!` merge requests, `§` standards, `due:` dates |
| `src/editor/checks.ts` | Markdown checks plus Arch checks for meeting notes and standards |
| `src/editor/meetingPreview.ts` | Preview of meeting notes with Arch lines as cards |
| `src/editor/diff.ts`, `tables.ts` | Line diff (with collapsed unchanged runs) and Markdown table model, from GitLab Everything |
| `src/editor/MarkdownEditor.tsx` | React wrapper around one CodeMirror view |
| `src/editor/LineEditor.tsx` | One-line editor for Quick add: Arch suggestions and highlighting, Enter submits |
| `src/editor/rich/schema.ts` | Rich text: the ProseMirror schema (only what GitLab Markdown can store, plus `md_raw` Markdown blocks) |
| `src/editor/rich/markdown.ts` | Rich text: Markdown → document (markdown-it) and back, keeping untouched blocks byte for byte; house style and escaping (pure) |
| `src/editor/rich/commands.ts` | Rich text: toolbar commands, lists, blocks, the table bar (rows, columns, alignment, move, sort), `normalizeTables` |
| `src/editor/rich/RichEditor.tsx` | Rich text editor component (lazy-loaded): keys, Markdown shortcuts, chips, `/` `@` `#` `due:` suggestions, table bar, link box and popover, callout and code block views (diagrams shown as their drawing, code beside it while editing, live Mermaid), paste |
| `src/lib/topics.ts` | topics.yml (`parseTopicsYaml`), topic labels, the team × topic matrix (`matrixCell`), campaigns (`campaignView`, issue texts), rounds |
| `scripts/seed-test-gitlab.mjs` | Builds a made-up test setup on a real GitLab (GitLab.com Free works): follow-ups and standards projects, topics.yml, team subgroups with build files, and (v0.13.1) a late action and a late Cards issue in a Java campaign so Remind and Nudge show, with Arch's labels in its colours; `--member <username>` adds an existing user to the follow-ups project (Developer) and assigns the late issues to them. Idempotent; `--dry-run`. `npm run seed:test-gitlab -- --group <path> [--member <username>]` |
| `src/lib/components.ts` | Component updates: version comparison, status against a baseline, reading pom.xml and build.gradle(.kts), the baseline in topics.yml, campaign targets and exceptions |
| `src/components/Topics.tsx` | Portfolio, topic page, team matrix, campaign page, new campaign, the item's Domains field (domains are topics in code and data, §8.10) |
| `src/editor/diagrams.ts` | Draws ` ```mermaid ` blocks in `MarkdownView` (Mermaid loaded on first use, sanitised SVG, cache) |
| `src/editor/mermaid.ts` | Diagram templates, diagram type names and Mermaid errors explained (pure) |
| `src/editor/mermaidEdit.ts` | Editing a flowchart, sequence, state, entity relationship or C4 diagram's Mermaid code one line at a time: read boxes, arrows, participants, messages, states, transitions, entities, relationships, C4 elements and relations; rename, shape, add, connect, flip, cardinality, delete (pure) |
| `src/editor/rich/diagramEdit.ts` | Click to edit on the drawing in rich text: what was clicked (`targetOf`), the selection outline and the small bar, wider click areas on arrows |
| `src/editor/uploads.ts` | Project uploads: reading upload links (`uploadRef`), downloading them with the token to blob URLs (`renderUploads`, `uploadUrl`), the upload host the app registers (`setUploadHost`) |
| `src/editor/paste.ts` | Paste or drop files: which files to upload (`filesToUpload`), their names and Markdown, the upload, `alertInline` |
| `src/editor/drawio.ts` | draw.io (diagrams.net) drawings: the embed editor in a full-screen frame, its postMessage protocol, upload of the saved SVG (`editDrawio`) |
| `src/editor/parts.tsx` | Shared editor UI: preferences, toolbar and menus, side-panel tabs, diff view, `MarkdownView` (sanitised), scroll sync, save shortcut, banner |
| `src/editor/drafts.ts` | Per-document drafts in localStorage |
| `src/components/SettingsView.tsx` | Settings form, connection test, demo switch |
| `src/components/ArchMark.tsx` | The app's arch logo as an inline SVG component |
| `public/arch.svg` | Favicon (same geometry as `ArchMark`) |
| `src/components/ui.tsx` | Small presentational pieces (KindTag, Avatar, Due, Progress, Section, Empty) and label text maps |
| `src/lib/theme.ts` | Light/dark choice: `loadTheme`, `setTheme`, `isDark` (stored in `arch.theme.v1`, applied as `data-theme` on `<html>`) |
| `src/styles.css` | All styling. CSS variables, light theme plus dark (`prefers-color-scheme: dark` unless `data-theme='light'`, or `data-theme='dark'`) |
| `tests/core.test.ts` | Unit tests (dates, parser, model) and service tests against the fake GitLab |
| `tests/standards.test.ts` | Document format, versions, wiki rendering; standards service against the fake (proposals, merge, publish, moves, stale changes, cycles, group wiki); CI sync |
| `tests/prep.test.ts` | Update syntax, prep gathering, agenda rendering, applying updates against the fake GitLab |
| `tests/migration.test.ts` | Legacy storage-key migration |
| `tests/theme.test.ts` | Theme choice, `data-theme` and `isDark` |
| `tests/refresh.test.ts` | Background refresh: waits and backoff, `updated_after`, merging changes from the fake (closed, new, label removed, older copy ignored) |
| `e2e/*.e2e.ts`, `e2e/fixtures.ts`, `playwright.config.ts` | Browser tests in demo mode (§10) |
| `.gitlab-ci.yml` | GitLab CI/CD: job `unit` (unit tests, CI sync build) and job `e2e` (browser tests) on merge requests and branch pushes, with JUnit reports shown in the merge request; job `pages` (v0.25) publishes Arch and the request page from the default branch, with the `VITE_ARCH_*` variables |
| `tests/editor.test.ts` | Renderer, diff, tables, checks, markers, meeting preview, completions; task ticking against the fake |
| `tests/mermaid.test.ts` | Mermaid templates, diagram type names, error explanations |
| `tests/mermaidEdit.test.ts` | Flowchart, sequence, state, entity relationship and C4 edits on the Mermaid code |
| `tests/uploads.test.ts` | Uploads against the fake (upload, download, 404), upload links, rendering uploads, the draw.io URL, export and file name, paste/drop (which files, names, Markdown) |
| `tests/rich.test.ts` | Rich text: Markdown round trip, Markdown blocks, callouts and collapsible sections, house style, escaping, edited-block-only rewrites, paste, table bar and list commands |

---

## 3. GitLab data contract (stable; treat as a public API)

Issues (meetings, actions, decisions, adoptions) live in **one GitLab project**, `settings.followupsProject`. Standards live as files in `settings.standardsProject` and are mirrored to a wiki (§3.4). Existing user data depends on these conventions. **Do not rename labels or markers without writing a migration** (see §11).

### 3.1 Labels

| Label | Meaning | Colour |
|---|---|---|
| `fu::meeting` | Meeting record | `#6699cc` |
| `fu::action` | Action / follow-up | `#d9534f` |
| `fu::decision` | Decision record | `#5cb85c` |
| `fu::adoption` | One team adopting one version of one standard | `#8e44ad` |
| `fu::campaign` | A campaign or initiative that every concerned team has to act on (§8.10) | `#c0392b` |
| `fu::campaign-team` | One team's part of a campaign; an **action** for kind resolution | `#e67e22` |
| `topic::<id>` | The item's **lead** topic (one per item; scoped) | `#0e7c86` |
| `topic:<id>` | A **related** topic (any number) | `#8fc9cd` |
| `severity::<critical\|high\|medium\|low>` | Severity of a campaign and its team issues | `#b60205`, `#e4572e`, `#f0ad4e`, `#7a8b99` |

- The `fu::*` labels are created by **Create labels** (the banner). Since v0.13.1 (L26) the domain and severity labels are created as Arch first uses them (`Service.labelsReady`, colours from `model.labelDef`), before the issue gets them; labels that already exist keep their colour (older ones have GitLab's default blue: recolour them in GitLab if you like).
- Scoped labels (`::`) make these mutually exclusive on Premium/Ultimate. On Free they are plain labels; the code never relies on the exclusivity.
- **Kind resolution** (`model.kindOf`) checks labels in priority order meeting > campaign > campaign-team (→ action) > adoption > decision > action. Issues carrying none of these labels are ignored by the app.
- v0.3 removed `fu::standard` and the `fu-std::*` labels (issue-based standards, never used against a real GitLab). Old labels are left alone; issues carrying only them are ignored.
- Topic and severity labels are not in `LABEL_DEFS`: GitLab creates a label the first time an issue gets it. `topics.withTopics` replaces an item's topic labels; `topics.itemTopics` reads them.
- `LABEL_DEFS` in `model.ts` is the single source for label names, colours and descriptions. On connect, `Service.init()` computes `missingLabels`; the UI shows a banner whose button calls `ensureLabels()`.

### 3.2 Hidden markers in issue descriptions

The format is `<!-- fu:<key>=<value> -->`, each on its own line. The value must not contain spaces. Helpers: `getMarker`, `setMarker` (replaces the marker if present, otherwise appends it).

| Key | Value | Set on | Purpose |
|---|---|---|---|
| `meeting` | meeting issue IID | items created from a meeting | Back-link; drives "from meeting #N" and the meeting's Outcomes |
| `newstandard` | URI-encoded standard title | actions created from a `STANDARD:` line | Marks a standard still to be written; "Draft this standard" pre-fills the editor with it |
| `std` | standard id | adoption issues | Which standard |
| `ver` | version, e.g. `2.0` | adoption issues | Which version the team adopts |
| `team` | URI-encoded team name | adoption issues | Which team |
| `outcome` | `superseded` or `dropped` | closed adoption issues | Closed **without** adopting. A closed adoption issue without it counts as adopted (`isAdopted`) |
| `campaign` | campaign issue IID | team issues of a campaign | Which campaign |
| `team` | URI-encoded team name | team issues of a campaign (as on adoption issues) | Which team |
| `outcome` | `not-affected` | closed team issues of a campaign | The campaign didn't concern the team; closed without it = fixed |
| `severity` | `critical` … `low` | campaign issues | Severity (also a label) |
| `link` | URI-encoded URL | campaign issues | Reference link (advisory, ADR, announcement); also shown as `**Reference:**` in the text |
| `check` | `<java\|spring-boot\|tomcat>:<minimum>`, e.g. `spring-boot:3.5` | update campaign issues | What every component has to meet (§8.11) |
| `components` | URI-encoded, comma-separated project paths | team issues of an update campaign | The team's components in the campaign |
| `exceptions` | URI-encoded `path@YYYY-MM-DD,…` | team issues of an update campaign | Components allowed to stay below the target until the date |

Items created from a meeting also get a human-readable first line, `From meeting #N`, and a GitLab issue link (`POST /issues/:iid/links`, `link_type: relates_to`; failures are silently ignored).

### 3.3 Issue shapes per kind

**Meeting** (`fu::meeting`, created and then **closed**)
- Title: `<meeting title> (<YYYY-MM-DD>)`
- Description:
  ```
  **Date:** 2026-11-18  
  **Attendees:** Anna, Jonas        (line omitted when empty)

  ## Notes

  <raw notes exactly as typed>

  ## Outcomes
  ### Decisions
  - #17 Adopt OpenTelemetry
  ### Actions
  - #18 Confirm budget for the POC
  - #20 Write standard: Trace context propagation headers
  ### Updated
  - #7 Share load-test results — done
  - #10 Review the migration plan — follow-up → 2026-11-28
  ```
  Each `### ...` sub-section appears only if non-empty. `## Outcomes` is appended in a second `PUT`, together with `state_event: close`, after all items are created and all updates applied.
  - `### Updated` lines have the fixed shape `- #<iid> <title> — <summary>`. `model.meetingUpdates()` reads them back for the meeting's quick look and full screen, so **treat this shape as part of the data contract**.
  - Summaries: `done`, `dropped`, `updated`, `updated, follow-up → <date>`, `follow-up → <date>`, `adopted`, each optionally followed by ` · → @<user>` when reassigned.
- The meeting is linked (`relates_to`) to every item it created **and** every item it updated.

**Comments written by updates** (on the updated issue; `#M` is the meeting, omitted for quick-add updates):

| Op | Comment |
|---|---|
| done | `✅ Done in #M[: note]` |
| drop | `🚫 Dropped in #M[: note]` |
| push | `⏭️ Follow-up moved to <date> in #M[: note]` |
| note | `📝 Update in #M: <note>` (no comment if only the date or assignee changed) |
| adopted | `✅ Adopted in #M[: note]` |

**Action** (`fu::action`)
- Exactly one assignee: the resolved `@user`, or the current user.
- `due_date` = follow-up date (explicit `due:`, or `today + settings.defaultFollowUpDays`).
- Description: `From meeting #N` + indented details + `meeting` marker; or just the details for quick-add items.
- Open = still to follow up; closed = done.

**Decision** (`fu::decision`)
- Created, then immediately closed by a second `PUT` (`state_event: close`). A decision is a record, not a task.
- No assignee and no due date.
- Closed decisions are still loaded (§5) and are never shown struck through.

**Standard to write** (an action from a `STANDARD:` line)
- `fu::action`, title `Write standard: <title>`, the `newstandard` marker, assignee and follow-up as for any action.
- The quick look and the item page offer "Draft this standard →", which opens the standards editor pre-filled (title, and the details as context). Opening the merge request comments the MR link on this action. The action is closed by hand.

**Adoption** (`fu::adoption`): one team adopting one version of one standard (§3.4)
- Title `Adopt "<standard title>" v<version> — <team>`; assignee = the team's responsible person; `due_date` = the adoption deadline.
- Description (`model.adoptionDescription`):
  ```
  **Standard:** [API error format v1.1](<wiki url>) · API
  **Team:** Payments (@platform/crew-payments)
  **Responsible:** @priya.nair · **Adopt by:** 2026-12-31

  ### What changed since your last adopted version      (or "### What to adopt" + "The whole standard…")
  - **1.1** (2026-11-15): Clarified that validation errors list fields in `errors[]`

  Close this issue once the team has adopted this version. …
  <!-- fu:std=api-error-format -->
  <!-- fu:ver=1.1 -->
  <!-- fu:team=Payments -->
  ```
- Open = adopting; closed = adopted, unless the `outcome` marker says `superseded` (a newer cycle replaced it) or `dropped` (`DROP #id`).
- It behaves like an action everywhere (Focus, My actions, Waiting on others, nudge, Prepare), with "Mark adopted" instead of "Mark done".

### 3.4 Standards: documents, wiki and adoption

Standards have three independent parts. Only the first is required.

**1. The document: a file in the standards repository** (`settings.standardsProject`, default branch = the published truth)
- Path `<standardsFolder>/<category>/<id>.md`, e.g. `standards/api/api-error-format.md`. The category is the folder; `id` is the slug of the title at creation and never changes.
- Front matter (a small YAML subset; `standards.parseFrontMatter`) followed by the body and a changelog:
  ```
  ---
  id: api-error-format
  title: "API error format (RFC 7807)"
  category: api
  tags: [rest, errors]
  version: 1.1
  status: active                  (or deprecated)
  owner: marco
  updated: 2026-11-15
  ---

  # API error format (RFC 7807)
  …body…

  ## Changelog

  | Version | Date | Change |
  |---|---|---|
  | 1.1 | 2026-11-15 | Clarified that validation errors list fields in `errors[]` |
  | 1.0 | 2026-10-16 | Initial version |
  ```
- **Versions** are `major.minor`. Minor = clarifications teams don't have to act on; major = a change teams must adopt. Each version adds one changelog row (newest first; `|` escaped). Git keeps the exact text of every version; `svc.std.history()` lists the file's commits.
- Parsing is lenient: a file without front matter gets its id and category from its path, version 1.0 and status active.

**2. Changes: merge requests** (`proposeNew`, `proposeChange`)
- Every new standard and every change is a branch `standard/<id>-<major>-<minor>-<base36 time>` with one commit (`create`, `update`, or `move` when the category changes) and a merge request into the default branch. Its description ends with `<!-- arch:proposal id=<id> version=<v> kind=new|change -->`, which is how Arch finds open proposals.
- `proposeChange` re-reads the file from the default branch first and refuses if its version differs from the one being edited ("changed to vX since you opened it").
- Arch never merges; people review and merge in GitLab.

**3. The wiki mirror** (`publish`; optional CI job, §3.5)
- Target: `wikiTarget(settings)` = the project wiki of `wikiPath` or the standards project (all tiers), or a group wiki (`wikiKind: 'group'`, Premium/Ultimate).
- One page per standard at slug `<wikiPrefix>/<category>/<id>` (created with that slug as its title; front matter `title:` gives the display title on GitLab 17.2+), rendered by `renderWikiPage`: an `<!-- arch:standard id=<id> version=<v> -->` marker, a metadata table, a note that the page is overwritten and changes go through merge requests, the body and the changelog.
- An index page at slug `<wikiPrefix>`: one table per category (`renderWikiIndex`), regenerated on every publish.
- **Arch tells that the wiki is behind** by comparing the marker's version with the file's. It never publishes silently: the Standards screen shows a banner and buttons. A category move deletes the page under the old slug.
- GitLab's wiki API cannot list a page's history, which is why versions live in the file and its git history, not in the wiki.

**4. Adoption cycles (optional)** (`startCycle`)
- For the current version, the user picks teams (from `settings.crews`), a responsible person per team (default: the team's `lead`) and a deadline (default `today + adoptionDays`). Arch creates one adoption issue per team (§3.3).
- "What changed" lists the changelog entries newer than the team's last **adopted** version, up to this one; a team that never adopted gets "the whole standard".
- A team that already has an open issue for this version is skipped and reported. With "supersede" (default on), open issues of the same team for older versions get a comment `⏭️ Superseded by v<v>: #<new>` and are closed with `outcome=superseded`.
- Arch suggests a cycle (button highlighted, hint) when there is none yet, or when the current version is a major step from the latest cycle's version. It never starts one by itself.

### 3.5 Optional CI wiki sync

`docs/ci/standards-wiki-sync.gitlab-ci.yml` + `dist-sync/sync-standards-wiki.mjs` (Node 18+, no dependencies), added to the **standards** repository:
- Runs on pushes to the default branch that touch `standards/**/*.md`, or manually (`ARCH_FORCE=1` republishes everything).
- Same code as the app (`syncWiki` → `StandardsService.loadCatalog`, `publish`, `prune`): publishes standards whose wiki version differs, regenerates the index, and deletes mirrored pages whose standard no longer exists.
- Needs `ARCH_WIKI_TOKEN`: a project or group access token with `api` scope and at least Developer on the wiki's owner (the CI job token cannot write wikis). Other variables: `ARCH_STANDARDS_FOLDER`, `ARCH_WIKI_KIND`, `ARCH_WIKI_PATH`, `ARCH_WIKI_PREFIX`, `ARCH_CATEGORIES` (`key=Label,…`).
- With the job installed the wiki is current after every merge, and Arch shows nothing to publish.

### 3.6 Read from the teams' groups: the capacity planner (v0.19)

The planner only **reads**, and only what the company's teams already keep in GitLab (Premium or Ultimate: epics, weight, several assignees). It writes nothing to the teams' groups. Conventions (they are the teams', not Arch's; Arch must keep reading them as they are):
- Each team's group has its **epics** at its root; the scoped label **`Increment::YYQn`** (e.g. `Increment::27Q2`) on an epic says which quarter its work is planned in. Increments are calendar quarters. The epic's milestone is the *release* and is not used.
- Work is the epic's **child issues** (in the team's `Commons` subgroup), assigned to people. An issue counts for a tracked person when they are **one of its assignees**; when several tracked people share one issue, its weight is split equally.
- **Weight** = effort in man-days; an issue without weight is shown as *unsized* and counts 0.
- **Status**, from what every team shares: closed with `status::Done` = *done*; closed without it = *dropped* (not counted as booked, the days are freed); open with `status::In Progress` = *in progress*; anything else (each team's own steps) = *not started*.
- The architecture team's **own group** (`capacity.group`) works the same way; its epics are *our initiatives*. Their **health status** (On track, Needs attention, At risk; a GitLab Ultimate field, empty otherwise) shows on the overview.
- **Answers to requests (v0.21), the only write to the teams' groups:** on a team's issue (under one of its epics, assigned to one of us) Arch sets one scoped label, `arch::accepted`, `arch::planning` or `arch::declined` (`PUT …/issues/:iid` with `add_labels` and `remove_labels`; GitLab creates the label in the project if it's missing), and posts the message as a comment that starts with `<!-- arch:request=<answer> -->`. A decline's comment ends with `/unassign @user` quick actions for our people on it, so they leave the issue (and the plan). The label is per issue: it answers for every tracked person on it. Answering needs at least the Planner or Reporter role in the team's project.
- **Quarter Planning writes (v0.23):** *move one of our epics* to another increment = a comment on the epic, through GraphQL `createNote(noteableId: <epic's work item id>)`, ending with the quick action `/label ~"Increment::27Q2"` (the scoped label replaces the old one) and starting with `<!-- arch:planning=move -->`; Arch then reads the epic's labels back (`workItem(id)`) and says so when GitLab didn't apply it (the label must exist in the group or a parent). Only our own epics (`capacity.group`) are moved; a team's epic is the team's. *Hand over* = a comment on the issue (`<!-- arch:planning=handover -->`, `/assign @to`, `/unassign @from`). *Set weight* = `PUT …/issues/:iid` with `weight`. *Commit* = `plans/<year>.yml` in the follow-ups project through a merge request (branch `arch/plan-<inc>`; while it is open, committing again updates it): per increment `committed`, `available`, `planned`, `people` (`<username>: { available, own, teams, carry, planned }`) and `epics` (`title`, `team` or `ours`, `days`, `url`); other increments and comments in the file are kept. The epics query also reads each epic's work item `id` for this.
- **Absences (v0.24):** `plans/absences.yml` in the follow-ups project, read on the default branch with the plan (failsafe schema, never throws; problems shown with the plan's): `imported: <date>` and `absences:`, each `{ user, type, start, end, half, comment }` (dates YYYY-MM-DD; `half: start | end | both`; type, half and comment optional). Arch writes it after an import as a commit on the default branch; when GitLab refuses that (protected branch: 403 or 400) through a merge request on `arch/absences` (updated while it is open), and the absences count once it is merged. An absence takes its working days (Monday to Friday; a half start or end day 0.5; public holidays not known) in each increment it touches off the person's days, at most all of them; the reserve is then taken from what is left: `available = (days − absent) × (1 − reserve)`.
- **Capacity requests (v0.25; early requests since v0.22), in the follow-ups project:** the one channel for asking us for capacity. The request page (§8.13) writes an issue whose description starts with **`<!-- arch:capacity-request -->`**, labelled **`capacity-request`** (GitLab drops the label when the person has only the Guest role, so Arch knows a request by the label **or** the marker: `isCapacityRequest`). Then the lines Arch reads, before `## What you need`: `Team:`, `Quarter:` (or `Increment:`, `YYQn`), `Days:`, `Who:` (domain names or ids from topics.yml, `@username`s, separated by commas or "and"), `Link:`, and since v0.25 `Needed by:` (YYYY-MM-DD) and `Priority:` (`Nice to have`, `Important`, `Blocking`); the request page writes only these (`requestDescription`), as a list with bold names (`- **Team:** Cards`) so GitLab shows one per line. Bold names and list bullets are allowed, values in brackets are placeholders of the old template and count as empty (`parseEarlyForm`, which reports what's missing or not understood). Issues written from the v0.22 template (`.gitlab/issue_templates/Capacity request.md`) keep working; Arch no longer proposes the template (retired in v0.25). These issues come with the open issues `loadItems` already reads (no extra request) and background refresh keeps them current; they are not items. Requests shows ⚠ when the author isn't one of the team's requesters in topics.yml (`requesterProblem`, v0.25.1), since anyone who can see the project can open an issue. Answers: the `arch::` labels and the comment marker; a decline also closes the issue; **Close** (on an accepted one) comments and closes it. The request page reads the answer back: the latest comment starting with `<!-- arch:request=… -->`, without the marker and `/assign` lines (`requestReply`). **Read (v0.25):** one GraphQL request, `project(fullPath) { labelled: issues(labelName: ["capacity-request"]) … mine: issues(authorUsername: $me) … }` (100 newest each, with `notes(first: 50)`), `REQUESTS_QUERY`.
- **The one write to our own group (v0.20):** *Publish to wiki* on the Capacity overview writes the page `capacity/<scope>` (e.g. `capacity/27Q1`, `capacity/26Q4-27Q1`, `capacity/now`) to the **group wiki of `capacity.group`** (group wikis need Premium), starting with `<!-- arch:capacity -->`; publishing again replaces it (`GET` the page, then `PUT`, or `POST` when it's new), so the wiki history keeps each version. Nothing is written to the teams' groups.

**Token and paths (v0.19.1):** GraphQL gets the token in the `PRIVATE-TOKEN` header, like the REST calls (an `Authorization` header can be dropped by company proxies, and GraphQL then answers as nobody: private groups come back as `null` with no error). The query also asks for `currentUser`, so Arch can tell "not signed in" from "no such group"; when a group is missing it checks `GET /groups/:path` and says which it is. Group paths in topics.yml (`capacity.group`, `teams[].group`) are normalised (`normalizeGroupPath`): a pasted group URL, a leading `groups/`, `@` or slashes all become `acme/architecture`.

**API** (GraphQL work items, the epic REST and GraphQL APIs being removed in GitLab 19): one request per group, `group(fullPath) { iN: workItems(types: [EPIC], labelName: ["Increment::…"], first: 50) { … hierarchy children (first: 100) with assignees, weight, labels, state, namespace; the epic's health status } }`, with an aliased field per increment, four groups at a time. If GitLab refuses the combined query as too complex, the group is read one increment per request; extra pages of epics are read per increment. A group that can't be read is reported and the others still show. Results are kept per increment until ↻ (`Service.clearPlan`); the background refresh doesn't read the plan.

---

## 4. Domain model (`lib/model.ts`)

```ts
type Kind = 'action' | 'decision' | 'meeting' | 'adoption';

interface Item {
  iid; projectId; kind; title; description /* raw, with markers */;
  open: boolean;              // state === 'opened'
  assignee?: GlUser;          // FIRST assignee only
  author: GlUser;
  due?: string;               // 'YYYY-MM-DD'
  labels; webUrl; createdAt; updatedAt; closedAt?; notesCount;
  meetingIid?: number;        // from marker
  adoption?: { std; version; team; outcome?: 'superseded' | 'dropped' };   // adoption issues
  newStandard?: boolean;      // action created from a STANDARD: line
}

// lib/standards.ts
interface StandardMeta { id; title; category; tags: string[]; version /* "1.2" */; status: 'active' | 'deprecated'; owner?; updated? }
interface StandardDoc { meta: StandardMeta; body: string; changelog: { version; date; change }[] /* newest first */ }

// lib/standardsService.ts
interface StandardEntry { doc; path; wikiSlug; wikiUrl; sourceUrl; historyUrl; wikiVersion? /* undefined = not on the wiki */; proposals: Proposal[] }
interface Catalog { project; entries: StandardEntry[]; newProposals: Proposal[]; wikiError?; loadedAt }
```

Standards are not issues: the catalog is loaded on demand (Standards screen) from the repository tree, each file's raw content (6 at a time), the wiki page list (`with_content=1`, one call) and the open merge requests. It is cached in `App` until reloaded.

### View predicates (single source of truth; reuse them, don't re-implement)

| Predicate | Rule |
|---|---|
| `isTrackable(it)` | `open && kind ∈ {action, adoption}` |
| `isAdopted(it)` | adoption issue, closed, and no `outcome` marker |
| `isMine(it, me)` | assignee is me; or there is no assignee and I am the author |
| `isWaiting(it, me)` | there is an assignee and it isn't me |
| `isOverdue(it, today)` | `due < today` |
| `isDueSoon(it, today, days=7)` | `today ≤ due ≤ today+days` |
| `byDue` | ascending due date, undated last, then by IID |

---

## 5. Loading strategy (`Service.loadItems`)

Four requests run in parallel. Results are de-duplicated by IID, and issues without a `fu::` kind label are dropped.

1. `state=opened` (everything open)
2. `state=closed&updated_after=<today-90d>` (recently closed, for context and reopening)
3. `state=all&labels=fu::decision` (the full decision log)
4. `state=all&labels=fu::meeting` (the full meeting list)

Pagination uses `per_page=100` and follows `x-next-page`. If that header isn't exposed and a page is full, the client tries the next page anyway. There is a hard guard of 50 pages per call.

All state is held in memory in `App` (`items: Item[]`). Mutations return the updated `Item` and are merged with `upsert`. A full refresh happens on connect, through the ↻ button, and after a meeting capture.

**Background refresh (v0.17, `lib/refresh.ts`, pure; scheduling in `App.tsx`).** While the tab is visible, Arch checks GitLab every `refreshMinutes` (Settings, default 5; 0 = off):
- A normal check is one request, `Service.changedIssues(since)`: `state=all&updated_after=<last check − 2 min>` (the overlap covers clock differences). `mergeChanged` puts each changed issue into the list: a closed one stays as closed, a new one is added, one that lost its `fu::` kind label is removed, and a copy older than the one already loaded (a save that finished while the check ran) is ignored.
- When the last full load is 30 minutes old (`FULL_RELOAD_MS`), the check is a full reload instead (the four queries above and topics.yml), which also catches deleted issues. Its result is dropped if a save or ↻ changed the list while it ran (a write counter), and the next check tries again.
- Coming back to the tab (`visibilitychange`, window `focus`) checks at once if the last check is a minute old or more (`ON_RETURN_MS`). A hidden tab makes no requests.
- No check starts while another one or any `run()` operation is busy.
- After a failure the next wait doubles, up to 30 minutes (`refreshDelay`); the top bar says **Couldn't refresh** (no toast). The next success or ↻ clears it.
- Only `items` (and topics) change: editors keep their own text and drafts, and the description's conflict check still guards a save over someone else's change. The standards catalog and the component reading are not refreshed in the background.

---

## 6. Capture syntax (`lib/parser.ts`)

### 6.1 Item lines

The regex (case-insensitive) accepts an optional list prefix (`- `, `* `, `+ `, `1. `, `1) `), an optional checkbox (`[ ]`, `[x]`), then a keyword:

| Keywords | Type |
|---|---|
| `ACTION`, `AI`, `TODO`, `ASK` | action |
| `DECISION`, `DECIDED`, `DEC` | decision |
| `STANDARD`, `STD` | a standard **to write**: an action `Write standard: <title>` (§3.3) |

After the keyword come an optional `@user`, an optional separator (`:`, `-`, `–`), and then the text.

**False-positive guard:**
- A keyword written in lowercase or mixed case counts only if it is directly followed by `:`, `@`, `-` or `–`. So "Decision makers were absent" and "Ask around" are ignored.
- `AI` (any case) requires `:` or `@`, so "AI strategy…" is ignored.

**Assignee resolution:**
1. An `@user` right after the keyword (`ACTION @bob: …`) is the assignee.
2. Otherwise a leading `@user` in the text is the assignee and is stripped from the title (`ACTION: @bob migrate X`).
3. Otherwise the first `@mention` anywhere in the text is the assignee, and the text is kept (`ask: check with @bob`).
4. `@me` or your own username → `undefined`, meaning "me".
5. Decisions never get an assignee; mentions stay in the title.

**Due dates:** `(due|by|fu):<token>` anywhere in the text. If the token resolves, it is removed from the title. If it doesn't resolve, the text is left untouched and no date is set. Actions without a date get `today + defaultFollowUpDays`. Standards and decisions do not.

**Title:** whitespace is collapsed, trailing `:;,-` is stripped, and the first letter is capitalised. An empty title means the line is not an item.

### 6.2 Details

In `parseNotes`, lines indented by ≥2 spaces or a tab that **directly follow** an item line (or its previous detail lines) become that item's `details`. List markers are normalised to `- `. Any non-empty, non-indented, non-item line ends the item's details block. Blank lines do not end it.

### 6.3 Due-date tokens (`dates.resolveDate`, relative to `today`)

| Token | Result |
|---|---|
| `2026-12-15` | ISO date |
| `15.12.2026`, `15.12.26` | Swiss/European day.month.year |
| `15.12`, `15.12.` | That day; rolls to next year if already past |
| `today`, `tod` | today |
| `tomorrow`, `tmr`, `tom` | +1 day |
| `3d`, `+3d` / `2w`, `+2w` | +N days / weeks |
| `mon` … `sun`, full names | **next** occurrence, always in the future (same weekday → +7) |
| `eow` | this week's Friday (a Saturday rolls to next Friday) |
| `nw`, `nextweek` | next Monday |
| `eom` | last day of the month |

All dates are **local calendar dates** formatted `YYYY-MM-DD`, which is what GitLab's `due_date` expects.

---

### 6.4 Updating existing items (`parseUpdate`, `parseMeeting`)

Besides creating items, notes (and Quick add) can update existing ones by issue number. Update lines are checked **before** item lines, and an update line ends the previous item's details block.

| Line | Op | Effect |
|---|---|---|
| `- [x] #7 …` (ticked checkbox before `#iid`) | done | Close |
| `DONE #7`, `CLOSED #7` | done | Close |
| `DROP #7`, `DROPPED #7` | drop | Close, recorded as dropped |
| `UPDATE #7: text`, `UPD`, `NOTE` | note | Comment; optional `due:` and reassignment |
| `PUSH #7 due:fri`, `MOVE`, `SNOOZE` | push | Set the follow-up date; with no `due:`, `today + defaultFollowUpDays` (fallback 7) |
| `ADOPTED #14[: note]` | adopted | Close an **adoption issue** as adopted (other kinds: use DONE) |

- Any case is accepted; the keyword may be followed by `:`. The optional list and checkbox prefixes of §6.1 are allowed, so `- [ ] PUSH #9` works.
- `@user` written **directly after** `#iid` reassigns the item (`UPDATE #7 @anna: she takes it`). `@me` or your own username means you. Mentions elsewhere in the text are only text.
- `due:<token>` anywhere in the line sets the follow-up date (§6.3).
- **Note text** (`updateNote(text, title)`): the remaining text, after removing a leading copy of the issue's own title, an agenda annotation in parentheses `(…)`, and leading `:`/`—`/`-`. So prefixing an untouched agenda line (`DONE #7 Share load-test results (jonas.weber, 2d overdue)`) adds no comment text, while `…: shared on the wiki` does.
- Untouched agenda lines (`- [ ] #7 Title (…)`, `- #14 Title (…)`) are not updates and not items. A bare `#7 was discussed` is plain text.

**Validation** (`model.updateProblem`, using the loaded items; shown in the capture preview and Quick add):

| Case | Level |
|---|---|
| Item not loaded (e.g. closed > 90 days ago) | warn; looked up in GitLab when applied |
| Target is a meeting; `adopted` on anything but an adoption issue; `note` with nothing to change | err; skipped unless the user ticks it explicitly |
| `done`/`drop` on an already closed item | warn |

`Service.applyUpdate` re-validates against GitLab and throws the same errors, so a forced update fails per item and is reported like any other capture error.

## 7. Use cases (`lib/service.ts`)

| Method | Behaviour |
|---|---|
| `init()` | `GET /user` and `GET /projects/:followups`; computes `missingLabels` |
| `ensureLabels()` | Creates the missing labels from `LABEL_DEFS` |
| `loadItems()` | §5 |
| `createItem(draft, meetingIid?, topics?, warn?)` | §3.3 per kind. Resolves `@username` via `GET /users?username=` (cached); an unknown user throws `GitLab user @x not found`. GitLab silently drops an assignee who isn't a project member, so membership is checked (`GET /projects/:id/members/all?query=`): a non-member owner gets the item assigned to you, `**Owner:** @x (not a member…)` at the top of the description, and a warning (`warn`, shown as a toast after Capture and Quick add). `assign` and an `UPDATE … @x` refuse a non-member with that reason. `captureMeeting` returns `warnings` next to `errors` |
| `loadPeople()` | The people list: `GET /projects/:id/members/all` (all pages) and, for everyone topics.yml names who isn't a member, `GET /users?username=` (cached); an unknown username is left out. Never throws |
| `addToMeeting(meeting, notes, drafts, updates, today, onProgress?)` | For a meeting already saved: creates the items and applies the updates linked to it (as `captureMeeting`, with its lead topic), then re-reads the description and writes it back through `addToMeetingDescription` (`model.ts`, pure): the typed lines as `### Added <date>` at the end of the Notes, and each outcome line appended to its `### Decisions` / `### Actions` / `### Updated` list (created when missing). The meeting stays closed. Returns `{ meeting, created, updated, errors, warnings }` |
| `captureMeeting(input, drafts, onProgress?, updates = [])` | Creates the meeting issue, then each new item and then each update **sequentially**; collects per-item errors **without aborting**; appends Outcomes (including `### Updated`) and closes the meeting. Returns `{ meetingIid, created, updated: {iid, title, summary}[], errors }` |
| `applyUpdate(update, meetingIid?)` | `GET` the issue, validate (§6.4), one `PUT` for state/due/assignee (a `drop` on an adoption issue also sets `outcome=dropped`), then the comment, then link it to the meeting. Returns `{ item, summary }` |
| `postAgenda(meetingIid, markdown)` | Adds the agenda as a comment on a meeting issue (used for "Post on last session") |
| `close / reopen / setDue / assign / rename` | Single `PUT`; return the mapped `Item` |
| `addNote / notes` | Issue notes; the UI hides `system` notes |
| `nudge(item, msg, pushDays=3)` | Posts `@assignee <msg>` (GitLab notifies them) and sets `due = today + pushDays` |

**Standards** (`svc.std`, `lib/standardsService.ts`; §3.4):

| Method | Behaviour |
|---|---|
| `loadCatalog()` | Repository tree of the standards folder (404 = empty), raw files, wiki pages with content (a failure sets `wikiError` instead of failing), open merge requests with the proposal marker |
| `proposeNew(catalog, {title, category, tags, owner?, body, note?}, fromIssueIid?)` | Refuses an id that exists or is proposed. Version 1.0, changelog "Initial version" (or the note). Comments the MR link on the "Write standard" action when given |
| `proposeChange(catalog, entry, {kind, note, body, meta})` | Note required. Stale-version guard. Bumps the version, adds the changelog row, moves the file if the category changed |
| `publish(catalog, entries)` | Creates or updates each wiki page, deletes the page under an old category slug, regenerates the index |
| `prune(catalog)` | Deletes mirrored pages whose standard no longer exists (used by the CI sync) |
| `history(catalog, entry)` / `versionAt(catalog, entry, sha)` | Commits that touched the file; the file at a commit |
| `startCycle(entry, teams, items, {supersede, meetingIid?})` | §3.4 point 4. Returns `{ created, errors }`; one team failing (unknown user, already open) doesn't stop the others |
| `adoptionCycles(items, stdId)` | Adoption issues grouped by version, newest first, with `adopted` and `active` (not superseded or dropped) counts |

---

## 8. UI specification

### 8.1 Shell (`App.tsx`)

- **Connection lifecycle:**
  - Settings are loaded from localStorage.
  - If they are configured, a `Service` is built. In demo mode it is backed by `createFakeGitLab(undefined, persist=true)`.
  - Then `init()` and `loadItems()` run.
  - Status moves `idle → loading → ready | error`. On error, or when settings are missing, the setup screen is shown.
- **Routing:** location hash `#/<view>`, where `View = focus | mine | waiting | decisions | standards | meetings | capture | settings`, plus `#/item/<iid>` for an item full screen (deep-linkable; the view underneath stays what it was, so browser Back returns to the list). Settings render in the setup layout, not the shell.
- **Nav** (`components/Nav.tsx`): the logo, then the groups (`NAV_GROUPS`): **Follow-up** (Focus, My actions, Waiting on others), **Meetings** (Meetings, Decision log, Weekly digest), **Domains** (Portfolio followed by my domains, Team matrix, Standards) and, since v0.19, **Planning** (Overview since v0.20, Team load, Team board, Requests since v0.21, Quarter planning since v0.23; §8.12). Portfolio and my domains show when topics.yml has topics or is missing, Team matrix when it lists teams, Planning when it has a `capacity:` block (a group with no entries is left out); Standards always. A group header folds and unfolds the group; folded groups are kept in `arch.nav.v1`, and a folded group shows the sum of its accent badges. Badges: Focus = overdue + due today (accent); Mine; Waiting; Standards = open adoption issues; each of my domains = overdue items (`topics.topicOverdue`, accent); Team matrix = teams with a late cell (`topics.teamsLate`, accent). The domain badges need the standards catalog (adoption issues count through their standard's category), so the nav loads it on connect when a standards repository is set. **Standards** always opens the catalog (it resets any preset). The footer is `@me` and the project path, one button (`#nav-me`) that opens a small menu above it: a **Theme** switch (System, Light, Dark; see §8.6) and **Settings** (`#nav-settings`). The menu closes on Escape, a click outside, or choosing Settings; picking a theme keeps it open. Hovering an entry shows its jump keys.
- **Top bar:** view title, **Quick add**, *Updated N min ago* (`#refresh-state`; *Couldn't refresh* after a failed background check, the load time as its tooltip), refresh button and busy spinner, then a thin divider and the meeting actions (`MeetingActions` in `Nav.tsx`, since v0.18; option A of `meeting-actions-mockups.*`): **✎ Prepare** (`#top-prepare`, outlined, always an empty Prepare screen) and **+ Meeting notes** (`#top-notes`, accent, Capture) in the corner. Each shows its key (`p`, `n`; hidden below 1100 px wide) and is pressed (`aria-pressed`) while its screen is open. Quick add shrinks to make room. The missing-labels banner appears under it.
- **Quick add:** the same syntax as one line. An update line (`parseUpdate`, §6.4) is tried first. It is applied with no meeting reference after validation, and a toast shows its summary. Otherwise `parseLine` runs; if the text doesn't parse, it is retried as `TODO: <text>`, so any text becomes an action for me. A preview pops up under the input, and flags an `@user` GitLab doesn't know. Enter applies or creates and opens the item (or accepts the open suggestion); Esc closes the suggestions, then clears. The field is the one-line editor (`editor/LineEditor.tsx`, §8.9): the meeting-notes suggestions (`/` lines, `@` people, `#` items, `due:` dates) and highlighting in a single line; pasted line breaks become spaces.
- **Keyboard:** `/` focuses Quick add; `n` opens Capture; `p` opens an empty Prepare screen; `g` then a key (within 1.5 s) jumps to a view: `f` Focus, `m` My actions, `w` Waiting, `e` Meetings, `d` Decision log, `r` Weekly digest, `o` Portfolio, `x` Team matrix, `s` Standards, `l` Team load, `b` Team board (`JUMP_KEYS`). The jump is checked before the quick-look keys, so `g e` never opens the editor. With a quick look open: `↑`/`↓` move through the list it was opened from, `Enter` opens the item full screen, `E` opens it editing the description, `C` opens it in the comment box, `Esc` closes. On a row, `Space` opens the quick look and `Enter` (or a double-click) the full screen. Shortcuts are ignored while typing (inputs, text areas and CodeMirror) and while a full-screen editor is open; the keys that open an editor are `preventDefault`ed so they are not typed into it.
- **`ctx.openItem(item, list?)`** opens the quick look; `list` (IIDs) sets the ↑/↓ and ←/→ order. **`ctx.openFull(iid, focus?)`** opens `#/item/<iid>`, `focus` = `'desc' | 'comment'`.
- **`ctx.prepare(preset?)`** opens Prepare pre-filled with `{ title?, attendees?, crews? }`. The screen is re-mounted (keyed) on every call, so it never keeps stale state from an earlier preparation.
- **`ctx.standards(preset?)`** opens the Standards screen on a standard (`{ open: id }`) or on the editor for a new one (`{ newFrom: { title, summary, fromIid } }`); keyed like Prepare.
- **`ctx.catalog` / `ctx.loadCatalog(force?)`**: the standards catalog state (`{ catalog?, loading, error? }`), loaded on first visit to Standards and reloaded after every proposal, publish or explicit refresh. A new connection clears it.
- **`ctx.userMap`**: every GitLab user seen in the loaded items (assignees, authors), plus me. It is used to resolve attendee names.
- **Feedback:** `run(label, fn)` wraps every mutation. It counts busy operations, shows a success toast (`label`, if non-empty), and shows any error as a red toast for 8 s.
- **Datalist `#users`** (the people list behind every username field: Owner, lead person, team contacts, responsible): every member of the follow-ups project and everyone topics.yml names (`Service.loadPeople`, on connect and on ↻), plus every assignee and author seen in `items`. Each option's label is the person's name; picking one fills in the username. The same people make up `userMap`, which Capture and Prepare use to resolve attendees.

### 8.2 Views (`Views.tsx`)

| View | Content |
|---|---|
| **Focus** | Five stat tiles: on my plate, waiting on others, overdue, adoptions open, decisions in the last 30 days. Tiles navigate on click, except overdue. Then sections over trackable items: Overdue, Follow up today, Next 7 days, No follow-up date |
| **My actions** | Trackable items where `isMine`, sorted `byDue` |
| **Waiting on others** | Trackable items where `isWaiting`, grouped by assignee username, largest group first. "Prepare 1:1" per person opens Prepare with title `1:1 <Name>` and that person as attendee. "Copy list" per person and "Copy full digest" copy markdown: `**@user**\n- <project>#<iid> <title> — <humanDue>` |
| **Decision log** | Full-text filter over title and description; grouped by month of `createdAt`, newest first |
| **Weekly digest** (`#/digest`, since v0.8) | `buildDigest` (`lib/digest.ts`, pure) over the loaded items for the 7 days ending today: Overdue (trackable, by due date, with owner and days late), Waiting on others (per person, most first), Decisions this week (created in the window, with their meeting), Standards adoption (per standard and version: teams adopted in the window, open ones with due or late), and how many actions were closed. Empty sections are left out. A summary line with the counts, Preview / Markdown, **Copy markdown**, and **Post on #N** when Settings has a digest issue (`Service.postDigest`: checks the issue exists, posts the digest as a comment, links to it); otherwise a button to Settings. References are `<project>#<iid>` so they work wherever the digest is pasted |
| **Meetings** | Newest first. Per meeting: counts of outcomes by kind, and a pill with the number of open non-decision items, or "all closed". On hover, "Prepare next" opens Prepare for that meeting's series |

`ItemRow`:
- Actions and adoption issues have a round checkbox that toggles done (adopted) / reopen. Other kinds show a kind tag.
- Meta line: `#iid`, "from meeting #N", comment count, "Adoption · <team>" (and its outcome) for adoption issues, "Standard to write" for actions from a STANDARD line.
- Actions and adoption issues show `+1d` / `+1w` snooze on hover, a due chip (overdue in red, today in accent, ≤2 days in amber), and the owner avatar. The avatar has an amber ring when the item is waiting on someone else.
- Decisions show their creation date.

### 8.3a Quick look (`QuickLook.tsx`)

Opens on the right (overlay below 1100 px) when a row is clicked. It **only reads, ticks, snoozes and closes**; all writing happens full screen.

- Header: kind tag, `#iid`, "Quick look · read only", close.
- Title; owner and follow-up (trackable items) or "Recorded … by …"; "from <meeting>" (opens the meeting full screen).
- Trackable items: Mark done / Mark adopted (or Reopen), `+1d` `+3d` `+1w`.
- Meeting: Outcomes list and "Prepare next session →". Adoption issue: team, version, "Open the standard →". Standard to write: "Draft this standard →".
- Description (meetings: Notes without the generated `## Outcomes`) rendered as Markdown (§8.9). **Ticking a task saves at once** through `Service.tickTask`, which re-reads the issue, ticks the same task in the latest text (found by its wording if lines moved) and keeps the markers; if the task is gone it fails with a message and the box is reverted.
- Latest comment (rendered) and "All activity (n)" → full screen.
- Footer: **Open full screen ↵**, **Edit description E**, **Comment C**.

### 8.3b Item full screen (`ItemScreen.tsx`)

`#/item/<iid>`; an item that isn't loaded is fetched (`Service.fetch`), and a non-Arch issue shows a message.

- **Top bar:** ← back (to the view underneath; `Esc`), kind tag, `project#iid`, open/closed pill, ←/→ previous/next in the list it was opened from (also the arrow keys), Open in GitLab, **Nudge…** (open actions assigned to someone else: a popover with the message in the compact editor, as in the comment box, `Ctrl/⌘+Enter` sends; posts the comment and pushes the follow-up 3 days on, from its date when that is still ahead and from today otherwise: `dates.pushedDue`, v0.13.1), **Mark done / Mark adopted / Close** or Reopen.
- **Title** (renames on blur or Enter) and a property line: Owner (`#users` datalist; Enter reassigns; an unknown username is refused with a toast), Follow-up chip, From <meeting>, Created by … · N days ago.
- **Meeting:** Outcomes (`ItemList`) with "Prepare next session →", and "Also updated: …" from `### Updated`. **+ Add items** opens *Add to this meeting* (`#add-meeting`): the compact editor in meeting mode (keywords, `@`/`#`/`due:` completions), a list of what will be created and updated (updates with an `err` problem are left out and shown dimmed), "N new · M updates", Close (the text stays as a draft, `addmeeting:<projectId>:<iid>` in `editor/drafts.ts`; the card reopens on its own while a draft exists) and **Add to meeting** (`Ctrl/⌘+Enter`), which runs `Service.addToMeeting`, toasts `Added to #N: x new, y updated` (and failures and warnings, as in Capture) and reloads. **Standard to write:** a banner with "Draft this standard →".
- **Description card:** read mode renders the description (task ticks save at once, as in the quick look; `#123` opens that item). **Edit** (or double-click, or `E` from the quick look) switches to the editor: Write / Preview / Changes, status ("Unsaved changes · draft kept HH:MM"), Cancel (inline confirmation when there are changes), Save (`Ctrl/⌘+S`, also outside the text). Markers are hidden while editing and re-attached on save (`lib/markers.ts`).
  - **Markdown / Rich text** (v0.10): a switch at the right of the toolbar (`#desc-mode`). Rich text (`#desc-rich`, §8.9a) replaces the Markdown editor and Preview; Write / Changes stay, and so do the draft, the status, Cancel, Save and the conflict check, which all work on the Markdown it writes. The choice is kept per browser (`rich` in `arch.editor-prefs.v1`); Markdown is the default. Switching back gives the Markdown editor the text rich text wrote.
  - **Conflict-safe save:** before writing, the description is re-read. If it differs from the text the edit started from, a red banner offers **Compare versions** (Changes shows their version → yours), **Save mine anyway**, or **Load their version** (yours is kept as a draft under `<key>:mine`).
  - The draft is kept per item (`desc:<projectId>:<iid>`); reopening the item with a draft resumes editing, with a warning if GitLab changed meanwhile.
- **Activity:** comments oldest first, rendered; then the **comment composer**: a compact editor with Write/Preview and ⤢ Expand, `@`/`#`/`/` completions, options **Push follow-up +3 days** (the same `pushedDue`) and **Close the action** (or Mark adopted) for open trackable items; `Ctrl/⌘+Enter` posts. A **Markdown / Rich text** switch (v0.11, §8.9a) is shared with descriptions. The button reads Comment, or Update/Close when only an option is ticked. Drafts are kept per item (`comment:<projectId>:<iid>`).
- **Rail:** Follow-up (date, relative text, today/+1d/+3d/+1w/+2w, date picker); Linked (meeting, the standard of an adoption issue, every `#iid` in the description that is a loaded item); History (GitLab system notes, newest first, plus "Created in <meeting>").

### 8.4 Capture (`Capture.tsx`): meeting notes, full screen

- **Top bar:** ← Meetings (the notes stay as a draft), meeting title (datalist of known series; Enter jumps to the notes), date (reference date for relative `due:` tokens), "recurring, session N" when the title matches a series (else "one-off meeting"), Write / Split / Preview / Changes, draft status ("Draft saved HH:MM"), **Cancel** (inline confirmation, discards the draft), **Save to GitLab** (`Ctrl/⌘+S`, also outside the text).
- **Attendees row:** chips. Each comma-separated name is resolved with `resolveAttendees` against known users (avatar and full name) or shown as a guest. Enter or comma adds, × removes, Backspace in the empty box removes the last. Stored as the same comma-separated `attendees` string. "Started from the agenda · N open items carried over" when the notes came from Prepare.
- **Toolbar:** the editor toolbar (§8.9) plus an **ARCH** group: **+ Action** (`ACTION @` and the people list), **+ Decision**, **+ Standard**, **Update item ▾** (DONE / UPDATE / PUSH / DROP / ADOPTED `#` and the item list), **Due date ▾** (the `due:` tokens with their dates, or a date picker); and Wrap, Lines, Panel (with the error count).
- **Editor:** meeting mode: keywords, `@people`, `#refs` and `due:` dates are highlighted (unknown users and unreadable dates underlined in red, closed actions struck through); `/` offers the Arch lines first.
- **Preview** ("as it will be saved", `meetingPreview.ts`): Markdown, with every new item as a card (kind, title, owner name, due date, details) and every update as a card (op, item title, new date, note, problem); unticked lines are dimmed. Ticking an agenda checkbox in the preview ticks it in the source, which turns it into a DONE card.
- **Changes:** the notes compared with the agenda they started from (`base`), or with nothing.
- **Side panel:** **Items** (Will create / Will update with checkboxes, as before: updates with an `err` problem start unticked; skips keyed by `line:title`; clicking a row jumps to its line), **Outline**, **Checks** (§8.9; meeting checks: unknown `@user` as an error, unreadable `due:`, updates that can't apply, update keywords without a number, a due date on a decision), **Keys**.
- **Status bar:** line/column, words, lines, "N new · M updates", problems, target project.
- `@usernames` are validated against GitLab (debounced 450 ms). Saving is not blocked by problems.
- **Retry** (since v0.7.1): when some items or updates fail, the meeting is still saved, but Capture stays open with only the failed lines (`linesWithDetails`: each line with its indented details, from `captureMeeting`'s `failed`) and a red banner (`#cap-retry`) naming the meeting and each error, with **Open the meeting** and **Use as a new meeting**. The draft carries `retry: { iid, title, errors }`, so it survives a reload. While retrying, Save reads **Add to #N** and runs `addToMeeting` with no notes (the lines are already in the meeting's notes), so fixed lines join that meeting's Outcomes; anything still failing stays for another try. When nothing failed, the draft is cleared and Arch goes to Meetings as before.
- The form is autosaved to `arch.capture-draft.v1` (with `base` and `at`) 400 ms after each change and cleared after a successful save. **Save** runs `captureMeeting`, toasts `Meeting saved: N new, M updated` (and any failures), reloads, goes to Meetings and opens the new meeting in the quick look.

### 8.5 Settings (`SettingsView.tsx`)

The fields are listed in §9. "Test connection" checks `/user`, the follow-ups project, and, if a standards repository is set, that repository and its wiki target (with a hint that group wikis need Premium, or that the project wiki may be disabled). A "Failed to fetch" error gets a hint about VPN or CORS. "Try it with demo data" switches to demo settings. In demo mode, a banner offers "Reset demo data".

**Refresh in the background** (v0.17, `#set-refresh`): every 5 min, every 15 min or off (`refreshMinutes`, §5).

**Drawings** (v0.13): the draw.io (diagrams.net) editor's address (`drawioUrl`), default `https://embed.diagrams.net`, the same default as GitLab's integration. A company that runs its own diagrams.net puts its address here.

Teams are entered as a textarea, one per line: `Name | @team-handle | @usual-responsible` (handle and responsible optional). Categories as `folder | Label` (an empty list restores the defaults). Wiki: kind (project or group), path (empty = the standards repository), folder.

### 8.6 Visual design

- CSS variables in `:root`. **Theme** (`lib/theme.ts`): *System* (default) follows the computer through `prefers-color-scheme`; *Light* and *Dark* override it. The choice is kept in `arch.theme.v1` (absent = System) and applied before the first render as `data-theme` on `<html>`; System removes the attribute, so following the computer needs no script. The dark variables appear twice in `styles.css` (the media query and `[data-theme='dark']`): keep them equal. Mermaid diagrams use `isDark()`; diagrams already drawn keep their colours until the view redraws. Dark navigation sidebar and warm off-white content. Accent `#c2410c`.
- Kind colours: action orange, decision green, standards and adoption purple, meeting blue.
- Layout: grid with a 228 px nav, content, and a 460 px quick look when open. Below 1100 px the quick look becomes an overlay and the board/stats reflow. Full-screen editors are fixed overlays over the shell (`.fs`); below 1100 px their side panel floats over the text and the item rail moves under the main column.

### 8.7 Prepare (`Prepare.tsx`, logic in `lib/prep.ts`)

Goal: walk into a meeting knowing what's open with the people in it, then run the meeting from that agenda.

**Inputs (left panel)**
- **Meeting** (text with a datalist of known series).
  - A *series* is all meetings whose title, without the trailing ` (YYYY-MM-DD)`, matches case-insensitively with whitespace collapsed (`seriesKey`). Sessions are sorted by the title date, newest first.
  - A hint shows whether the title matched a series (number of sessions, link to the last one).
  - When a series matches and no attendees are set, attendees are filled from the last session's `**Attendees:**` line.
- **Date** of the upcoming session (default today). It becomes the capture date.
- **Attendees**: chips.
  - Typing a name and pressing Enter or `,` (or leaving the field) resolves it with `resolveAttendees` against `ctx.userMap`: exact username, then exact full name, then a first name only one known user has.
  - Unmatched names stay as italic "guest" chips: they appear in the agenda but don't drive matching.
  - The current user is never added as an attendee. Backspace in an empty field removes the last chip.
- **Teams in the room** (if teams are configured): adds their open adoption issues.
- **Other topics**: free lines, added to the agenda as `### Other topics`.

**Sections (`buildPrep`)**, each item listed once, in this priority order:

| Section | Rule |
|---|---|
| Open from previous sessions | Open actions whose `meetingIid` is any session of the series |
| Waiting on attendees | Other open actions assigned to an attendee |
| On my side | Other open actions that are mine (`isMine` rule) **and** involve an attendee: the attendee authored it, it mentions `@attendee` in title/description, or it came from a meeting whose attendee line resolves to that attendee |
| Standard adoption | Open adoption issues from a session of the series, assigned to an attendee, or of a selected team |
| Decisions from <last session date> | Decisions created in the last session, to read back |

- Actions are sorted `byDue`; decisions by IID.
- Empty sections are hidden. If everything is empty, a single message says so.
- Every row has a checkbox (unticked = left off the agenda), and the title opens the quick look.

**Outputs (sticky bar)**
- **Copy agenda** (`agendaMarkdown`): `## <title> — <date>`, attendees, one `###` per non-empty section, then other topics.
  - Actions are `- [ ] <project>#<iid> <title> — @assignee, <humanDue>`.
  - Adoption issues are listed like actions (they are closed with a tick, `DONE` or `ADOPTED`). Decisions are plain refs.
  - Full `group/project#iid` references link correctly when pasted anywhere in GitLab.
- **Post on last session** (only when a series matched): posts `**Agenda for the next session**` plus the agenda as a comment on the last session's issue. @mentions in it notify people; the button's tooltip says so.
- **Start meeting notes →**: writes the capture draft (`title`, `date`, attendee names joined by `, `, `notes = agendaNotes(...)`) and opens Capture.
  - `agendaNotes` uses short `#iid` refs and annotations in parentheses without `@`, so nobody gets assigned or notified by accident. Every line is inert until ticked or prefixed (§6.4).
  - It ends with an empty `### Discussion` section for new items.
  - If Capture already holds unsaved notes, the first click only warns and the button changes to "Replace unsaved notes →". The second click replaces them.

### 8.8 Standards (`Standards.tsx`)

Without a standards repository in Settings the screen only links to Settings. Otherwise it loads the catalog (§4) on first visit.

**Catalog (list)**
- Toolbar: search (title, id, tags and body), repository name, reload, **+ New standard**. Category chips (configured categories plus any folder found in the repo) with counts.
- Banners: the wiki could not be read (`wikiError`); or N standards are newer than the wiki, with **Publish to wiki** (publishes those and the index).
- **Proposed**: open merge requests for new standards (link to the MR, "in review", version).
- One section per category; each row: title, id, tags, "deprecated", "vX in review" for open changes, the latest adoption cycle (`v1.0: 1/3 adopted · 1 overdue`, red when overdue), the wiki state (`wiki ✓`, `wiki v1.0` or `not on wiki`) and the version.

**Detail panel** (right of the list, sticky; stacks below 1100 px)
- Category, version, deprecated; title; owner, last update, tags; links: Wiki (when published), Source, History.
- **Wiki**: up to date, or "the wiki still shows vX" / "not on the wiki yet" with **Publish vY**.
- **Changes**: open merge requests for this standard; **Propose change** and **Deprecate…** (the editor with status set to deprecated and a major bump).
- **Adoption**: one block per cycle (newest first): team, responsible, deadline while open, and adopted / open / superseded / dropped; a row opens the adoption issue in the quick look. A hint when the current version is a major step from the last cycle. **Start adoption of vX…** opens the cycle form; it is hidden, with "Every team is in the vX cycle", when every configured team already has an open or adopted issue for the current version. Deprecated standards don't offer cycles.
- **Versions**: the changelog; **Show commits** loads the file's git history.
- **Content**: the body as plain text.

**Cycle form**: one row per configured team: checkbox (disabled with a note if the team already has an open issue for this version), responsible (default: the team's lead; required) and deadline (default `today + adoptionDays`); "Close open issues for older versions as superseded" (default on); **Create N issues**, then a toast with the count and another listing per-team errors.

**Editor** (`StandardEditor.tsx`, full screen over the list)
- **Top bar:** ← Standards (the draft stays), category tag, title, `vX → vY` (or "new · v1.0") and the file path, Write / Split / Preview / Changes, draft status, Cancel (discard the draft, keep it and leave, or keep editing), **Open merge request** (`Ctrl/⌘+S`; its tooltip lists what's missing).
- **Markdown / Rich text** (v0.11): the switch in the top bar edits the body as formatted text (§8.9a); Write / Changes only.
- **Toolbar:** the editor toolbar with Insert extended by MUST / SHOULD / MAY rules and a do/don't example, and a **RULES** group: + MUST, + SHOULD, + Example, **Sections ▾** (Context, The standard, Rationale, Examples, Exceptions, How to adopt; "already there" when present).
- **Banner** when other merge requests change the same standard: "Another change to this standard is in review: !N vX … Yours starts from vY on main; whoever merges second will be asked to rebase", with a button per merge request.
- **Changes:** the body compared with the version on the default branch; **Include header and changelog** compares the whole file as it would be committed (`renderStandardFile(nextVersion(...))`, or `newStandardDoc` for a new one).
- **Side panel:** **Change** (Minor/Major with the resulting versions and what each means, "What changed" for the changelog, Active/Deprecated; for a new standard the changelog note), a **merge request preview** (title, branch → default branch, file) and the list of problems that block it (no title, empty body, no note for a change, nothing changed, id already used, unknown owner, a template placeholder `Teams **MUST** …` still there, unless the published version already had that line (v0.13.1, also an error in Checks)); **Details** (category, owner, tags, id; moving category moves the file); **Outline**; **Checks** (Markdown checks plus: no "The standard" or "How to adopt" section, lower-case rule keywords, template placeholders left); **Keys**.
- Drafts per standard (`std:<id>` or `std:new`) keep the body and every field; reopening restores them, with a warning if the version on main changed meanwhile.
- **Open merge request** → `proposeNew` / `proposeChange` (unchanged), toast `Merge request !N opened for review`, draft dropped, catalog reload, back to the list with the standard selected.

### 8.9 The editor (`src/editor/`, ported from GitLab Everything)

**Which fields use it** (keep to this when adding a field):
- Text that ends up as Markdown in GitLab (a description, a comment, a note, a nudge, meeting notes, a standard) uses the editor: full screen for long texts (meeting notes, descriptions, standards), the compact variant (compact toolbar, no line numbers, `Ctrl/⌘+Enter` submits) for short ones (comments, the nudge message).
- A one-line field that takes Arch's capture syntax (Quick add) uses `LineEditor`: the same suggestions and highlighting, Enter submits.
- Configuration (Settings: categories, teams; Prepare's "Other topics" list) and plain one-line fields (titles, owners, dates) stay ordinary inputs.
- Fields designed in the Topics mockups follow the same rule: campaign and initiative descriptions, exception reasons, "Not affected" reasons and campaign nudges use the editor.
- A popover holding an editor must not close when a suggestion is picked: `Popover` ignores clicks on elements that are no longer in the page (the suggestion list is removed on mousedown).


The editor core is copied from GitLab Everything's wiki editor (`src/wiki/editor/*`, `src/lib/markdown/render.ts`, `src/lib/wiki/{checks,diff,tables}.ts`) and adapted; it is not a shared package. When fixing a bug in one, check the other.

- **CodeMirror 6** with Markdown, history, search panel (`Ctrl/⌘+F`, `Ctrl/⌘+H`), bracket matching and closing, multiple cursors, active-line highlight, lint gutter, optional line numbers and wrapping. The theme uses Arch's CSS variables (light and dark).
- **Keys:** `Ctrl/⌘+B/I/E/K`, `Ctrl/⌘+Shift+X/8/7/9/.`, `Ctrl/⌘+Alt+0…6` (headings), `Ctrl/⌘+Shift+D` (duplicate line), `Tab`/`Shift+Tab` (accept a completion, next/previous table cell, indent lists), `Ctrl/⌘+S` save, `Ctrl/⌘+Enter` post (composer) or save, `Ctrl/⌘+Alt+P` toggle preview.
- **Toolbar:** undo/redo, Heading ▾, bold, italic, strikethrough, code, bulleted/numbered/task lists, quote, link, Table ▾ (size picker and row/column operations), Code block ▾ (language), + Insert ▾ (callouts, collapsible section, footnote, table of contents, date, keyboard key, under **Diagrams (Mermaid)** the eight diagram templates of `mermaid.ts`, and under **Drawing** draw.io diagram), Find. A compact variant is used in the description card and the composer.
- **Completions:** `/` blocks and Arch lines for the editor's mode (meeting, description, comment, standard); `@` people — attendees first ("In the room"), then known users and project members (`GET /projects/:id/members/all?query=`, cached per query for the page load); `#` items (open first, then closed); `!` open merge requests of the standards repository (standard editor); `§` standards (links to their wiki pages); `due:` date tokens with their dates.
- **Highlighting** (`ArchKnowledge`): Arch keywords at line start (meeting notes only), `@mentions` (red wavy for users GitLab doesn't know), `#refs` (struck through when a finished action, red when unknown), `due:` tokens (red when unreadable).
- **Checks** run 400 ms after typing and show in the gutter, as underlines and in the Checks tab: heading jumps, duplicate headings, missing space after `#`, links/images without target or text, `javascript:` links, `<script>`, table rows with the wrong cell count, unclosed code blocks; plus the mode's own checks (§8.4, §8.8).
- **Views:** Write, Split (preview scrolls with the source and back, "Scroll together"), Preview, Changes (line diff, unchanged runs collapsed with 3 lines of context). View, side panel, wrap, line numbers and scroll sync are remembered per browser.
- **Rendering** (`markdown.ts`): a GitLab Flavored Markdown subset: headings, emphasis, strikethrough, highlight, inline and fenced code, tables with alignment, nested and task lists, quotes, GitLab alerts (`> [!NOTE]` …), `<details>`, `[[_TOC_]]`, footnotes, reference links, autolinks, images (http(s) and `data:image` only), `#123` (links to loaded items), `!12`, `@user`, a small set of inline tags. Math is shown as code (GitLab renders it). Mermaid blocks are drawn (below). Every top-level block carries `data-line` for scroll sync and task toggles. `MarkdownView` passes the HTML through DOMPurify before it reaches the DOM.
- **Mermaid diagrams** (`diagrams.ts`): a ` ```mermaid ` block is drawn as a diagram wherever Markdown is shown: descriptions, previews, quick look, standards, comments. The renderer emits the block with its source as the fallback; `MarkdownView` then draws it. Mermaid (large) is loaded only when the first diagram appears. It runs with `securityLevel: 'strict'` (no clicks, no HTML in labels) and plain SVG labels, and its SVG goes through DOMPurify (SVG profile, no `foreignObject`, links or scripts). The theme follows Arch's light or dark theme (`isDark`). Drawn diagrams are cached by theme and source, so the live preview stays fast; while a diagram's source is broken, the last good drawing stays, dimmed, with the error explained (v0.12, `explainError` in `mermaid.ts`: "Can't draw this diagram. Line 9: a message needs “:” before its text, like “Orders->>Kafka: retry”."), or the source is shown if there was none. The block gets `data-error-line` and fires a `diagram-error` event (rich text marks the line).
- **Diagram templates** (v0.12, `mermaid.ts` `DIAGRAMS`): Flowchart, Sequence diagram, C4 context, C4 container, State diagram, Entity relationship, Timeline and Architecture (Mermaid 11+), each a small example to change, from `/` (group *Diagrams*; `/diag` lists them in rich text) and **+ Insert**. The command ids are `mermaid` (the flowchart, as before), `mermaidSeq`, `mermaidC4Context`, `mermaidC4Container`, `mermaidState`, `mermaidEr`, `mermaidTimeline`, `mermaidArch`. In rich text the `/` list shows the highlighted template drawn. **Code** in the block's header shows the source, **Copy** copies it.
- **draw.io diagrams** (v0.13, `drawio.ts`, like GitLab's diagrams.net integration): **+ Insert ▸ draw.io diagram** (under *Drawing*) opens the diagrams.net editor (Settings `drawioUrl`) over the whole page in a frame, in embed mode with the JSON protocol (`embed=1&proto=json&configure=1&saveAndExit=1&noSaveBtn=1`, `dark=1` in the dark theme). Arch answers `configure` and `init` (loading the existing drawing as an SVG data URI, or nothing) and accepts messages only from that frame and that origin. **Save & Exit** asks for an `xmlsvg` export (SVG with the diagram inside, so GitLab and draw.io can open it again), uploads it to the follow-ups project as `diagram-YYYYMMDD-HHMMSS.drawio.svg` and links it on a line of its own: `![diagram](/uploads/<secret>/<name>)` as GitLab writes it in issues, or the full web address in standards (repository files). **Exit**, **Cancel** or `Esc` leave without changing anything. With the cursor on a line that links a `*.drawio.svg`/`.png` upload, the same menu item opens that drawing and saving replaces the link (the old file stays in GitLab, as there). The drawing is sent to the diagrams.net address in Settings; a company that must keep drawings in house sets its own.
- **Uploaded images** (v0.13, `uploads.ts`): images linked to a project upload (`/uploads/<secret>/<name>`, `…/-/project/<id>/uploads/…` or `<group>/<project>/uploads/…` on the connected GitLab) are rendered as `<img data-upload>` without a source; `MarkdownView` and rich text download them with the token (`GET /projects/:id/uploads/:secret/:filename`, GitLab 17.4+; relative links against the follow-ups project) and show blob URLs, cached for the page. Private projects don't serve uploads to other sites, so a plain `<img src>` would not load. A failure shows the alt text with the error as its tooltip.
- **Paste or drop files** (v0.14, `paste.ts`, as in GitLab): pasting a screenshot or dropping files into the Markdown editor or rich text uploads each to the follow-ups project and links it where it landed: images as `![name](/uploads/…)` on a line of their own, other files as `[name](/uploads/…)` (standards: the full web address). While it uploads the text shows `![Uploading name…]()` (rich text: a grey chip), replaced by the link, or removed with a message if the upload fails. A pasted screenshot (`image.png`) is named `screenshot-YYYYMMDD-HHMMSS.png`. A paste that also holds text (Word, spreadsheets and web pages add a picture of the selection) pastes the text only. Without a connection to GitLab the browser's own behaviour applies.
- **Drafts** (`drafts.ts`): unsaved text per document, written 400 ms after a change; dropped on save or discard. A `beforeunload` warning protects unsaved description edits.

### 8.9a Rich text (`src/editor/rich/`, v0.10, v0.11; Arch-specific, not from GitLab Everything)

Item descriptions, comments (v0.11), a standard's body (v0.11) and a new campaign's or initiative's description (v0.18.3) can be edited as formatted text. The Markdown / Rich text switch (`RichSwitch` in `parts.tsx`; `#desc-mode`, `#comment-mode`, `#std-mode`, `#camp-mode`) is one choice for all four. GitLab stores Markdown, so rich text is a view of that Markdown, never a second format.

- **Engine:** ProseMirror (`prosemirror-*`, an editor engine, not a UI library) with `markdown-it` to read Markdown. The whole module is loaded on first use (`React.lazy`), so Markdown-only users don't download it.
- **What it can hold** (`schema.ts`): paragraphs, headings 1–6, bold, italic, strikethrough, inline code, links, images, line breaks, bulleted, numbered and task lists (nested), quotes, callouts (`> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`) and collapsible sections (`<details>` with a `<summary>` and Markdown inside) since v0.11, code blocks with a language (Mermaid included), horizontal rules, and GFM tables (one header row, column alignment, `<br>` line breaks in cells). Nothing GitLab can't store: no colours, fonts, underline, cell colours, widths or merged cells.
- **Markdown blocks** (`md_raw`): a top-level block that rich text can't hold exactly is kept as Markdown, shown in a dashed box labelled MARKDOWN, edited as text and saved as written: an alert with a title on its marker line (`> [!NOTE] Title`), HTML (`<kbd>`, a `<details>` on one line or nested…), footnotes, math, `[[_TOC_]]`, `==highlight==`, reference links and their definitions, and anything markdown-it reads in a way the converter doesn't know. **+ Insert** and `/` insert footnotes and the table of contents as Markdown blocks.
- **Only edited blocks are rewritten** (`markdown.ts`): each top-level block keeps the source it was read from (`bid`). A block that wasn't touched is written back byte for byte, with the original blank lines around it, so opening rich text and saving changes nothing, and Changes shows only what you edited. New or edited blocks are written in Arch's house style: `-` bullets, `1.` numbers, `- [ ]`/`- [x]`, `**bold**`, `_italic_` (`*` inside a word), `~~strike~~`, fenced code, `#` headings, `| a | b |` tables with `---`/`:---:`/`---:`, `\` line breaks; trailing spaces dropped. Typed text is escaped so it reads back the same (`#` heading starts, list markers, `*`, `_` at word edges, `` ` ``, `[`, `]`, `<tag`, entities, `|` in cells), but `#123`, `@user`, `due:` and URLs are left alone.
- **Width** (v0.16.3): in a full-screen editor, rich text and the preview pane fill the editor's width (no 820px column).
- **Toolbar:** the same compact toolbar as Markdown; buttons act on rich text (`FormatTools` `rich` prop). Commands rich text doesn't have (highlight, `<kbd>`) say so. **Link** (`Ctrl/⌘+K`) opens a small box to type, change or remove the address; with no selection it inserts the address as a link. Undo/redo is ProseMirror's history.
- **Keys:** `Ctrl/⌘+B/I/E/K`, `Ctrl/⌘+Shift+X/8/7/9/.`, `Ctrl/⌘+Alt+0…6`, `Ctrl/⌘+S` saves, `Shift+Enter` line break, `Ctrl/⌘+Enter` leaves a code or Markdown block, `Tab`/`Shift+Tab` next/previous table cell or indent/outdent a list item.
- **Markdown shortcuts while typing:** `# ` … `###### ` headings, `- `/`* `/`+ ` bullets, `1. ` numbers, `[ ] `/`[x] ` tasks (also at the start of a list item), `> ` quote, ```` ``` ```` code block, `---` rule, `**x**`/`__x__`, `*x*`/`_x_`, `~~x~~`, `` `x` ``. Backspace right after a shortcut undoes it.
- **Suggestions** while typing (not when the cursor merely moves next to them): `@` people, `#` items (by number or title), `due:` dates, and `/` at the start of an empty line for blocks (the editor mode's `/` list, limited to what rich text has). ↑/↓, Enter or Tab, Esc.
- **Chips:** `@user` and `#123` are drawn as chips (decorations over the text, so they stay plain text in Markdown); an unknown user or item is red, a closed action struck through; the item's title shows on hover.
- **Tasks** are real checkboxes; ticking one changes only that item's `[ ]`.
- **Table bar** (`.rich-table-bar`, above the table while the cursor is in it; tables have room for it above them): insert row above/below and column left/right (the cursor moves into it), align the column left/center/right (again to clear), move a row up/down and a column left/right, sort the body rows by the cursor's column (A→Z, Z→A; numbers by value), delete row, column or table. `Tab` in the last cell adds a row. The first row is always the header row and every cell takes its column's alignment (`normalizeTables` after each change), so deleting or moving rows can't produce a table Markdown can't store; a row is never added above the header.
- **Paste:** HTML from Word, Google Docs, Sheets, Excel and web pages keeps headings, lists, bold/italic/strike, links, images and tables (office markup such as `<o:p>`, styles and comments is dropped first). Plain text is read as Markdown, so pasted Markdown arrives formatted; tab-separated lines become a table. `Shift+paste` pastes plain paragraphs.
- **Callouts** (v0.11) are coloured boxes like the preview; a menu in the box's header changes the kind. **+ Insert** and `/` add one (on a callout they change its kind). Written as `> [!KIND]` with each line `> `-prefixed.
- **Collapsible sections** (v0.11) show the summary line (▸) above the content, always open while editing. Enter in the summary moves into the content. Written as `<details>`, `<summary>…</summary>` (HTML-escaped), a blank line, the content, a blank line, `</details>`.
- **Code blocks** (v0.11) have a language menu in their header (the same list as Code block ▾, plus `mermaid`).
- **Diagrams** (v0.12): a Mermaid block shows as its drawing (at most 440 px high), its type in the header ("Sequence diagram · Mermaid", `diagramKind`) and **✎ Edit diagram**. With the cursor in its code (Edit diagram, a double-click on the drawing, or a new diagram from `/` or + Insert) the code, with line numbers and Mermaid keywords, labels and comments coloured, sits beside the drawing, redrawn 0.4 s after typing stops. A broken line is marked in the code and explained under the drawing, which stays as the *Last good drawing*. **Done** or `Esc` puts the cursor after the block and shows the drawing only. The Markdown saved is the same fenced block.
- **Click to edit on the drawing** (v0.15, `rich/diagramEdit.ts`, `mermaidEdit.ts`; flowcharts and sequence diagrams): a click on a box, an arrow (or its text), a participant or a message outlines it and opens a small bar under it; a double-click goes straight to its text (a double-click elsewhere still opens the code). The bar ends with a footer like a dialog's (v0.16.1): **Delete** on the left, **Cancel** and **OK** on the right. Since v0.16.2 the bar works like a dialog: a change made with a button or a list shows on the drawing at once and the bar stays open on the same element (or on the new one after an add, with its text ready to type); **OK** or Enter saves the text fields and keeps every change; **Cancel** or Esc puts the code back to what it was when the bar opened. **Delete** is final and closes the bar; a click on another element or on an empty spot keeps the changes. Box: its text, **Shape** (box, rounded, pill, decision, circle, database, hexagon, subroutine), **+ Next step** (a new box linked from it, selected to type its text), **Connect to…** (then click the other box), **Delete** (with its arrows; a box defined on a deleted line keeps its definition on a line of its own). Arrow: its text, **Line** (solid, dotted, thick), **⇄ Flip**, **Delete** (the boxes stay). Participant: its name (`participant Id as Name`; participants only used in messages are declared in their current order so none moves), **+ Message to…**, **+ Participant**, **Delete** (with its messages). Message: its text, **Call/Reply** (solid or dashed), **⇄ Flip**, **Delete**. Each action changes one or two lines of the Mermaid code, the rest stays as written, and Mermaid draws it again; nothing is dragged, since Mermaid does the layout. Arrows in a chain on one line (`A --> B --> C`) are changed in the code (a message says so). Not in the Markdown editor's preview or the read view.
  - **State diagrams** (v0.16): a state: its name (a simple name is renamed everywhere; any other text becomes `state "Text" as Id`), **+ Next state**, **Connect to…**, **Delete** (with its transitions); a transition: its text, **⇄ Flip**, **Delete**. The start and end dots can't be selected.
  - **Entity relationship** (v0.16): an entity: its name (spaces become `_`; a name already used is refused), **+ Attribute** (`string new_attribute`, in its `{ }` block, created if needed; attributes are edited in the code), **+ Relationship to…**, **Delete** (with its relationships and block); a relationship: its text (quoted when it isn't one word), **How many** on each side (exactly one, zero or one, one or more, zero or more), **Delete**.
  - **C4** (v0.16; context, container, component, dynamic, deployment): an element: **Name**, **Technology** (containers and components), **Description** (Enter in any field saves all three), **+ Relation to…**, **Delete** (with its relations); a relation (its line or texts): its text and **Technology**, **⇄ Flip**, **Delete**. `Update…Style`/`Layout` lines are left alone.
- **Images** (v0.13): uploads are shown with the token, like in previews. A draw.io drawing shows **✎ Edit in draw.io** on hover or when selected (a double-click works too); the saved drawing replaces the image's link. + Insert ▸ draw.io diagram edits the selected drawing, or adds a new one in a paragraph of its own.
- **Link popover** (v0.11): with the cursor in a link, a small box under it shows the address with **Open ↗** (only `http(s):` and `mailto:`), **Edit** (the link box) and **Remove**. `Ctrl/⌘+click` opens a link.
- **`Ctrl/⌘+Enter`** leaves a code block, Markdown block, callout, section or quote (a paragraph after it); otherwise it saves or posts.
- **Comments** (v0.11): the composer has the switch too (`#comment-rich`); Preview is hidden in rich text, `Ctrl/⌘+Enter` posts, and the box is emptied after posting.
- **New campaign or initiative** (v0.18.3): the description box has the switch in its compact toolbar (`#camp-rich`); `Ctrl/⌘+S` creates, as in Markdown. The text goes to the campaign issue and every team issue as Markdown.
- **Standards** (v0.11): rich text edits the standard's body only (`#std-rich`); front matter and changelog stay as before. The views are Write / Changes; RULES (+ MUST, + SHOULD, + Example, Sections ▾) and `/must`, `/should`, `/may`, `/example` work in rich text; Wrap is hidden.

### 8.10 Domains (topics) (`Topics.tsx`, logic in `lib/topics.ts`)

**Naming:** the UI calls them **domains** (nav group, page titles, breadcrumbs, item field, toasts). Everything stored or configured keeps the name *topic*: `topics.yml` and its `topics:` key, the labels `topic::<id>` / `topic:<id>`, the setting `topicsFile`, the routes `#/topics…`, and the code (`Topics.tsx`, `lib/topics.ts`, ids, `data-*`). Problems reported from topics.yml say "Topic", matching the file. In this section *topic* and *domain* mean the same thing.

**Decentral topics** (Architecture, Java, REST services, AI, SRE, DevOps, Test management, Frontends …) each have an SME who drives them across the teams: rounds, standards, initiatives. **Cross-cutting topics** (Vulnerabilities …) are driven with a global view, through campaigns. Everyone sees everything; "My topics" (where I'm SME or deputy) is the default filter.

**`topics.yml`** (path `settings.topicsFile`, default `topics.yml`, in the standards repository; read-only in Arch, changed through a merge request; read by `Service.loadTopics()` on connect and on ↻, never throws: problems are listed in a banner):

```yaml
topics:
  - { id: java, name: Java, kind: decentral, sme: lukas.brunner, deputy: priya.nair, categories: [java], round: Java round, every: 14 }
  - { id: vulnerabilities, name: Vulnerabilities, kind: cross-cutting, sme: daniel.frei, categories: [security] }
teams:
  - name: Payments
    group: platform/crew-payments     # one GitLab group per team: its projects are the team's components
    contacts: { java: priya.nair, vulnerabilities: priya.nair }
    requesters: [priya.nair, jonas.weber]   # optional (v0.25.1): who may ask for capacity on the request page
```

- `requesters` (v0.25.1, optional; a list or names separated by spaces or commas; an empty list is a problem): who may ask the architecture team for capacity for the team on the request page (§8.13). When **any** team lists requesters, a person may ask only for the teams that list them (`requestTeams`), except the people of the capacity block, who may ask for any team; when none does, anyone may ask for any team (as in v0.25). Requesters join the people list (`topicsPeople`).

- `id`: lower-case letters, digits, dashes; used in labels. `categories`: standards categories that belong to the topic (adoption issues of those standards count for it). `round`: meetings whose title starts with it are the topic's rounds; `every`: days between rounds (next round = last + every, not before today).
- When topics.yml lists teams, they replace the teams in Settings everywhere (`Service.crews(category)`: adoption cycles, Prepare); the usual responsible person for a standard is the team's contact for the topic owning its category.
- Items get topics as labels (§3.1): one **lead** topic and any **related** ones; the lead person is the assignee. Items created in a meeting whose title is a topic's round get that topic as lead (`captureMeeting(..., topicId)`; Capture shows "Java round: new items get the domain").

**Screens** (hash routes; the **Domains** nav group shows Portfolio with my domains under it, Team matrix and Standards, §8.1):
- `#/topics`, **Portfolio**: counts (overdue across topics, rounds in the next 7 days, open campaigns, teams late on something), one card per topic (SME, next round, overdue, initiatives; for cross-cutting: open campaigns, teams late, next deadline), All domains / My domains. Without topics.yml: the example file, Copy, and a link to create it in GitLab.
- `#/topics/<id>`, **topic page**: SME, deputy, contacts; **+ Initiative** (decentral) or **+ Campaign** (cross-cutting); Prepare the round (attendees = SME, deputy, contacts); the round; backlog (open actions with the topic); initiatives/campaigns it leads and those it's related to; decisions; its standards with adoption per team; each team's contact and matrix cell.
- `#/matrix`, **team × domain**: rows are teams, columns topics. A cell is what the team still owes the topic (`topics.owed`): open adoption issues for standards in the topic's categories, and open campaign issues with the topic as lead or related. ✓ nothing open · N open, on time · N late · — no contact and nothing owed. Status / Contacts, Copy as table (Markdown). A cell opens its items, with **Remind** for the late ones.
- `#/topics/<id>/campaign/<iid>`, **campaign**: severity, deadline, topics, lead, reference; "x of y teams fixed · n late · m not affected"; per team: responsible, issue (quick look), status, due, last update, **Fixed** (optional note) / **Not affected** (reason required) / Reopen; **Remind late teams**; the text every team got.
- `#/topics/<id>/new-campaign`, **new campaign** (or initiative): title, severity, deadline, reference link, related topics, lead person (default: the SME; the chosen person's name shows next to the field), description in the editor (§8.9), teams with their contact (the team's contact for the lead topic, else for a related one; editable). The lead domain's tag on this form is plain text, not a link, so clicking it doesn't leave the form. **Create** (`Service.createCampaign`) makes one `fu::campaign` issue assigned to the lead and one `fu::campaign-team` issue per team, assigned to its contact, with the shared text, the team's components (projects of its group, `GET /groups/:path/projects`) as a checklist, the topic and severity labels, the deadline as due date, and a link to the campaign; then lists the teams in the campaign issue.
- **Remind** (`Service.remind`) posts a comment mentioning the assignee and, unlike Nudge, keeps the due date: a deadline stays a deadline.
- Item full screen: a **Domains** field (lead + related, saved as labels) and, on campaign issues, a link to the campaign. Quick look shows both read-only.

### 8.12 Planning: the capacity planner (`Planning.tsx`, logic in `lib/capacity.ts`; v0.19, step 1 of 4)

The architecture team's capacity (its SMEs and deputies): who is booked how much in each increment, on our own initiatives and on other teams' deliverables, read from GitLab as §3.6 describes. Read-only.

**`capacity:` block in topics.yml** (optional; without it the **Planning** nav group is hidden and its routes show how to add it):

```yaml
capacity:
  group: architecture/team   # the team's own group: its epics are our initiatives
  reserve: 30%               # team default share kept back for routine work (rounds, reviews, meetings); 30%, 30 or 0.3
  people:
    - { user: lukas.brunner, days: 60 }            # working days per increment
    - { user: marco, days: 60, reserve: 40% }      # a per-person reserve overrides the team's
```

- Available = days − reserve. Booked = the weights of the person's issues in the increment, dropped ones left out. Load = booked / available. Bands: over (> 100%), high (90 to 100%), ok.
- Problems in the block go to the topics.yml banner, like the rest of the file; the people in it join the people list.

**Screens** (nav group **Planning**: `g c` Capacity overview, `g l` Team load, `g b` Team board, `g q` Requests, `g i` Quarter planning):
- **Scope (v0.19.2, every planner screen):** the route part after `#/overview/`, `#/load/` or `#/board/` is a scope (`parseScope`, `scopeKey`): one increment (`26Q4`), several joined by `+` (`26Q4+27Q1`, sorted, unknown parts ignored), or `now`. The picker shows **Now** then the window (previous, current •, next three); a click picks one quarter, Ctrl-, Cmd- or Shift-click adds or removes one (one always stays; `toggleScope`). Several quarters add up: each person's days and reserve count once per quarter, issues of every chosen quarter are booked. **Now** is the current quarter plus every *in progress* issue of the other quarters of the window (work started early or running late), for the round with the team; capacity stays one quarter. Screens load only the quarters they need (`scopeIncrements`: the window for Now). When more than one quarter is shown, board cards and person rows carry their quarter.
- `#/overview[/<scope>]`, **Capacity overview** (v0.20, for upper management; `capacityOverview`): scope picker, **Copy as Markdown** and **Publish to wiki** (§3.6; afterwards a banner links the page). Counters: team capacity in days, planned of available (after the reserve), the share of planned work that goes to other teams, people over capacity by name. *Where the capacity goes*: one bar of our initiatives, other teams' deliverables, the reserve (hatched), not yet planned (each person's free days, so one person's overload doesn't hide another's free time) and, when someone is over, the days booked beyond capacity. *By domain* (each person's SME domains, else deputy domains, split ours/other teams), *Teams we support* (days per team), *Quarters at a glance* (planned against available for each quarter of the window, a column opens that quarter; the window is read in the same requests), *Our initiatives* (each of our epics in the scope: planned weight of its issues, everyone's, dropped left out; done %; health status; people). The Markdown (`overviewMarkdown`) has the same parts as tables, a Mermaid pie of where the capacity goes, a load row per person and when it was made.
- `#/requests`, **Requests** (v0.21, `Requests.tsx`; `capacityRequests`, `requestImpact`, `Service.answerRequest`). **Since v0.25** the requests from the request page (§8.13) are the list, and the tab counts are theirs; above them a banner with the request page's link (`#request-page-link`, `requestPageUrl`: `request.html` next to Arch), **Copy link for teams** and **+ Request for a team** (opens the request page, signed in as you); their rows also show *needed by* and the priority (*Blocking* in red). The issue template banner is gone. Issues assigned to us without a request are folded in **Assigned to us without a request** (`#req-assigned`, closed by default, with its count; *Accept N selected* moved in there); they still count on Team load. What follows describes them: other teams' open issues (not started or in progress) in the current or a later increment, with one of the people in topics.yml among the assignees, one row per issue, grouped by increment. Tabs **To answer** (no `arch::` label), **Quarter Planning** (`arch::planning`) and **Accepted**, with counts; a person filter. Each row: the team, the issue and its status, the epic, the path, the weight, and per person their days on it and their load in that increment without and with it (*load 110% → 129%*). **Accept**, **Quarter Planning** (only when not answered yet) and **Decline** open a small box with the message in the compact editor, prefilled (`answerText`; a decline starts *The architecture team can't take this on in 26Q4:* and is sent only once a reason follows). Checkboxes (per row, per increment) and **Accept N selected** accept several with the prefilled message. **Early requests (v0.22)** come first, in a dashed box per request, in the same tabs and counts: team, quarter, days asked, domains, the issue's author, problems with its lines (⚠), and per person (those named, else each named domain's SME) their load in that quarter now and if accepted (`earlyImpact`; early requests are not booked in Team load). Above them a banner: **Propose the template** (merge request) when the follow-ups project lacks it, else **New capacity request ↗** (the new-issue page with the template) and **Copy link for teams**. After an answer the plan read so far is changed in place (labels; a decline removes our people), so Team load and the board follow without reading every group again.
- `#/quarter[/<inc>[/<username>]]`, **Quarter planning** (v0.23, `Quarter.tsx`, `quarterPeople`): for the ceremony, the next increment by default (choice: the current one and the next three). Header: team planned of available, **Edit capacity (topics.yml) ↗**, **Commit <inc> plan**. Four steps as a strip: *Capacity* (days and available after the reserve), *Carry-over* (open issues of the increment before, with a checkbox to count them, on by default), *Balance* (people over 100%, issues without weight, requests open), *Commit*. Left: everyone with their load (ours, other teams, carry-over hatched, the line at the available days) and %; right: the chosen person (default: the most loaded) with the issues of the increment, then *Carried over from <prev>*, then early requests for the increment naming them (not counted). Per issue: **Set weight** (unsized), **→ <next>** on our own epics (a box to pick the increment and edit the comment; all the epic's issues move), **Hand over…** (a box with the people not on it, least loaded after taking it first: *Priya Nair: 74% → 93%*) or **Answer** (an unanswered team request, to Requests). After a change the plan read so far is updated in place (`Service.moveEpic`, `handOver`, `setWeight`); **Commit** writes `planSnapshot` (§3.6) and shows the merge request.
- `#/load[/<scope>]`, **Team load**: scope picker, counters (booked % after the reserve, people over capacity, our initiatives / other teams split, issues without weight), one row per person (name links to their view; their domains as SME or deputy; available; a bar with our initiatives, other teams, over capacity hatched red, the line at the available days and the reserve hatched grey after it; days; load %; unsized), then *Other teams we support* (days per team) and *Our initiatives* (days per epic, who works on it). **Copy as Markdown** (`loadMarkdown`). Since v0.24 a person's absences show under *Available* (*5d away*) and as a grey part after the reserve in the bar, and the booked counter says how many days of absences were taken off. **Import absences…** (`#absence-open`) opens a panel: pick the HR export (CSV; separator `;`, `,` or tab guessed; quotes; a first line without a date in column 4 is read as headings). Columns: 1 user (a tracked username or their GitLab name, case ignored), 3 type, 4 start (MM/DD/YYYY), 5 `X` when the first day is a half day, 6 end (empty = the start day), 7 `X` when the last day is a half day, 9 comment; 2 and 8 are not read. Before saving it shows the absences and people found, the lines left out with their reason, the names not in the capacity block, and each person's days away in the current and next three quarters. **Save N absences** replaces the stored absences of the people in the file and keeps the others' (`mergeAbsences`, `Service.saveAbsences`, §3.6).
- `#/load/<scope>/<username>`, **one person**: every increment of the window as a card (load %, bar, booked of available, issues; Ctrl/Shift-click adds a card to the scope), then the scope's issues grouped by team (ours first) with status and weight, each linking to the issue in GitLab; *Where the days go* (ours, other teams, reserve, away, not yet planned) and days by status, then the person's absences in the scope (type, dates, ½ for half days, comment, working days).
- `#/board[/<scope>]`, **Team board** (read-only, Marco's choice: cards open the issue in GitLab, nothing is dragged): columns Not started, In progress, Done and Dropped (a greyed area; *Show dropped* hides it), each with its count and days; lanes by person (with the load bar; an issue shared by two tracked people shows in both lanes), by team or by epic; person and team filters.

Next steps (§13 P1c): the smaller items (P1c-4). Mockups: `capacity-planner-mockups.*` in the project files.

### 8.13 The request page (`request.html`, `src/request/`; v0.25, Marco's ask: one channel for requests)

Other teams ask the architecture team for capacity here, and nowhere else. It is a second page of Arch's build, so it is published with Arch (GitLab Pages: `…/request.html`) and shares its code (topics.yml, increments, the editor). Mockups: `single-request-mockups.*` in the project files.

- **Where it writes:** the build's variables `VITE_ARCH_GITLAB_URL`, `VITE_ARCH_FOLLOWUPS_PROJECT`, `VITE_ARCH_STANDARDS_PROJECT`, `VITE_ARCH_TOPICS_FILE` (CI variables of the `pages` job); without them, Arch's own settings in the same browser; else the sign-in asks for the address and the projects.
- **Sign-in:** **Sign in with GitLab** when the build names an OAuth application (`VITE_ARCH_OAUTH_CLIENT_ID`): authorization code with PKCE (`lib/oauth.ts`; no secret, the application is not confidential; scope `api`; the callback URL is the page's own address). GitLab answers `/oauth/token` with CORS, so the browser exchanges the code; the token (two hours) is renewed with the refresh token shortly before it runs out and is sent as `Authorization: Bearer` (a personal access token stays in `PRIVATE-TOKEN`). Also: a personal access token, and **Try it with demo data** (the fake GitLab, signed in as Elena Meier, a requester of Cards and not in the capacity block). Someone who uses Arch in this browser is signed in already (Arch's token, or Arch's demo as Marco). **Sign out** forgets the page's session. The person needs to see the follow-ups project (Guest is enough; without the Reporter or Planner role GitLab drops the label, the marker still marks it).
- **Request capacity** (`#/new`, `#rq-form`): what you need (title), team (since v0.25.1 from topics.yml's `requesters`: fixed and not editable when the person asks for one team, a list of their teams when for several, every team for the architecture team; someone topics.yml doesn't name as a requester gets *Ask your team's requesters* with each team's requesters instead of the form, `#rq-not-requester`; without any `requesters` in topics.yml: a list of every team, preselected: the team that names the person as a requester or contact, else the last one used), your epic or issue (optional), when (this quarter and the next four as chips; the next one by default), roughly how many days, needed by (optional date), priority (optional), which expertise (topics.yml's domains as chips, one or more required; their SMEs are the people booked when Arch accepts). Since v0.25.3 there is no *someone specific* field (Marco: requests are for expertise); requests stored earlier with `@usernames` in `Who:` are still read and shown by name (one GraphQL request `users(usernames:)`, `USERS_QUERY`), details (the compact editor; **rich text by default** since v0.25.1, with a Markdown / Rich text switch remembered for this page only; pasted files go to the follow-ups project). **Send request** stays disabled and says what is still needed (`requestInputProblems`); `Ctrl/⌘+Enter` sends. The form takes the whole width, in two columns at most (since v0.25.4, Marco's ask: what you need; team | your epic or issue; days | needed by; then quarter, priority and expertise each on their own line; one column below 720px); one line above it says what happens next (v0.25 first had a side pane; Marco found it too big); *What the issue will say* unfolds the lines as they will be stored. The draft is kept while typing (`arch.request-draft.v1`). Without topics.yml (not readable for the person) team and expertise are typed.
- **My team's requests** (`#/mine`, `#rq-mine`): the requests (`RequestService.list`), newest first, filtered to *Mine*, a team (default: the person's team) or *All teams*; each with its quarter, status (*Waiting for an answer*, *Accepted*, *At Quarter Planning*, *Declined*, *Closed*: `replyState`), team, author, days, domains, needed by, priority, and the architecture team's answer rendered with `MarkdownView`.

### 8.11 Component updates (`lib/components.ts`, `Topics.tsx`)

A topic with a **`baseline`** in topics.yml (in the demo: *Component updates*, cross-cutting) tracks the Java, Spring Boot and Tomcat version of every component. A component is a project in a team's GitLab group (§8.10).

```yaml
  - id: updates
    name: Component updates
    kind: cross-cutting
    sme: marco
    standard: supported-versions     # optional: the standard that explains it
    baseline:
      java: { minimum: "21", latest: "25", allowed: [{ version: "17", until: 2027-03-31 }] }
      spring-boot: { minimum: "3.5", latest: "4.0", note: latest patch within 60 days }
      tomcat: { minimum: "10.1", latest: "11.0", note: standalone (WAR) only }
```

- topics.yml is read with YAML's failsafe schema, so every value is text: `3.10` stays 3.10.
- **Reading** (`Service.scanComponents`): for every project of every team group (`GET /groups/:path/projects`), `pom.xml`, else `build.gradle.kts`, else `build.gradle`, on the default branch (`GET …/repository/files/:path/raw`); a project with only `package.json` is a Node component; at most 6 at a time. `parsePom`: Spring Boot from the `spring-boot-starter-parent` / `spring-boot-dependencies` parent, an imported `spring-boot-dependencies` BOM or `spring-boot.version`; Java from `java.version`, `maven.compiler.release/target/source` (`1.8` → 8); Tomcat from `tomcat.version` or an `org.apache.tomcat*` dependency; `${…}` resolved from `<properties>`; `<packaging>war`. `parseGradle`: the `org.springframework.boot` plugin, the Java toolchain / `sourceCompatibility` / `jvmToolchain`, `tomcat.version`, the `war` plugin. Root build file only. The reading is kept in the browser (`arch.components.v1`, by GitLab URL) and done again when a page needs it and the last one is older than 12 hours, or on **Read again**. Arch is browser-only, so there is no nightly reading.
- **Status** of a version (`versionStatus`): *current* (≥ `latest`), *behind, allowed* (≥ `minimum`), *exception* (an `allowed` line until its date), *below baseline*, *unknown*; *n/a* where it doesn't apply: no Java build, Spring Boot not used, Tomcat in a JAR (embedded, follows Spring Boot). A component's status is its worst.
- **Topic page**: the baseline (with *Propose a change*: topics.yml in GitLab), counts (current of the Java components, behind, below the baseline in N teams), its open update campaigns, and the **grid**: component (link to its build file), team, one column per technology, status; filters by team, technology and status (with a technology, the status is that technology's); select components → **Start campaign for these N** with a target (default: the technology filtered by, else the first one a selected component is below).
- **Update campaign** (`#/topics/<id>/new-campaign?check=<tech>:<min>&components=<paths>`): as §8.10, but only the teams of the chosen components, each team issue lists only its components and says how it is checked; the campaign issue carries `check`, team issues `components`.
- **Following the code** (`Service.syncUpdateCampaigns`, after every reading, and once right after an update campaign is created, from the last reading if there is one; the toast says how many teams were closed at once): a team issue whose components all meet the target (or have an exception that hasn't expired) is closed with a comment; a closed one where a component doesn't is reopened with a comment ("Reopened by Arch: x is on Tomcat 9.0.90 (needs Tomcat 10.1 or later)"). Issues marked not affected are left alone; a component that wasn't read decides nothing. The campaign page lists each component with its version and *Verified* / *Below target* / *Exception until* / *Not read*, and **Approve exception…** (date and reason, `Service.approveException`, a comment on the team issue).

## 9. Settings & browser storage

| localStorage key | Content |
|---|---|
| `arch.settings.v1` | `Settings` JSON |
| `arch.settings.real.v1` | The last settings saved for a real GitLab (not the demo). Leaving the demo fills Settings from them; without them the GitLab fields start empty. The dev server always uses port 5173 (`strictPort`), since settings are kept per address |
| `arch.capture-draft.v1` | In-progress meeting notes: `{ title, date, attendees, notes, base?, at? }` (`base` = the agenda it started from) |
| `arch.drafts.v1` | Editor drafts by key: `desc:<pid>:<iid>`, `desc:<pid>:<iid>:mine`, `comment:<pid>:<iid>`, `std:<id>`, `std:new` → `{ content, base, at, extra? }` |
| `arch.editor-prefs.v1` | `{ view, side, wrap, lineNumbers, syncScroll, rich }` (`rich` since v0.10: descriptions open in rich text) |
| `arch.nav.v1` | Folded nav groups: `{ folded: ('follow-up' \| 'meetings' \| 'domains')[] }` |
| `arch.theme.v1` | `light` or `dark`; absent = follow the computer (§8.6) |
| `arch.components.v1` | The last reading of the components (§8.11), by GitLab URL: `{ at, components, errors }` |
| `arch.request.v1` | The request page's session (v0.25): `{ kind: 'oauth' \| 'pat' \| 'demo', token?, refreshToken?, expiresAt?, as?, target? }`; absent = signed in through Arch's settings, if any |
| `arch.request-team.v1` | The team last asked for on the request page |
| `arch.request-draft.v1` | The request form while it is filled in |
| `arch.request-rich.v1` | `md` when the person switched the request page's details to Markdown (v0.25.1); otherwise rich text |
| `arch.demo-db.v11` | Fake GitLab database (demo mode only). v4 added topics.yml, team groups and their projects, topic labels, two campaigns and a Java round; v5 (v0.19) adds the capacity block and the epics with `Increment::` labels and their child issues; v6 (v0.20) adds health statuses on our epics; v7 (v0.21) answers some requests (`arch::accepted`, `arch::planning`) and lets the fake change the teams' issues (labels, comments, `/unassign`); v8 (v0.22) adds three early requests (`capacity-request`), one with lines Arch can't read; v9 (v0.24) adds `plans/absences.yml` with two absences in the next quarter; v10 (v0.25) adds a declined, closed request with its answer; v11 (v0.25.1) adds `requesters` to every team in topics.yml and makes that request Elena Meier's, for Cards; older databases are ignored |

**Legacy migration:** `migrateLegacyStorage()` runs in `main.tsx` before the first render. For each old `loose-ends.*` key it copies the value to the matching `arch.*` key, unless the new key already exists, and then removes the old key.

```ts
interface Settings {
  baseUrl: string;            // https://gitlab.example.com (trailing slashes stripped by client)
  token: string;              // PAT, scope `api`
  followupsProject: string;   // full path
  standardsProject: string;   // full path, optional (the Standards screen needs it)
  standardsFolder: string;    // default 'standards'; files at <folder>/<category>/<id>.md
  topicsFile: string;         // default 'topics.yml', in the standards repository (§8.10)
  wikiKind: 'project' | 'group';   // default 'project'
  wikiPath: string;           // '' = the standards project's wiki
  wikiPrefix: string;         // default 'standards'; wiki folder and index page slug
  categories: { key: string; label: string }[];   // default: api, react, devops, security, architecture, data
  crews: { name: string; handle?: string; lead?: string }[];   // teams; lead = usual responsible for adoption
  adoptionDays: number;       // default 30
  defaultFollowUpDays: number;// default 7
  digestIssue: string;        // weekly digest: issue number to post it on; '' = copy only (v0.8; older settings read as '')
  drawioUrl: string;          // draw.io editor; default https://embed.diagrams.net (v0.13; older settings get the default)
  refreshMinutes: number;     // background refresh interval, 0 = off; default 5 (v0.17; older settings get the default)
  demo: boolean;
}
```

New keys are filled from `defaultSettings` when an older settings object is loaded. Bump the key suffix (`.v2`) and migrate in `loadSettings` if the shape changes incompatibly.

---

## 10. Demo mode & tests

### Fake GitLab (`lib/demo.ts`)

`createFakeGitLab(initialDb?, persist=false, { as? })` (`as`: the signed-in username, default `marco`; v0.25) returns `{ fetch, db, merge(projectId, mrIid) }`. It implements:

```
GET  /user
GET  /users?username=
GET  /projects/:idOrPath
GET  /projects/:id/members/all?query=&per_page&page
GET|POST /projects/:id/labels
GET  /projects/:id/issues?state&labels(AND)&updated_after&per_page&page   (sets x-next-page)
POST /projects/:id/issues
GET  /projects/:id/issues/:iid
PUT  /projects/:id/issues/:iid   (title, description, due_date, assignee_ids, labels, add_labels, remove_labels, state_event)
GET|POST /projects/:id/issues/:iid/notes
POST /projects/:id/issues/:iid/links          (no-op)
GET  /projects/:id/repository/tree?path&ref   (blobs only; 404 for a missing folder)
GET  /projects/:id/repository/files/:path/raw?ref   (ref may be a branch or a commit id)
GET  /projects/:id/repository/commits?path&ref_name
POST /projects/:id/repository/commits         (branches copied from start_branch; create/update/move/delete; changes recorded per branch)
POST /projects/:id/merge_requests
GET  /projects/:id/merge_requests?state       (paged)
GET  /projects/:id/merge_requests/:iid
POST /projects/:id/uploads                    (multipart `file`; stored in db.uploads as base64; returns alt, url, full_path, markdown)
GET  /projects/:id/uploads/:secret/:filename  (the stored file with its type)
GET|POST       /projects|groups/:id/wikis      (?with_content=1; POST derives the slug from the title)
GET|PUT|DELETE /projects|groups/:id/wikis/:slug
POST /api/graphql   (ArchIncrementEpics, ArchEpicNote, ArchWorkItemLabels; ArchCapacityRequests since v0.25: labelled and own issues with their notes; ArchUsers since v0.25.1: names by usernames)
```

`merge()` applies a merge request's branch changes to its target and moves its commits there. In demo mode, merge requests created in the app merge automatically 30 s after creation (when listed or read), so the publish and adoption flow can be tried; seeded ones don't.

```
```

Anything else returns 404 `Demo does not implement …`.

`seedDb(today, {labels})` builds a realistic dataset relative to `today`:
- users: `marco` (the current user), `anna.keller`, `jonas.weber`, `sofia.ricci`, `lukas.brunner`, `priya.nair`
- two meetings
- three decisions
- seven actions: overdue, due today, upcoming, waiting on others, and one closed
- four adoption issues and one closed old action
- the standards repository with four standards (API, React, DevOps, Security), their commit history, an open change (React 1.1 in review), and a project wiki that is up to date except the container baseline (wiki 1.0, file 2.0)
- an adoption cycle for API error format v1.0 (Payments adopted, Onboarding overdue, Data open) and one for Container image baseline v2.0 (Payments)
- a group `architecture` (id 20) with an empty group wiki

Projects: `architecture/follow-ups` (id 11) and `architecture/standards` (id 12).

### Tests (`tests/*.test.ts`)

- `dates`: every token form against a fixed Wednesday, `2026-11-18`.
- `parser`: assignee forms, defaults, decisions, standards to write, false-positive guard, details collection.
- `model`: marker idempotence.
- `service` (against the fake): label bootstrap; end-to-end meeting capture (a STANDARD line becomes a "Write standard" action); unknown-assignee resilience; nudge (counted from the later of today and the due date).
- `standards.test.ts`: versions; file round trip (quoting, owner normalisation, lenient parsing); paths and slugs; wiki page and index; catalog with wiki state and proposals; new standard → merge → publish → index; change with major bump and category move (old wiki page removed) and history; stale-version refusal; adoption cycles (per-team issues, what changed, unknown user, superseding, duplicate refusal); group wiki; unreadable wiki; CI sync (publish, prune, no-op, force, missing token).
- `prep.test.ts`:
  - every update form, plus lines that must *not* parse as updates
  - `updateNote` stripping
  - `parseMeeting` separating items from updates
  - series naming and attendee resolution
  - `buildPrep` for a recurring meeting and for a 1:1 with teams (adoption issues)
  - agenda and notes rendering, including that untouched agenda notes parse to nothing
  - a capture that creates and updates at once, covering every op (ADOPTED on an adoption issue) and a 404
  - the rejection cases
  - quick-add updates with reassignment
- `topics.test.ts`: also the people list: `topicsPeople` (SMEs, deputies, contacts, each once) and `loadPeople` (every member, topics.yml people GitLab knows, unknown ones left out).
- `absences.test.ts`: the CSV (quotes, separators, MM/DD/YYYY only, headings, lines left out, unknown people, half days, empty end), replacing per person, working days (weekends, half days, across quarters), available after absences and the reserve (capped), the stored file both ways, and against the fake: read with the plan and saved.
- `quarter.test.ts`: the next quarter per person (booked, carry-over with and without, requests, early requests), hand-over candidates, the notes, the plan file (new, another increment, replaced, broken YAML kept as comments), and against the fake: moving our epic (cache and GitLab), hand-over, weight, commit (the open merge request updated), a refused move.
- `capacity.test.ts`: increments (quarters, shifting, dates, the window, the label); the `capacity:` block (demo, shares, problems, no block); status from closed / `status::Done` / `status::In Progress`; person and team load (reserve override, shared issues, unsized, dropped not booked), days by team, Markdown; scopes (several quarters, Now); the overview (everything adds up, by domain and team, our epics with done % and health, Markdown, Publish to wiki creating then replacing the group wiki page); requests (other teams' open issues only, their answers, load with and without, the note with `/unassign`, answering through the fake: label replaced, comment, decline unassigns, the cached plan follows); early requests (the template's lines and placeholders, problems, who is booked, load if accepted, read with the follow-ups issues, the template's merge request reused, accept, decline closes, close); the GraphQL mapping (sub-epics skipped, health status); `loadPlan` against the fake (one request per group, cached until cleared, the too-complex fallback, an unreadable group reported).
- `requests.test.ts` (v0.25): who may ask (v0.25.1: requesters as a list or a line, an empty list reported, each person's teams, the architecture team and no requesters at all may ask for any, the problem shown on Requests); the request description and its round trip through `parseEarlyForm` (needed by, priority, a line break in a field), what's missing, the quarters offered, a request known by its marker without the label, the answer read back (latest marked comment, no quick actions), and against the fake: a team member sends a request, Arch sees and accepts it, the team reads the answer; a Guest's request without its label; a project the person can't see; PKCE (RFC 7636's example), the authorize address, renewing the token and the Bearer header.
- `migration.test.ts`: legacy storage keys.
- `theme.test.ts`: stored theme values, `data-theme`, and `isDark` with and without a choice.
- `rich.test.ts`: exact round trip of untouched text (incl. blank lines and trailing newlines); Markdown blocks for footnotes, reference links, titled alerts and HTML; callouts and `<details>` read, kept and rewritten; changing a callout's kind, leaving it with `Ctrl/⌘+Enter`, Enter in a summary, a MUST rule; tasks, table alignment and cell line breaks; house style for edited blocks; escaping that reads back the same; only the edited block rewritten; pasted Markdown; table bar (sort, align, add row, header kept, move) and list switching.
- `mermaidEdit.test.ts`: reading the flowchart and sequence templates; renaming (with quotes for syntax characters), shapes, next step, connect, deleting a box (its arrows go, the other box keeps its definition), arrow text, line, flip and delete (boxes stay), ids with `_`; participants renamed by alias (also when only used in messages), added, deleted with their messages; messages added, edited, flipped, call/reply, deleted; states renamed (everywhere, or by `state "…" as`), next state, connect, transitions labelled, flipped, deleted, states deleted; entities renamed (refusing duplicates), attributes added, relationships added, labelled, cardinality changed, deleted; C4 elements and relations read, edited, added, flipped and deleted.
- `mermaid.test.ts`: diagram type names, the templates, and error explanations (sequence message without “:”, an error at the end put on the last line, unknown type, ER label, long token lists, Langium messages).
- `uploads.test.ts`: paste/drop: files uploaded only when the paste holds no text, screenshot names, image and file Markdown; upload and download through the client and the fake; the upload link forms (`/uploads/…`, `/-/project/<id>/uploads/…`, `<group>/<project>/uploads/…`, other sites left alone); uploads rendered as `img[data-upload]` with no `src`; the draw.io embed URL, the exported data URI to a file, the file name.
- `editor.test.ts`: renderer (blocks, escaping, markers dropped, item references, alerts, tables, line offsets, outline, word count); diff and collapsing; tables; Markdown, meeting and standard checks; marker split/join and task toggling (including moved lines and a vanished task); meeting preview cards; slash menu per mode and `due:` suggestions; ticking a task against the fake while someone edited the issue, with markers and history notes kept.

**Rule:** new parser or date behaviour needs a unit test. A new service use case needs a fake-backed test, and any new endpoint must be added to the fake.

### Browser tests (`e2e/`, Playwright)

They run against the built app in demo mode, so they need neither GitLab nor network. `e2e/fixtures.ts` gives every test:
- a fresh demo workspace (new browser context, "Try it with demo data") with the clock fixed at **2026-11-26 09:00, Europe/Zurich**, so the seeded follow-up dates are always the same;
- `demo`, which reads and changes the fake GitLab's database through `window.__archDemo` (demo mode only), e.g. to edit an issue "in GitLab" behind the app's back;
- an automatic guard that fails the test if the page logs an error or throws;
- helpers `typeAtEnd` (type into a CodeMirror editor), `editorText`, `toast` and `pick` (click a completion: CodeMirror ignores Enter for a moment after the list opens, so tests click).

Covered:
- `meeting.e2e.ts`: capture with attendee chips, the Arch toolbar, `@` completion, card preview, Items tab, status bar and `Ctrl/⌘+S`, then the meeting in Meetings and the issues in "GitLab"; an unknown `@user` (highlight, Checks tab, panel badge, partial save; the failed line stays with its error, survives a reload, and once fixed is added to the same meeting); notes from Prepare (series hint, Changes against the agenda, ticking an agenda item in the preview turns it into DONE and closes the item); the draft surviving a reload, and Cancel discarding it; adding an action to a saved meeting (linked, assigned, in its Outcomes, the line in its Notes) and that text surviving a reload as a draft.
- `items.e2e.ts`: quick look task tick (saved, markers kept); ↑/↓, Enter, ←/→ and Esc; `E` opening the description editor without typing the key, `#` completion, save with markers and history; the edit conflict (Compare, Load their version; Save mine anyway); a comment that pushes the follow-up and closes the action; nudge; deep links and an unknown number.
- `quickadd.e2e.ts`: `/` focuses Quick add; `@` and `#` suggestions; an action added with owner and date; an unknown `@user` flagged; `DONE #7` closes the item. `items.e2e.ts` also checks that the nudge message is the editor (focus, `#` suggestion, text in the posted comment).
- `diagrams.e2e.ts`: the demo flowchart in #9 is drawn, with **Code**/**Diagram** to switch to the source and back; a flowchart inserted from `/` is drawn in the editor's preview, and a broken one shows the error; in rich text, `/diag` lists the templates with a preview, a sequence diagram opens beside its code, a message without “:” is explained with its line marked and the last good drawing kept, Done and Esc show the drawing only, Edit diagram opens the code again, and the saved Markdown is the fenced block.
- `uploads.e2e.ts`: a pasted screenshot and a dropped CSV are uploaded and linked in Markdown, a paste with text uploads nothing, the preview shows the image from a blob URL and the saved description has the link; in rich text a pasted image shows in place and is saved as `![name](/uploads/…)`.
- `diagram-click.e2e.ts`: in rich text, a flowchart box renamed by double-click, + Next step with its text typed at once, an arrow's text, a shape, Connect to…, and the saved Markdown; a sequence participant renamed, a message deleted, a message added with + Message to…, a reply made a call, and a double-click away from the boxes opening the code; a state renamed, + Next state, a transition's text; an entity renamed, + Attribute, a relationship's cardinality; a C4 element's description, a relation's text and Flip; the bar staying open after a flip or + Next state, Cancel and Esc undoing them, OK keeping a flip and the text; a flipped flowchart arrow staying selected and Cancel undoing it and its line.
- `refresh.e2e.ts`: an item closed "in GitLab" stays in Waiting when you come back within a minute and leaves it when you come back ten minutes later, with *Updated just now*; the Settings choices.
- `drawio.e2e.ts`: with a stand-in for embed.diagrams.net (routed, same postMessage protocol): in Markdown, Cancel changes nothing, Save & Exit uploads the drawing and links it on its own line, the preview shows it from a blob URL, and with the cursor on its line draw.io opens that drawing and saving replaces the link; in rich text the drawing shows and **Edit in draw.io** replaces it, and the saved description links the second drawing.
- `seed.test.mjs` (unit): the test-GitLab seeder against a small in-memory GitLab: what it creates, that a second run and `--dry-run` change nothing, that its topics.yml and build files read without problems, the late follow-ups (an overdue action owned by `--member`, Cards × Java late in the matrix, labels in Arch's colours, nothing added twice, an unknown member refused), and the message when the top-level group is missing.
- `nav.e2e.ts`: the groups (Planning when topics.yml has a capacity block), a domain's and the matrix's badges, Standards under Domains; folding a group survives a reload; the meeting actions are the top bar's last buttons, after ↻, and + Meeting notes opens Capture pressed; `g x`, `g b`, `g c`, `g q`, `g i` and `g m` jump; Prepare and Settings (through the @name menu); the theme menu sets `data-theme` and the dark variables, survives a reload, and closes on Escape and a click outside.
- `rich.e2e.ts`: switching a description to rich text, a callout shown as a box, Markdown shortcuts (heading, task, bold), an `@` suggestion picked, a table from `/` filled with Tab, then column deleted, sorted and aligned from the table bar; the saved Markdown keeps the untouched text exactly; the choice survives a reload and Markdown shows the same text; pasting a spreadsheet range (table) and Markdown text; changing a callout's kind and a code block's language, a collapsible section, removing a link from its popover, with untouched blocks saved as written; posting a comment in rich text; a new initiative written in rich text, seen again in Markdown, its text in the campaign and a team issue; a MUST rule in a standard in rich text, seen again in Markdown.
- `digest.e2e.ts`: the weekly digest from the nav: summary counts, the rendered sections, the Markdown view with full references, and no Post button without a digest issue.
- `updates.e2e.ts`: the version grid (12 components, statuses, filters); selected components start an update campaign (title, teams, one team issue per team with only its components, markers); Read again closes and reopens team issues as the code changes; an approved exception counts.
- `planning.e2e.ts`: Team load for the current increment (rows, load, unsized, over capacity), another increment, one person's view (cards, issues by team and status); the Team board (columns, Dropped area and its switch, person filter, lanes by team and by epic, cards open GitLab in a new tab); several quarters and Now; the Capacity overview (counters, where the days go, teams, our initiatives with health, Publish to wiki, a quarter column opens that quarter); Requests (counts of the request page's requests, the assignments folded with their count, load without and with, a decline needs a reason and removes the row, Quarter Planning, Accept selected, Team load follows); requests in the follow-ups project (three, problems shown, accept, Close); Quarter planning (27Q1 by default, carry-over and requests tagged, untick carry-over, move our epic to 27Q2, set a weight, hand over to Priya, commit).
- `request.e2e.ts` (v0.25): on the request page, signed in through Arch's demo, sign out and try it as Elena Meier; her one team (Cards) fixed, Send disabled until the form is complete, the stored lines; the request under *My team's requests* (and the declined one with its answer); in Arch it waits on Requests with its priority and is accepted; back on the request page it shows as accepted with the message. a person picked by name and the details typed in rich text (stored in the issue); Marco (architecture team) may pick any team; someone who isn't a requester gets the list of requesters instead of the form.
- `topics.e2e.ts`: portfolio (My topics by default, all topics, the nav); a topic page; the matrix (a late cell's items, Remind mentions the contact and keeps the date); a campaign (not affected needs a reason, fixed; the counts); a new campaign (the lead domain's tag keeps the form, names in the people list, which holds every project member, and next to the lead, issues per chosen team, contact, components, labels); changing an item's topics.
- `standards.e2e.ts`: a major change with a rule from `/`, the version shown, the body and whole-file diffs, the merge request in "GitLab"; refusal without a changelog note; a new standard refused while the template's placeholders are left; the banner for another open proposal; a new standard's draft kept when leaving.

Selectors are the ids and `data-*` attributes the screens already have (`#capture`, `#cap-editor`, `#item-screen[data-iid]`, `#desc-save`, `#std-submit`, `[data-view]`, `[data-tab]`, …): keep them stable, or update the tests with them.

**In GitLab CI/CD** (`.gitlab-ci.yml`): two parallel jobs on merge requests and branch pushes. `unit` runs on `node:22` (unit tests with a JUnit report, then `npm run build:sync`); `e2e` runs on `mcr.microsoft.com/playwright:v1.64.1-noble`, which already contains the browser, and keeps `test-results/` (traces and screenshots of failures) for a week. Both reports appear in the merge request's test summary. Constraints:
- The runner needs the Docker executor. Where runners can't reach Docker Hub or `mcr.microsoft.com`, use the company registry's mirror or dependency proxy (e.g. `image: $CI_DEPENDENCY_PROXY_GROUP_IMAGE_PREFIX/node:22`).
- The Playwright image tag must equal the `@playwright/test` version, which is therefore pinned exactly in `package.json`; upgrade both together.
- `npm ci` needs the npm registry (or the company's npm mirror via `.npmrc`).

Not covered yet: a real GitLab instance; Firefox and Safari; narrow windows; dark mode is only checked through its variables, not with screenshots.

---

## 11. Invariants & conventions for contributors

1. **Data compatibility first.** These are read back from existing data: label names (§3.1); the marker format and keys (§3.2); a meeting's `### Updated` lines; the standard file format (front matter keys, `## Changelog` table) and paths (§3.4); the wiki page marker `<!-- arch:standard id=… version=… -->`; the merge request marker `<!-- arch:proposal … -->`. Changing them needs backward-compatible parsing or an explicit migration. `lib/standards.ts` is also bundled into the CI sync that runs in the standards repo, so keep it dependency-free and keep the CI script and the app on the same version.
2. **GitLab is the only store.** Don't add a backend or database. Per-browser conveniences may use localStorage (wrapped in try/catch) with a versioned key.
3. **Security.**
   - Issue content can be written by anyone with project access, and the page holds a PAT. It is rendered only through `editor/markdown.ts` (which escapes everything first and emits a fixed set of tags; links only `http(s):`/`mailto:`, images only `http(s):`/`data:image`) **and** `MarkdownView`, which passes the result through DOMPurify. Never put issue text into `dangerouslySetInnerHTML` any other way.
   - If you add GitLab's `POST /markdown` as a renderer, sanitise its HTML the same way (GitLab Everything's `sanitizeGitLabHtml` is the model).
   - Never send the token anywhere except `settings.baseUrl`.
4. **Pure core.** Keep `parser`, `dates` and `model` free of I/O and React. Put GitLab orchestration in `Service`. Components call the service through `run(...)` and merge results with `upsert(...)`.
5. **Single assignee.** Code reads `assignees[0]` and writes `assignee_ids: [id]`. Multi-assignee support is a deliberate enhancement (§13), not an accident to "fix" piecemeal.
6. **Local dates only.** Use `todayIso()` and the `dates.ts` helpers. Never use `toISOString().slice(0,10)` for calendar dates (UTC drift).
7. **No UI library.** Extend `ui.tsx` and `styles.css`; use the CSS variables; keep both light and dark themes working.
8. **No blocking dialogs** (`alert`, `confirm`, `prompt`). Use the double-click pattern or inline confirmation.
9. Keep `README.md` (user-facing) and this spec (contributor-facing) in sync with behaviour.

---

## 12. Known limitations / technical debt

| # | Limitation | Notes |
|---|---|---|
| L1 | Closed actions and adoption issues older than 90 days are not loaded | By design for speed. Cycles of old versions may look incomplete. A history/search view would need a separate paged query |
| L2 | Single assignee only | §11.5 |
| L3 | ~~Descriptions are plain text~~ | Fixed in v0.4: rendered Markdown (§8.9). The renderer is a subset: math is shown as code. Mermaid is drawn since v0.4.3 |
| L4 | ~~Editing a saved meeting's notes doesn't create items~~ | Fixed in v0.7: **+ Add items** on the meeting's full screen. Editing the notes directly still treats new `ACTION:` lines as text |
| L5 | Quick-add items have no meeting link | Use **+ Add items** on the meeting instead (v0.7) |
| L6 | ~~No polling or live updates~~ | Fixed in v0.17: background refresh every few minutes while visible (§5). Not live: a change shows at the next check |
| L7 | `captureMeeting` creates items sequentially | ~3 requests per item; fine for <30 items. Could be parallelised with a concurrency limit |
| L8 | ~~Partial failure leaves a meeting with fewer outcomes~~ | Fixed in v0.7.1: the failed lines stay in Capture to fix and add to the same meeting (§8.4) |
| L9 | Teams are matched by **name** | Renaming a team in Settings starts a new history: earlier adoption issues keep the old name, so "what changed since the last adopted version" restarts. A stable team id in the `team` marker would fix it |
| L10 | The PAT lives in localStorage | Acceptable for a personal tool. OAuth (PKCE) would be better for wider use |
| L11 | ~~`GitLab.projectMembers` is unused~~ | Used since v0.4 by `@` completions; since v0.18.2 the `#users` people list and attendee resolution use all project members too |
| L12 | The "overdue" stat tile has no click target | Could filter Focus to overdue only |
| L13 | Checked once against GitLab.com Free (2026-12-09, test group `arch-pilot-marco`): labels, capture, standards wiki, a new standard's merge request, teams, version grid, update campaign close/reopen, Remind and Nudge (the last two through the service, since the test group had no late team and one member). The tests run against the fake | Not yet tried for real: a change to an existing standard; Remind and Nudge from the UI (the seed makes them show since v0.13.1) |
| L14 | `tsconfig` includes tests; `vite.config.ts` casts `test` with `as any` | Could switch to `vitest/config` `defineConfig` |
| L15 | Decision supersession isn't modelled | "We changed our mind" is just a new decision |
| L16 | Series are matched by title only | Renaming a recurring meeting starts a new series. A `fu:series=<key>` marker would make this explicit |
| L17 | ~~Attendee resolution only knows users seen in loaded items~~ | Fixed in v0.18.2: project members and the people in topics.yml are known too |
| L18 | "On my side" is a heuristic | It can miss items (no author, mention or shared meeting) and include loosely related ones; the user unticks them |
| L20 | Comments can't be edited or deleted in Arch | Do it in GitLab |
| L21 | The editor adds ~200 kB gzipped (CodeMirror with the HTML/CSS/JS grammars that Markdown embeds) | Split into its own cached chunk; could be lazy-loaded on first edit |
| L27 | Uploaded images need GitLab 17.4 or later | They are downloaded with `GET /projects/:id/uploads/:secret/:filename` (17.4+); on older GitLab an uploaded image shows its alt text with the error as its tooltip. Relative `/uploads/…` links are read against the follow-ups project |
| L27 | Rich text joins the lines of a paragraph you edit | A soft line break inside a paragraph becomes a space when that paragraph is rewritten (GitLab shows both the same); untouched paragraphs keep their lines. Pasted lists inside a list item are merged into it |
| L28 | The rich text chunk is ~390 kB (~135 kB gzipped) | ProseMirror plus markdown-it; loaded only when someone switches to rich text |
| L19 | The meeting's own notes keep the agenda text as typed | `- [x] #7` stays in the notes; the authoritative record is `### Updated` and the comments on each item |
| L29 | The request page's sign-in is untried on a real GitLab (v0.25) | OAuth tokens go in `Authorization: Bearer`, which some company proxies drop (the reason Arch sends a PAT in `PRIVATE-TOKEN`, v0.19.1); the page then fails to read the project. A personal access token still works there |

---

## 13. Enhancement backlog (suggested priority)

Each entry: **goal**, then a sketch of the approach. Effort: S = hours, M = a day or two, L = more.

### Where things stand (keep this current at the end of every session)

*Last updated 2026-12-14, after v0.25.*

- **Built:** everything up to v0.9.1 (changelog, §15): capture, follow-up, standards with adoption, topics, team matrix, campaigns, component updates, adding to a saved meeting, retrying failed lines, the weekly digest, the grouped navigation, a light/dark theme menu, rich text editing of descriptions, comments, standards and campaign texts, Mermaid diagram templates, draw.io drawings, pasted and dropped files, click to edit flowcharts, sequence, state, entity relationship and C4 diagrams, background refresh, meeting actions in the top bar, a people list with every project member. 171 unit tests, 55 browser tests, GitLab CI.
- **Done: the first run against a real GitLab (L13).** In the test group `arch-pilot-marco` on GitLab.com (Free) every flow worked, with two bugs fixed in v0.6.1: an `@user` who isn't a project member was silently left unassigned, and a new update campaign waited for the next reading before closing teams already done. Smaller findings were L23 to L26, fixed in v0.13.1.
- **Done since:** v0.7, add items to a saved meeting (P1-4); v0.7.1, retry failed drafts (P1-5); v0.8, weekly digest (P1-1). The plan agreed on 2026-12-09 is complete. v0.8.1 renamed topics to domains in the UI (data unchanged); v0.9 reorganised the navigation (Option B of the sidebar mockups); v0.9.1 added the theme menu on @name (Option C of the theme mockups; the dark palette stays graphite, a warm dark was mocked up but not chosen). v0.10 added rich text for descriptions (option A of the rich text mockups, step 1: switch, table bar, Markdown shortcuts, paste). v0.11 finished rich text (step 2, P2b): callouts and collapsible sections as boxes, link popover, code language menu and live diagrams, rich text in comments and standards.
- **Diagrams (agreed with Marco on 2026-12-09):** v0.12 is Mermaid step one (templates, diagram first in rich text, errors explained; mockups `mermaid-mockups.*`). v0.13 is **draw.io diagrams** (done, P2c). Clicking on a Mermaid drawing to edit it (mocked up, put aside) was built in v0.15 after Marco reached for it in real use: flowcharts and sequence diagrams, in rich text; v0.16 adds state, entity relationship and C4 diagrams (Marco's pick).
- **Small fixes (v0.13.1, Marco's pick):** L23 to L26 done: the seed adds late follow-ups (and `--member`), Nudge counts from the later of today and the due date, template placeholders block a standard's merge request, domain and severity labels get colours.
- **Paste or drop (v0.14, Marco's pick):** images and files pasted or dropped into the editors are uploaded and linked (L22, item 20 done).
- **Background refresh (v0.17, Marco's pick, 2026-12-10):** from a ranked list of daily-use improvements (owner and attendee autocomplete P1-6, background refresh P3-14, agenda as an issue P1-6b, search P3-15, supersession P2-8, reminders P1-3, P1b-22, overdue tile L12), Marco chose background refresh alone.
- **Meeting actions in the top bar (v0.18, Marco's ask, 2026-12-10):** + Meeting notes and Prepare left the sidebar for the right end of the top bar, after *Updated* and ↻ (option A of `meeting-actions-mockups.*`; B, with *Updated* under the title, was not chosen).
- **Capacity planner (v0.19, Marco's ask, 2026-12-13):** brainstormed and mocked up with Marco (`capacity-planner-mockups.*`: overview, team load, person, board, requests, quarter planning). Built in four steps; step 1 is done: the `capacity:` block, Team load, one person's view and a read-only Team board, read with GraphQL (Marco's rule: prefer GraphQL, mind performance) from the teams' conventions (§3.6).
- **Planner on the real GitLab (v0.19.1, v0.19.2):** after the token fix Marco confirmed it reads his groups. v0.19.2 lets the planner screens show several quarters or **Now** (this quarter plus work in progress elsewhere), for the round with the team. v0.20 is step 2: the Capacity overview for management, with Publish to wiki (the group wiki of `capacity.group`).
- **Requests (v0.21):** step 3, answers written to the teams' issues (label and comment; decline unassigns). Only tried against the fake: try it on the real GitLab on one issue first, with Marco's go.
- **Early requests (v0.22):** the *Capacity request* issue template (Arch proposes it in a merge request) and early requests on the Requests screen.
- **Quarter Planning (v0.23):** step 4, the last of the agreed build order: the planner is complete. Its writes (epic moves through GraphQL `createNote`, hand-over, weight, the plan file) are tried only against the fake: try one of each on the real GitLab first.
- **Absences (v0.24, Marco's ask, 2026-12-14):** an HR export (CSV) imported on Team load into `plans/absences.yml`; absences come off each person's days per increment before the reserve. Only tried against the fake. Public holidays aren't known: keep `days` per increment net of them.
- **One channel for requests (v0.25, Marco's ask, 2026-12-14):** the request page (`request.html`, §8.13), published with Arch on GitLab Pages: other teams sign in with GitLab (OAuth with PKCE) or a token, fill in one form and follow the answers; it writes a `capacity-request` issue in the follow-ups project. Requests lists these; assignments without a request are folded; the issue template is retired. Mockups `single-request-mockups.*`. Not yet tried on a real GitLab: it needs the `pages` job's variables and a GitLab OAuth application (README). Open: Accept choosing who and how many days and opening the issue on the team's epic (mocked up, not built).
- **Next:** not decided; candidates are the smaller planner items (P1c-4) and the earlier backlog (P1-6 owner autocomplete, P1b-22 nightly build files). Open question: are increments calendar quarters (assumed)?
- **Repository:** `arch-v0.4` holds v0.4 to v0.6 and is to be merged into `main`; new work goes on a branch per feature. `CLAUDE.md` has the working rules.

### P1: makes daily follow-up better

1. ~~**Weekly digest**~~: done in v0.8 (§8.2). Possible follow-up: a scheduled GitLab CI job that posts it every Monday with `buildDigest` in Node, like the wiki sync.
2. ~~**Per-person 1:1 view**~~: done in v0.2 as Prepare with "Prepare 1:1" (§8.7). Possible follow-up: a `#/person/<username>` deep link that opens Prepare for that person.
3. **Browser reminders (S).** Use the Notification API while the tab is open: alert once a day for items due today and overdue. Keep "last notified" per IID in localStorage.
4. ~~**Add to existing meeting**~~: done in v0.7 (§8.3b).
5. ~~**Retry failed drafts**~~: done in v0.7.1 (§8.4).
6. ~~**Assignee autocomplete from project members**~~: done in v0.4 (`@` completions) and v0.18.2 (the people list and attendees; L11, L17).
6a. **Explicit series (S).** Write `<!-- fu:series=<key> -->` on meetings created from Prepare, and let Prepare rename or merge series (L16).
6b. **Agenda as a pre-meeting issue (S).** Optionally create the upcoming meeting's issue at prep time, in the open state with the agenda, and let Capture fill that issue instead of creating a new one.

### P1c: capacity planner (agreed with Marco on 2026-12-13; step 1 done in v0.19)

1. ~~**Capacity overview for management (M).**~~ Done in v0.20 (one page per scope, Publish to wiki to `capacity/<scope>` in the group wiki). Left: a nightly CI job that refreshes the page, and a whole-year scope. Was: one page per increment and for the year: where the team's days go (our initiatives, other teams, reserve, not yet planned), by domain, by team supported, the year at a glance (planned against available), our initiatives with done weight and the epic's health status. **Copy as Markdown** and **Publish to wiki** (a page such as Architecture/Capacity), so management reads it in GitLab without Arch; a CI job like the wiki sync could refresh it nightly.
2. ~~**Requests (M).**~~ Done in v0.21; early requests from the issue template in v0.22. Was: New assignments of a tracked person on a team's issue under an epic, not yet answered, with what accepting does to the person's load; **Accept**, **Talk at Quarter Planning**, **Decline** (with a reason; removes the person) written back to the team's issue as a comment and a label (`arch::accepted`, `arch::planning`, `arch::declined`). Early requests without a team issue from a "Capacity request" issue template in the follow-ups project. First write to the teams' groups: ask Marco before trying it on the real instance.
3. ~~**Quarter Planning (L).**~~ Done in v0.23 (no automatic balancing suggestion yet; early requests shown, not counted). Was: The ceremony in steps (capacity, carry-over, balance, commit): next increment per person, issues not done in the ending increment, unsized issues, open requests; move our own epics to another increment (their Increment label), hand an issue to someone else; **Commit** writes the agreed plan (`plans/<year>.yml`) through a merge request, to compare later.
4a. **Request page, next (v0.25 mockups):** **Accept** that picks who takes a request and how many days each, and can open the issue under the team's epic assigned to them (with the weight); look up the epic link on the form (its increment fills *When*); a nudge for assignments without a request.
4. **Smaller:** a balancing suggestion on Quarter planning (moves that bring everyone under 100%); per-quarter capacity: absences done in v0.24, public holidays per quarter still not; compare a committed plan with what happened; a badge on Team load (people over capacity, needs the plan read on connect); *carried over* on issues whose epic moved increments; board write-back (drag to set `status::In Progress`, or close with or without `status::Done`; Marco chose read-only for now).

### P1b: topics and component updates (left from the v0.5 and v0.6 mockups)

22. **Nightly reading of the build files (M).** A scheduled GitLab CI job, like the wiki sync, that runs `scanComponents` and `syncUpdateCampaigns` in Node with a bot token, so update campaigns follow the code without anyone opening the page.
23. **More build files (S).** Maven and Gradle sub-modules, Gradle version catalogs (`gradle/libs.versions.toml`) and versions in `gradle.properties`.
24. **Add to the next round (S).** From a campaign, a late matrix cell or a component: put it on the next round's agenda (Prepare with a preset), as in the mockup.
25. **Renovate merge requests in the version grid (S).** Open merge requests by the Renovate bot per component, shown next to its versions.
26. **Exceptions asked for by teams (S).** A team asks for an exception (date and reason) from its issue; the campaign lead approves it in Arch. An expired exception reopens the team's issue with a comment.
27. **Per-team deadlines (S).** Extend one team's deadline in a campaign (its issue's due date), shown as "extended" on the campaign page.
28. **Check in with late teams every N days (S, needs 22).** The New campaign option from the mockup: a scheduled reminder on late team issues.

### ~~P2b: rich text, step 2~~ (done in v0.11)

1. **Callouts and collapsible sections as boxes (M).** Read `> [!NOTE]`… and `<details>` into their own nodes (title, body) instead of Markdown blocks; **+ Insert** and `/` create them.
2. **Link popover (S).** Hovering or putting the cursor in a link shows its address with Open, Edit and Remove.
3. **Code blocks (S) and diagrams (M).** A language picker on the block; Mermaid drawn live under its code (reuse `diagrams.ts`), code one click away.
4. **Rich text elsewhere (M).** The comment composer and the standard editor (the standard's body only; front matter and changelog stay as they are).

### ~~P2c: draw.io diagrams~~ (done in v0.13)

Like GitLab's diagrams.net integration ([admin docs](https://docs.gitlab.com/administration/integration/diagrams_net/)): **+ Insert ▸ draw.io diagram** opens the diagrams.net editor in a frame (URL in Settings, default `https://embed.diagrams.net`; talk to it through `postMessage`, checking the origin), saves the drawing as an SVG with the diagram inside, uploads it to the project (`POST /projects/:id/uploads`, in the fake too) and inserts the image; clicking a draw.io image offers **Edit in draw.io** (works for diagrams made in GitLab and back). Needs showing images uploaded to private projects with the token (fetch to a blob URL), which also closes L22 for pasted screenshots.

Possible later Mermaid steps: completions in Mermaid code (node names, arrow types), full screen with zoom and Copy SVG / Download PNG, a warning for diagram types an older GitLab can't draw. Click to edit on the drawing is done (v0.15, v0.16 for state, ER and C4); dragging from a + handle to connect, editing ER attributes on the drawing, and other types (class, Gantt, mind map) could follow.

### P2: richer standards and decisions

7. **ADR export for decisions (M).** "Write ADR" on a decision: a template pre-filled from the decision and its meeting, proposed through the same branch + merge request flow into a configurable `adr/` folder (`NNNN-slug.md`). Generalise `StandardsService.openProposal` into a document-proposal helper.
8. **Decision supersession (S).** A `fu:supersedes=<iid>` marker plus a UI action "Supersede…". The log shows superseded decisions struck through with a link to the replacement.
9. **Adoption evidence and exceptions (S).** Let a team close its adoption issue with a link to the MR that adopted it, or ask for an exception (a label or marker `outcome=exception` with a reason), shown in the cycle.
10. **Adoption issues in the teams' own projects (M, optional).** Create each adoption issue in the team's project (a project per team in Settings), linked back, so it lands on their board. The catalog would then query several projects.
11. **Read-only catalogue for teams (S).** A public page (or the wiki index, which exists since v0.3) listing standards by category with versions and each team's adoption state.

### P3: platform & scale

12. ~~**Markdown rendering**~~: done in v0.4 with the ported renderer (§8.9). Possible follow-up: GitLab Everything's "Portal / GitLab" renderer switch using `POST /api/v4/markdown`, for math and exact GitLab output (Mermaid is drawn in Arch since v0.4.3).
13. **Multi-assignee (M)** for Premium instances: model `assignees: GlUser[]`; Waiting groups by each assignee (L2).
14. ~~**Background refresh (S).**~~ Done in v0.17 (§5).
15. **History & search (M).** A paged search across all closed items, using GitLab `search` or `issues?search=` (L1).
16. **OAuth PKCE login (M)** as an alternative to the PAT (L10).
17. **Integration into GitLab Everything (M).** The `lib/` folder is framework-free, so it can be published as an internal package or copied as a module in Marco's existing GitLab portal.
18. ~~**E2E tests**~~: done in v0.4.1 (§10). Possible follow-ups: Prepare, Waiting and the adoption-cycle form; Firefox/WebKit projects; a narrow-window and dark-mode pass with screenshots.
20. ~~**Uploads in the editors (S).**~~ Done in v0.14.
21. **Lazy-load the editor (S).** `import()` the editor chunk on first use of a full-screen screen (L21).
19. **Import from calendar (L).** Pre-fill meeting title, date and attendees from an Outlook/ICS export or a connector.

---

## 14. Glossary

| Term | Meaning |
|---|---|
| Team (crew) | A delivery team; one GitLab group. Listed in topics.yml with a contact per topic, or (without topics.yml) in Settings with an optional handle and usual responsible person |
| Domain (topic) | Called *domain* in the UI, *topic* in topics.yml, labels and code. A decentral subject (Java, REST services …) driven by an SME across the teams, or a cross-cutting one (Vulnerabilities) driven through campaigns |
| SME | Subject-matter expert who drives a topic: rounds, standards, initiatives |
| Campaign / initiative | One issue per concerned team, tracked together; "initiative" on decentral topics, "campaign" on cross-cutting ones. Same thing in GitLab |
| Round | A topic's recurring meeting, matched by title |
| Remind | A GitLab comment that @-mentions the assignee, without moving the date |
| Component | A project in a team's GitLab group; for updates, its root pom.xml or build.gradle |
| Baseline | The supported versions of Java, Spring Boot and Tomcat, per topic in topics.yml |
| Update campaign | A campaign with a target (`check`) that Arch checks against each component's build file |
| Follow-up date | The GitLab `due_date` of an action: when Marco should next check on it, not necessarily the assignee's deadline |
| Waiting on others | An open action or adoption issue assigned to someone other than the current user |
| Nudge | A GitLab comment that @-mentions the assignee, plus pushing the follow-up date out |
| Draft (parser) | An item parsed from text but not yet created in GitLab |
| Outcomes | The list of items appended to a meeting issue's description |
| Series | Meetings sharing a title (without the date), e.g. every "Architecture Board" |
| Standard | A versioned document in the standards repository, mirrored to the wiki. Independent of adoption |
| Adoption cycle | The adoption issues of one version of a standard, one per team |
| Proposal | An open merge request that creates or changes a standard |
| Update (parser) | A line that changes an existing item: DONE / DROP / UPDATE / PUSH / ADOPTED `#iid` |
| Agenda | Output of Prepare: shareable markdown, or notes that seed Capture |

---

## 15. Changelog

| Version | Date | Changes |
|---|---|---|
| v0.25.5 | 2026-12-16 | Request page: the hint under *Which expertise* ("Their expert is asked first.") is gone (Marco's ask). |
| v0.25.4 | 2026-12-15 | **Request form in two columns at most** (Marco's ask, from a mockup he approved): team and epic, days and needed by side by side; quarter, priority and expertise each on their own line (`.rq-grid`, one column on narrow screens) (§8.13). |
| v0.25.3 | 2026-12-15 | **Requests are for expertise only** (Marco's ask): the request page drops *Someone specific*; one or more expertise is required (`requestInputProblems`: "at least one expertise"), and Accept books the experts of the chosen domains. `RequestInput.users` is optional; earlier requests naming people still read the same (§8.13). |
| v0.25.2 | 2026-12-15 | Playwright pinned to 1.64.1 (and the CI `e2e` image `mcr.microsoft.com/playwright:v1.64.1-noble`), the version available on Marco's company GitLab. No behaviour change. Browser tests (64). |
| v0.25.1 | 2026-12-14 | **Who may ask for capacity** (Marco's ask: two people per team): `requesters` per team in topics.yml. On the request page the team comes from it (fixed for one team, a choice for several, any for the architecture team) and anyone else is told whom to ask; Requests flags a request from someone who isn't a requester. Also on the request page: *Someone specific* is picked by name from the architecture team (one GraphQL request for the names) and shown by name, also under My team's requests; the details open in rich text by default. `requestTeams`, `requesterProblem`, `requestersConfigured` in `lib/topics.ts`; demo database v11 (§8.10, §8.13). Unit tests (218) and browser tests (64). |
| v0.25 | 2026-12-14 | **One channel for capacity requests** (Marco's ask): the **request page** (`request.html`, a second page of the same build, published with Arch on GitLab Pages by the new `pages` CI job): other teams sign in (**Sign in with GitLab**, OAuth authorization code with PKCE; or a token; or the demo), fill in one form (what, team, epic, quarter, days, needed by, priority, expertise, someone specific, details) and follow their requests and our answers under *My team's requests*. A request is an issue in the follow-ups project with the `capacity-request` label and a `<!-- arch:capacity-request -->` marker (a Guest's labels are dropped), with `Needed by:` and `Priority:` lines. Requests shows these, with the page's link, *Copy link for teams* and *+ Request for a team*; issues assigned to us without a request are folded below; the issue template is no longer proposed. `lib/requestService.ts`, `lib/oauth.ts`, `src/request/`; the GitLab client sends OAuth tokens as `Authorization: Bearer`; the fake answers the requests query and can sign in as someone else; demo database v10 (§3.6, §8.12, §8.13). Unit tests (216) and browser tests (63). |
| v0.24 | 2026-12-14 | **Absences** (Marco's ask): **Import absences…** on Team load reads the HR export (CSV: user, type, start, half day, end, half day, comment; MM/DD/YYYY), shows what it found and what it left out, and saves to `plans/absences.yml` in the follow-ups project (a commit, or a merge request when the default branch is protected). Their working days come off each person's days per increment before the reserve, on every planner screen, the overview (an *absences* part) and Quarter planning; Team load and the person view show them. `lib/absences.ts`, `Absences.tsx`; `Service.loadAbsences`, `saveAbsences`; demo database v9 (§3.6, §8.12). Unit tests (207) and browser tests (62). |
| v0.23 | 2026-12-13 | Capacity planner, step 4 (P1c-3): **Quarter planning** (`#/quarter`, `g i`) for the ceremony: the next increment per person with carry-over from the current one (counted unless unticked), unanswered requests and early requests; **Set weight**, **→ <increment>** for our own epics (a comment with `/label ~"Increment::…"` through GraphQL `createNote`, checked by reading the labels back), **Hand over…** (comment with `/assign` and `/unassign`, least loaded first), **Commit <inc> plan** (`plans/<year>.yml` in the follow-ups project through a merge request). `lib/quarter.ts`; `Service.moveEpic`, `handOver`, `setWeight`, `commitPlan`; the epics query reads the work item id (§3.6, §8.12). Unit tests (199) and browser tests (61). |
| v0.22 | 2026-12-13 | Early capacity requests (P1c-2, Marco's pick): a *Capacity request* issue template for the follow-ups project (`Team:`, `Quarter:`, `Days:`, `Who:`, `Link:`, label `capacity-request` by quick action), proposed by Arch in a merge request; open labelled issues (read with the follow-ups issues, no extra request) show first on Requests with problems in their lines, the people they'd book and their load if accepted; Accept, Quarter Planning, Decline (closes) and Close, on the follow-ups issue (`parseEarlyForm`, `earlyRequests`, `earlyImpact`, `Service.answerEarly`, `proposeEarlyTemplate`, `hasEarlyTemplate`; §3.6, §8.12). Demo database v8. Unit tests (195) and browser tests (60). |
| v0.21 | 2026-12-13 | Capacity planner, step 3 (P1c-2): **Requests** (`#/requests`, `g q`): other teams' open issues assigned to one of us, from the current increment on, with each person's load without and with them; **Accept**, **Quarter Planning**, **Decline** (with a reason) and **Accept selected**, written to the team's issue as the scoped label `arch::accepted` / `arch::planning` / `arch::declined` and a comment (`<!-- arch:request=… -->`; a decline unassigns our people with `/unassign`). The cached plan follows (`Service.answerRequest`; `capacityRequests`, `requestImpact`, `answerText`, `answerNote`; §3.6, §8.12). Demo database v7. Unit tests (192) and browser tests (59). |
| v0.20 | 2026-12-13 | Capacity planner, step 2 (P1c-1): **Capacity overview** for upper management (`#/overview`, `g c`, first in the Planning group): counters, where the capacity goes (ours, other teams, reserve, not yet planned, over), by domain, teams we support, quarters at a glance, our initiatives with done % and the epic's health status; any scope (several quarters, Now). **Copy as Markdown** and **Publish to wiki**: the page `capacity/<scope>` in the group wiki of `capacity.group`, replaced on each publish (`Service.publishOverview`; `capacityOverview`, `incrementBars`, `overviewMarkdown`; §3.6, §8.12). The GraphQL query reads the epics' health status. Demo database v6. Unit tests (190) and browser tests (58). |
| v0.19.2 | 2026-12-13 | Several quarters at once on Team load, the person view and Team board (Marco: people work ahead in a future quarter, and the round with the team should show everything): the scope picker takes Ctrl/Shift-click to add quarters (`#/load/26Q4+27Q1`, capacity added up) and a **Now** choice (`#/load/now`: this quarter plus everything in progress in other quarters); board cards show their quarter when several are shown (`Scope`, `parseScope`, `scopeKey`, `toggleScope`, `inScope`, `scopeIncrements`; §8.12). Unit tests (188) and browser tests (57). |
| v0.19.1 | 2026-12-13 | Capacity planner on a real GitLab (Marco: "it doesn't find my group"): GraphQL sends the token as `PRIVATE-TOKEN` like the REST calls instead of `Authorization: Bearer`, which a proxy can drop (GraphQL then returns private groups as null without an error); the query reads `currentUser` and a missing group is explained (not signed in, no such path with an example, or known to REST but not GraphQL; `GitLab.group`, `GET /groups/:path` in the fake too); a GraphQL request the browser can't send says so; group paths in topics.yml accept pasted URLs and `groups/…` (`normalizeGroupPath`). Unit tests (184). |
| v0.19 | 2026-12-13 | Capacity planner, step 1 (Marco's ask, after a brainstorm and mockups): a `capacity:` block in topics.yml (the team's group, a reserve for routine work with per-person overrides, days per increment); **Planning** nav group with **Team load** (`#/load`, `g l`), one person's view (`#/load/<inc>/<user>`) and a read-only **Team board** (`#/board`, `g b`; Not started, In progress, Done, Dropped; lanes by person, team or epic). Read from the teams' epics labelled `Increment::YYQn` and their child issues (weight in man-days, `status::In Progress`, `status::Done`) with the GraphQL work items API, one request per group (`GitLab.graphql`, `Service.loadPlan`; §3.6, §8.12); the fake answers it. Demo database v5. Unit tests (182) and browser tests (57). |
| v0.18.3 | 2026-12-11 | Rich text on the new campaign or initiative form (Marco's ask): the description box gets the Markdown / Rich text switch (`#camp-mode`, `#camp-rich`), the same choice as descriptions, comments and standards; the text is still saved as Markdown in the campaign and team issues. Browser tests (55). |
| v0.18.2 | 2026-12-11 | The people list holds every project member and everyone topics.yml names (Marco's ask): `Service.loadPeople` (`GET /projects/:id/members/all`, all pages, plus `GET /users?username=` for topics.yml people who aren't members), on connect and on ↻; before, it only knew assignees and authors of loaded issues. Attendees in Capture and Prepare resolve against the same people (L17 fixed, backlog 6 done). `GitLab.allProjectMembers`, `topics.topicsPeople`. Unit tests (171) and browser tests (54). |
| v0.18.1 | 2026-12-11 | Campaign form fixes from real use (Marco): clicking the lead domain's tag on the new campaign or initiative form went to the domain's page and lost what was typed; the tag is plain text there (`TopicTag plain`). The people list behind every username field (`datalist#users`) shows each person's name (the option's label; picking one still fills in the username), and the form's lead person shows the chosen person's name next to the field. Browser tests (54). |
| v0.18 | 2026-12-10 | Meeting actions in the top bar (Marco's ask; option A of `meeting-actions-mockups.*`): **✎ Prepare** and **+ Meeting notes** leave the top of the sidebar for the right end of the top bar, after *Updated N min ago* and ↻, with a thin divider; each is pressed while its screen is open (`MeetingActions` in `Nav.tsx`). The sidebar starts with the logo and the groups. Shortcuts `n` and `p` unchanged. No stored data changes. Unit tests (169) and browser tests (54). |
| v0.17 | 2026-12-10 | Background refresh (P3-14, fixes L6; Marco's pick): while the tab is visible Arch asks GitLab every 5 minutes what changed (`Service.changedIssues`, one `updated_after` query) and merges it (`lib/refresh.ts`, pure), with a full reload every 30 minutes; coming back to the tab checks at once; failures back off up to 30 minutes and show *Couldn't refresh*; *Updated N min ago* beside ↻. Settings gain `refreshMinutes` (5, 15 or off; older settings get 5). No stored data changes. Unit tests (169) and browser tests (53). |
| v0.16.3 | 2026-12-10 | Full-screen editors (standards, descriptions): rich text and the preview pane use the whole width instead of an 820px column (asked by Marco). |
| v0.16.2 | 2026-12-10 | The click-to-edit bar works like a dialog (asked by Marco): it stays open after a change so more can follow, Cancel or Esc undoes every change made since it opened, OK or Enter keeps them. Delete stays final. Browser tests (51). |
| v0.16.1 | 2026-12-10 | OK and Cancel on the click-to-edit bar (asked by Marco): a footer with Delete on the left and Cancel / OK on the right; OK does what Enter does, Cancel what Esc does. Browser tests (50). |
| v0.16 | 2026-12-10 | Click to edit state, entity relationship and C4 diagrams on their drawing (Marco's pick): states (rename, next state, connect, delete) and transitions (text, flip, delete); entities (rename, + Attribute, + Relationship, delete) and relationships (text, how many on each side, delete); C4 elements (name, technology, description, + Relation, delete) and relations (text, technology, flip, delete). `mermaidEdit.ts` and `rich/diagramEdit.ts`. Unit tests (164) and browser tests (49). |
| v0.15 | 2026-12-10 | Click to edit Mermaid flowcharts and sequence diagrams on their drawing, in rich text (Mermaid step two, asked by Marco after trying to double-click a participant): select a box, arrow, participant or message; a bar to change its text, shape, line or direction, add the next step, connect, add a participant or a message, or delete; a double-click goes to its text. Each action edits one or two lines of the code (`mermaidEdit.ts`, pure; `rich/diagramEdit.ts`). `diagrams.ts` fires `diagram-drawn`. Unit tests (155) and browser tests (46). |
| v0.14 | 2026-12-10 | Paste or drop images and files (L22, Marco's pick): in the Markdown editor and rich text each file is uploaded to the follow-ups project and linked where it landed (`paste.ts`; images `![name](/uploads/…)`, other files `[name](/uploads/…)`, the full address in standards), with an *Uploading…* placeholder meanwhile; pasted screenshots get a time-stamped name; a paste that also holds text pastes the text. `alertInline` moved to `paste.ts`. Unit tests (147) and browser tests (44). |
| v0.13.1 | 2026-12-10 | Small fixes from the first real-GitLab run (Marco's pick): **L23** `seed:test-gitlab` adds a late action and a late Cards issue in a "Move services to Java 21" campaign, with Arch's labels in its colours, and `--member <username>` adds an existing user to the follow-ups project and assigns them, so Remind and Nudge show in the UI. **L24** Nudge and the comment box's +3 days count from the later of today and the due date (`dates.pushedDue`). **L25** a standard's template placeholder (`Teams **MUST** …`) is an error and blocks its merge request, unless the published version already had that line. **L26** `topic::`, `topic:` and `severity::` labels are created with colours as Arch first uses them (`model.labelDef`, `Service.labelsReady`); the fake keeps label colours and refuses duplicates. The seed's dates are local. Unit tests (145) and browser tests (42). |
| v0.13 | 2026-12-10 | draw.io diagrams (P2c), like GitLab's diagrams.net integration: **+ Insert ▸ draw.io diagram** opens the editor from Settings (`drawioUrl`, default `https://embed.diagrams.net`) in a full-screen frame, talking JSON postMessage with its origin checked; Save & Exit exports an SVG with the diagram inside, uploads it to the follow-ups project (`GitLab.uploadFile`, `POST /projects/:id/uploads`) and links it (`![diagram](/uploads/…/diagram-….drawio.svg)`; standards get the full web address). Editing: the cursor on the image's line (Markdown) or **✎ Edit in draw.io** on the image (rich text) opens that drawing, and saving replaces the link. Uploaded images are downloaded with the token (`GitLab.uploadedFile`, GitLab 17.4+) and shown from blob URLs (`uploads.ts`). Both endpoints in the fake. Settings gain `drawioUrl` (older settings get the default). Unit tests (141) and browser tests (41). |
| v0.12 | 2026-12-09 | Mermaid diagrams, step one (option chosen from `mermaid-mockups.*`): eight diagram templates (flowchart, sequence, C4 context and container, state, ER, timeline, architecture) from `/` and + Insert, with a drawn preview in rich text's `/` list; in rich text a diagram shows as its drawing with its type, and **Edit diagram** puts its code (line numbers, keywords coloured) beside the drawing, **Done**/`Esc` back; errors are explained with the line (`mermaid.ts` `explainError`), marked in rich text, with the last good drawing kept. No stored data changes. Unit tests (135) and browser tests (39). |
| v0.11 | 2026-12-09 | Rich text step 2 (P2b): callouts (`> [!NOTE]`…) and collapsible sections (`<details>`) are real boxes instead of Markdown blocks, with a kind menu on callouts; a link popover (Open, Edit, Remove) and `Ctrl/⌘+click`; a language menu on code blocks and Mermaid drawn live; `Ctrl/⌘+Enter` leaves a callout, section or quote; the Markdown / Rich text switch in the comment composer and the standard editor (body only, RULES and Sections work). No stored data changes. Unit tests (130) and browser tests (38). |
| v0.10 | 2026-12-09 | Rich text for descriptions (option A of the rich text mockups): a **Markdown / Rich text** switch in the description toolbar, kept per browser. ProseMirror editor in `src/editor/rich/` (lazy-loaded) that saves Markdown and rewrites only the blocks you edit; what it can't show stays a Markdown block. Same toolbar, keys, Markdown shortcuts while typing, `@`/`#`/`due:`/`/` suggestions, chips, real task checkboxes, a table bar (rows, columns, alignment, move, sort, Tab adds a row), paste from Word, Google Docs, Sheets and web pages, and Markdown or tab-separated text. New dependencies: `prosemirror-*`, `markdown-it`. Unit tests (125) and browser tests (36). |
| v0.9.1 | 2026-12-09 | Light/dark theme: the footer's @name opens a menu with **Theme** (System, Light, Dark) and **Settings**, replacing ⚙ (`Nav.tsx`, `lib/theme.ts`, `arch.theme.v1`, `data-theme` on `<html>`); Mermaid follows the chosen theme. Unit tests (112) and browser tests (34). |
| v0.9 | 2026-12-09 | Navigation reorganised (`Nav.tsx`): **+ Notes** and **Prepare** side by side; foldable groups Follow-up, Meetings, Domains (folding kept in `arch.nav.v1`); Standards under Domains; overdue badges on my domains and teams late on Team matrix (`topicOverdue`, `teamsLate` in `lib/topics.ts`); `g <key>` jumps with hints on hover; slim footer with ⚙ Settings. Unit tests (109) and browser tests (33). |
| v0.8.1 | 2026-12-09 | Topics are called **domains** in the UI: nav group, titles (Domains, Team × domain), breadcrumbs, portfolio, matrix, campaign form, the item's Domains field and its toast. topics.yml, labels, settings, routes and code keep *topic*. |
| v0.8 | 2026-12-09 | Weekly digest (P1-1): a **Weekly digest** view (`#/digest`) with overdue items, who owes what, the week's decisions, standards adoption and closed actions, as Markdown to copy or post as a comment on a digest issue set in Settings (`digestIssue`). `lib/digest.ts` (pure), `Service.postDigest`. Unit tests (109) and browser tests (31). |
| v0.7.1 | 2026-12-09 | Retry failed drafts (P1-5, fixes L8): when items fail, the meeting is saved and Capture keeps only the failed lines, with the meeting and each error in a banner; Save becomes **Add to #N** and adds the fixed lines to that meeting. `captureMeeting` returns `failed` lines; `linesWithDetails` (parser). Unit tests (106) and browser tests (30). |
| v0.7 | 2026-12-09 | Add items to a saved meeting (P1-4, fixes L4): **+ Add items** on the meeting's full screen, with the meeting-notes syntax in the compact editor; new items are linked to the meeting, updates apply, both join its Outcomes, and the typed lines go into its Notes under `### Added <date>`. Kept as a draft until added. `Service.addToMeeting`, `addToMeetingDescription`. Unit tests (105) and browser tests (30). |
| v0.6.1 | 2026-12-09 | Fixes from the first run against GitLab.com: an owner who isn't a project member gets the item assigned to you, is named in its description and is reported (GitLab dropped them silently); reassigning to a non-member says why. A new update campaign closes teams whose components already meet the target at once. The fake GitLab knows users outside the project. Findings logged as L23 to L26. Unit tests (102) and browser tests (28). |
| v0.6 | 2026-12-04 | Component updates (§8.11): baseline in topics.yml; versions read from pom.xml / build.gradle of every team project; version grid with filters; update campaigns from selected components, checked against the code (team issues close and reopen themselves), exceptions with a date. topics.yml read as text (failsafe). Demo: build files and a Tomcat 9 campaign. Unit tests (95) and browser tests (28). |
| v0.5 | 2026-12-03 | Topics (§8.10): topics.yml with SMEs, teams (one GitLab group each) and contacts; lead and related topics on items; portfolio, topic pages, My topics; team × topic matrix; campaigns and initiatives with one issue per team, components from the team's group, Fixed / Not affected, reminders. Items from a topic's round get the topic. Teams from topics.yml replace the ones in Settings. Demo data v4. Unit tests (88) and browser tests (26). |
| v0.4.3 | 2026-12-03 | Mermaid diagrams are drawn in the page (descriptions, previews, quick look, standards, comments), in light and dark; Mermaid loads on first use. The demo item #9 has a flowchart. Browser tests (21). |
| v0.4.2 | 2026-12-03 | Quick add is a one-line editor with the meeting-notes suggestions and highlighting, and flags unknown people. The nudge message uses the compact editor. Rule for which fields use the editor (§8.9). Popovers stay open when an editor suggestion is picked. Browser tests for both (19). |
| v0.4.1 | 2026-11-27 | Browser tests with Playwright in demo mode (`npm run test:e2e`, `e2e/`): meeting notes, quick look and item full screen, standard editor; fixed date and timezone, page-error guard. GitLab CI/CD pipeline (`.gitlab-ci.yml`) running unit tests, the CI sync build and the browser tests. `@playwright/test` pinned to the version of the CI image. |
| v0.4 | 2026-11-26 | Full-screen editing everywhere, built on GitLab Everything's CodeMirror editor (ported into `src/editor/`): meeting notes (toolbar with Arch lines, attendee chips, card preview, Items/Outline/Checks/Keys panel, Changes against the agenda), item page `#/item/<iid>` (description editor with conflict-safe save and drafts, comment composer with push/close options, rail with follow-up, links and history), standard editor (Change/Details/Outline/Checks panel, merge request preview, whole-file diff, other-proposal banner). The drawer became a read-only quick look (task ticks save at once; ↑/↓, Enter, E, C). `@` completions use project members; Markdown is rendered and sanitised with DOMPurify. Fake GitLab writes system notes; demo database v3 with comments. New storage keys `arch.drafts.v1`, `arch.editor-prefs.v1`. |
| v0.3 | 2026-11-26 | **Breaking for standards** (never used against a real GitLab): issue-based standards (`fu::standard`, `fu-std::*`, adoption checklists) replaced by documents in the standards repo (front matter, major.minor versions, changelog, categories), proposed in merge requests, mirrored to a project or group wiki with an index page, with optional per-team adoption cycles as `fu::adoption` issues. Standards screen (catalog, detail, editor, cycle form). `STANDARD:` lines create "Write standard" actions; `ADOPTED #id` closes adoption issues. Settings for wiki, categories, team leads and adoption deadline. Optional CI wiki sync (`npm run build:sync`). Demo database v2. |
| v0.2 | 2026-11-19 | Prepare screen (series, attendees, crews, agenda copy/post, start notes from the agenda). Update syntax for existing items in notes and Quick add. `### Updated` in meeting outcomes. Entry points from Meetings, the meeting drawer and Waiting on others. `p` shortcut. |
| v0.1.1 | 2026-11-19 | Renamed Loose Ends → Arch, arch icon, storage-key migration |
| v0.1 | 2026-11-18 | Initial build |
