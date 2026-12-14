<p align="center"><img src="public/arch.svg" width="96" alt="Arch"></p>

# Arch

Follow-ups, decisions and standards for a software architect. The app runs only in your browser. Meetings, actions and decisions are GitLab issues; standards are versioned documents in a GitLab repository, mirrored to a wiki.

You type meeting notes the way you normally would. Lines that start with a keyword become tracked GitLab issues, linked back to the meeting. The app then shows what's due, what you're waiting on and from whom, and which crews have adopted each standard.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # parser, model and service tests against an in-memory fake GitLab
npm run build      # static files in dist/, host anywhere (GitLab Pages works)
```

On first start, click **Try it with demo data** to explore without a token. Demo data is stored in your browser's localStorage. You can reset it from Settings.

## Connect to GitLab

1. Create a project for the issues, for example `architecture/follow-ups`. A dedicated project keeps the issue list clean. You can make it private and add your crew leads as Reporters so they can see and comment on what's assigned to them.
2. (Optional) Create a standards repository, for example `architecture/standards`. Standards are markdown files there, changed through merge requests, and mirrored to its wiki (or to a group wiki on Premium). Enable the wiki on that project.
3. Create a personal access token with the `api` scope. Give it a short expiry.
4. In **Settings**, fill in the URL, token and project paths. For standards, also set the wiki, your categories, and your teams: one per line, as `Payments | @platform/crew-payments | @priya.nair`, with the team's GitLab handle and the person usually responsible for adoption (both optional). Click **Test connection**.
5. If labels are missing, the app shows a **Create labels** banner. Click it once.

The token is stored only in this browser's localStorage and is sent only to your GitLab. The browser calls the GitLab API directly, and GitLab allows cross-origin API calls with a token by default. If **Test connection** says "Failed to fetch", check your VPN, the URL, or any reverse proxy that strips CORS headers.

### Try it on a free GitLab.com account

`scripts/seed-test-gitlab.mjs` builds a small, made-up test setup in a group of yours: a `follow-ups` project, a `standards` project with `topics.yml` and two standards, and three team subgroups with two components each (`pom.xml` / `build.gradle.kts`). Everyone in `topics.yml` is you. Running it again changes nothing that is already there. It also adds a late action and a late Cards issue in a Java campaign, so **Remind** (Domains ▸ matrix, Cards × Java) and **Nudge** show. Nudge is only offered on actions someone else owns: add `--member <username>` with another existing GitLab account (a second account of yours, say) and the late issues are assigned to it. That account is added to the follow-ups project as a Developer, and GitLab emails it.

1. On gitlab.com, create a private group (GitLab.com doesn't let the API create top-level groups), e.g. `arch-pilot-<you>`.
2. Create a personal access token with the `api` scope (User settings → Access tokens), with a short expiry.
3. Run it (Node 18+): `read -s GITLAB_TOKEN && export GITLAB_TOKEN`, then `npm run seed:test-gitlab -- --group arch-pilot-<you>` (add `--dry-run` to see what it would do first, `--url https://gitlab.example.com` for another instance).
4. Put the values it prints into Arch's Settings, then click **Create labels**.

Use made-up data only: GitLab.com is a public cloud service.

## Meeting-notes syntax

```
Free text is kept as the meeting's notes.

DECISION: Kafka for all async domain events
    RabbitMQ stays for legacy until 2027        ← indented lines become the item's details
ACTION @jonas.weber: share load-test results due:fri
TODO: write the ADR for Kafka adoption          ← no @ = assigned to you
ask @sofia.ricci: list services still on RabbitMQ due:+3d
STANDARD: API error format (RFC 7807) due:15.12
```

| Keyword | Becomes |
|---|---|
| `ACTION`, `TODO`, `AI:`, `ask:` | an action. The first `@user` is the assignee; with no `@user`, it's assigned to you. With no `due:`, it gets a follow-up date N days out (default 7, set in Settings). |
| `DECISION`, `DECIDED`, `DEC` | a decision record, closed as soon as it's created, in the searchable decision log |
| `STANDARD`, `STD` | a standard **to write**: an action "Write standard: …". Its **Draft this standard** button opens the standards editor pre-filled |

`due:` accepts `today`, `tomorrow`, `fri`, `+3d`, `2w`, `eow`, `eom`, `nw` (next Monday), `15.12`, `15.12.2026` and `2026-12-15`.
`fu:` and `by:` work as aliases for `due:`.

Lowercase keywords count only when followed by `:` or `@`, so prose like "Decision makers were absent" is not picked up.
The preview shows every item before anything is saved. You can untick items, and unknown `@users` are flagged.

### Updating existing items

Refer to an existing item by its number to update it from your notes or from Quick add:

```
- [x] #7                              ← ticked checkbox = done
DONE #7: shared on the wiki
UPDATE #8: halfway, 4 services left   (add @user right after #8 to reassign)
PUSH #9 due:fri                       (no due: = +7 days)
DROP #10: superseded
ADOPTED #14: rolled out                (closes an adoption issue as adopted)
```

Each update posts a comment on the item that links back to the meeting. The meeting lists them under *Outcomes → Updated*.
The preview flags problems before saving, for example `ADOPTED` on an item that is not an adoption issue.

Notes are autosaved in the browser while you type. The **Quick add** bar at the top (shortcut `/`) takes the same syntax for one-off items and updates.
`n` opens the meeting notes, `p` opens Prepare.

## Editing

Every text in Arch is written full screen, with the Markdown editor from GitLab Everything:

- **Meeting notes** (`n`): attendee chips, a toolbar with **+ Action**, **+ Decision**, **+ Standard**, **Update item** and **Due date**, and Write / Split / Preview / Changes. The preview shows each item as the card it will become. The side panel lists what will be created and updated (untick to leave a line out), the outline, checks (unknown `@user`, unreadable `due:`, updates that can't apply) and shortcuts. Changes compares your notes with the agenda you started from. If some lines fail to save (an unknown `@user`, say), the meeting is still saved and only those lines stay on screen with the reason; fix them and **Add to #N** puts them in the same meeting.
- **Adding to a saved meeting**: on a meeting's full screen, **+ Add items** opens a small editor with the same syntax as the meeting notes. New actions and decisions are linked to the meeting and updates (`DONE #7`, `PUSH #9 due:fri`) apply as usual; all of them join the meeting's *Outcomes*, and the lines you typed are added to its notes under *Added &lt;date&gt;*. The text is kept as a draft until you add it.
- **Items**: clicking a row opens a read-only **quick look**. You can tick tasks there (saved at once), snooze or mark done. `↑`/`↓` move through the list, `Enter` (or a double-click) opens the item full screen, `E` opens it editing the description, `C` in the comment box, `Esc` closes. Full screen, the description editor checks before saving that nobody changed it in GitLab meanwhile, and offers to compare, overwrite or load their version. The comment box can also push the follow-up by 3 days or close the action. `#/item/<number>` links straight to an item.
- **Diagrams**: `/` (or **+ Insert**) offers Mermaid diagrams to start from: flowchart, sequence, C4 context and container, state, entity relationship, timeline and architecture. In rich text a diagram shows as its drawing; **Edit diagram** (or a double-click) puts its code beside the drawing, which is redrawn as you type, and **Done** or `Esc` goes back. When the code is wrong, Arch names the line and says what's wrong, and keeps the last good drawing.
- **Edit a diagram on its drawing**: in rich text, click a box, an arrow, a participant or a message in a flowchart or sequence diagram to change its text, shape or direction, add the next step, connect two boxes, add a participant or a message, or delete it. State, entity relationship and C4 diagrams work the same way: rename a state or entity, add the next state, an attribute or a relation, change how many on each side of a relationship, or a C4 element's technology and description. Double-click goes straight to its text. The bar stays open while you make changes: OK keeps them, Cancel puts the diagram back. Arch changes the Mermaid code for you, line by line.
- **draw.io drawings**: **+ Insert ▸ draw.io diagram** opens diagrams.net (or your company's own, set in Settings ▸ Drawings), as GitLab's draw.io integration does. **Save & Exit** uploads the drawing to the follow-ups project and puts it in the text as an image that GitLab shows and can edit too. To change a drawing, put the cursor on its line and pick the same item, or in rich text click **Edit in draw.io** on it. Uploaded images are shown with your token, so this needs GitLab 17.4 or later.
- **Images and files**: paste a screenshot or drop files into any editor, Markdown or rich text, and Arch uploads them to the follow-ups project and links them where they landed, as GitLab does. Images show in the text; other files become links.
- **Rich text**: a description, a comment, a standard or a new campaign's text can also be edited as formatted text. Use the **Markdown / Rich text** switch at the right of its toolbar; Arch remembers your choice. GitLab still gets Markdown, and only the parts you change are rewritten (Changes shows them). The toolbar, `/`, `@`, `#` and `due:` work as in Markdown, and Markdown shortcuts work while typing (`## `, `- `, `[ ] `, `**bold**`…). In a table, a bar above it adds, moves, sorts, aligns and deletes rows and columns, and `Tab` moves to the next cell. Pasting from Word, Google Docs, a spreadsheet or a web page keeps the formatting, and pasted Markdown arrives formatted. Callouts and collapsible sections are boxes (pick the callout's kind in its header), code blocks have a language menu and Mermaid diagrams are drawn as you type, and putting the cursor in a link shows Open, Edit and Remove (`Ctrl/⌘+click` opens it). Things rich text can't show, such as HTML, stay as small Markdown boxes and are saved exactly as written.
- **Standards**: proposing a change opens the standard full screen, with the version bump, changelog note and status in the side panel, a preview of the merge request, and a Changes view against the version on main (optionally the whole file, front matter and changelog included).

While typing: `/` opens the insert menu (Arch lines, rules, tables, callouts…), `@` suggests people (attendees first, then project members), `#` suggests items, and `due:` suggests dates. `Ctrl/⌘+S` saves, `Ctrl/⌘+Enter` posts a comment. Unsaved text is kept in the browser, per document, until you save or discard it.

## How it maps to GitLab

| Thing | GitLab representation |
|---|---|
| Meeting | Issue labelled `fu::meeting`, closed. The description holds the notes and an *Outcomes* list with links to each item. |
| Action | Issue labelled `fu::action`, with an assignee and a due date (the follow-up date) |
| Decision | Issue labelled `fu::decision`, closed |
| Adoption | Issue labelled `fu::adoption`: one team adopting one version of a standard, assigned to the team's responsible person, due by the deadline. Closed = adopted |
| Campaign / initiative | Issue labelled `fu::campaign` (assigned to its lead, due by the deadline) plus one issue per team labelled `fu::campaign-team`, assigned to the team's contact |
| Domains | Labels `topic::<id>` (the lead domain) and `topic:<id>` (related topics); campaigns also get `severity::<level>` |
| Standard | **Not an issue**: a markdown file `<folder>/<category>/<id>.md` in the standards repository (see *Standards* below) |
| Link to meeting | Hidden marker `<!-- fu:meeting=N -->` in the description, a "From meeting #N" line, and a *relates to* issue link |

Because everything is plain GitLab issues, you can also use the GitLab boards, email notifications, issue search and your existing integrations. People reply in GitLab, and the replies appear in the app's Activity panel.

## Preparing a meeting

Open **Prepare meeting** (or **Prepare next** on a meeting, or **Prepare 1:1** on a person in *Waiting on others*). Then:

1. Pick a recurring meeting or type a title, and add attendees. A recurring meeting fills in who came last time.
2. Arch gathers:
   - what's still open from earlier sessions
   - what the attendees owe you, and what you owe them
   - open adoption issues of the teams in the room, or assigned to attendees
   - the decisions from the last session, to read back
3. Untick what you don't want and add other topics.
4. **Copy agenda** to send it ahead, or **Post on last session** to put it on GitLab (mentioned people are notified).
5. **Start meeting notes** opens the capture screen with the agenda in it. During the meeting, tick items or prefix them with `DONE`, `UPDATE`, `PUSH`, `DROP` or `ADOPTED`, and add new items under *Discussion*. Saving does both: it creates the new items and updates the old ones.

## Standards

A standard is a document first. Adoption is optional and separate.

- **Document.** Each standard is a markdown file in the standards repository, at `standards/<category>/<id>.md`. A small header holds its title, category, tags, version (`major.minor`), status and owner, and the file ends with a changelog. Git keeps every version.
- **Changes go through merge requests.** **+ New standard** and **Propose change** open the editor; **Open merge request** creates a branch and a merge request. Pick **Minor** for clarifications and **Major** for changes teams must act on, and describe the change for the changelog. You review and merge in GitLab as usual.
- **Wiki.** Merged versions are mirrored to the wiki, one page per standard under `standards/<category>/` plus an index page. When the wiki is behind, Arch shows a **Publish to wiki** banner. To keep the wiki current without opening Arch, add the optional CI job to the standards repository (see below).
- **Adoption (optional).** On any version, **Start adoption** creates one GitLab issue per team you pick, assigned to the responsible person with your deadline, listing what changed since that team's last adopted version. These issues show up in Focus and Waiting on others like any action, and teams close them when done. Arch suggests a new cycle after a major version. Starting one closes the team's open issues for older versions as superseded.
- **Deprecate…** retires a standard through the same kind of merge request.

### Optional: keep the wiki in sync from CI

1. In this repo, run `npm run build:sync`, and copy `dist-sync/sync-standards-wiki.mjs` to `ci/` in the standards repository.
2. Add the job from [`docs/ci/standards-wiki-sync.gitlab-ci.yml`](docs/ci/standards-wiki-sync.gitlab-ci.yml) to the standards repository's `.gitlab-ci.yml`, and adjust its variables to match your Settings.
3. Create a project (or group) access token with the `api` scope and at least the Developer role, and add it as a masked CI/CD variable `ARCH_WIKI_TOKEN`.

After every merge the job publishes new versions, refreshes the index and removes pages of deleted standards.

## Domains

Domains are called *topics* in `topics.yml`, in labels and in the code; the app shows them as domains.

Decentral domains (Architecture, Java, REST services, AI, SRE, DevOps, Test management, Frontends …) each have an SME who drives them across the teams; cross-cutting domains (Vulnerabilities …) are driven through campaigns. They are configured in `topics.yml` in the standards repository (change it through a merge request):

```yaml
topics:
  - { id: java, name: Java, kind: decentral, sme: lukas.brunner, deputy: priya.nair, categories: [java], round: Java round, every: 14 }
  - { id: vulnerabilities, name: Vulnerabilities, kind: cross-cutting, sme: daniel.frei, categories: [security] }
teams:
  - name: Payments
    group: platform/crew-payments      # the team's GitLab group: its projects are the team's components
    contacts: { java: priya.nair, vulnerabilities: priya.nair }
    requesters: [priya.nair, jonas.weber]   # optional: who may ask for capacity on the request page
```

- **Portfolio**: every domain at a glance; **My domains** (where you're SME or deputy) is the default filter, and they're listed in the navigation.
- **Domain page**: the round, the backlog, initiatives or campaigns, decisions, standards with their adoption, and each team's contact.
- **Team matrix**: what each team still owes each domain (standards to adopt, initiatives, campaigns), late cells in red, with Remind.
- **Campaigns / initiatives**: one issue per team, assigned to the team's contact, with the team's components as a checklist. Track them together: Fixed, Not affected (with a reason), Remind late teams.
- Items get a lead domain and related domains (item full screen → Domains). Items captured in a domain's round (a meeting titled like its `round`) get the domain automatically.
- When `topics.yml` lists teams, they replace the teams in Settings.

### Component updates

Give a domain a `baseline` and its page shows the Java, Spring Boot and Tomcat version of every component (each project in the teams' groups, read from `pom.xml` or `build.gradle` on the default branch) against it:

```yaml
  - id: updates
    name: Component updates
    kind: cross-cutting
    sme: marco
    baseline:
      java: { minimum: "21", latest: "25", allowed: [{ version: "17", until: 2027-03-31 }] }
      spring-boot: { minimum: "3.5", latest: "4.0" }
      tomcat: { minimum: "10.1", latest: "11.0" }
```

Filter the grid, select components and **Start campaign**: each team gets an issue listing its components, and teams that already meet the target are closed straight away. Arch reads the build files again when you open the page (if the last reading is older than 12 hours) or click **Read again**, closes a team's issue when all its components meet the target, and reopens it while one doesn't. The campaign's lead can approve an exception until a date.

## Capacity planning

The **Planning** group shows how the architecture team's capacity is used, read from GitLab as your teams already plan: epics labelled `Increment::27Q1` (a calendar quarter) in each team's group and in your own group, the issues under them assigned to your people, their weight in man-days and their status (`status::In Progress`; closed with `status::Done` is done, closed without it is dropped). Arch reads the teams' groups and changes only what you answer on Requests (a label and a comment on the team's issue, and taking your people off it when you decline); in your own group it writes the overview page to the wiki when you publish it, and Quarter planning can move your own epics to another quarter, hand an issue to someone else or set its weight. Tell Arch who to track in `topics.yml`:

```yaml
capacity:
  group: architecture/team   # your own group: its epics are your initiatives
  reserve: 30%               # kept back for rounds, reviews and meetings
  people:
    - { user: lukas.brunner, days: 60 }          # days per increment
    - { user: marco, days: 60, reserve: 40% }    # a reserve of their own
```

- **Overview** (`g c`), for upper management: how many days the team has, how much is planned, where the capacity goes (your initiatives, other teams' deliverables, the reserve, not yet planned), by domain and by team supported, the quarters at a glance and your initiatives with their progress and health status. **Copy as Markdown**, or **Publish to wiki**: Arch writes the page `capacity/27Q1` (one per quarter or selection) to your group's wiki, so management reads it in GitLab without Arch or a token. Publishing again replaces the page; the wiki keeps the history.
- **Requests** (`g q`): other teams ask for your people on the **request page** (below), the one channel for requests. Arch lists their requests, earliest quarter first, with the people each would book (those named, else each domain's SME) and what it does to their load (*load 19% → 43%*), the priority and the date it's needed by. Answer with **Accept**, **Quarter Planning** or **Decline** (with a reason); Arch puts the label `arch::accepted`, `arch::planning` or `arch::declined` on the request and posts your message as a comment, which the team sees on the request page and in GitLab; a decline also closes it, and **Close** closes one you accepted once the team has planned it. The banner gives the page's link (**Copy link for teams**) and **+ Request for a team**, for a request that reached you some other way. Issues assigned to your people under other teams' epics without a request are folded under **Assigned to us without a request**: they still count on Team load, and you can still answer them there.
- **The request page** (`request.html`, next to Arch: e.g. `https://architecture.pages.example.com/arch/request.html`): what other teams see. They sign in with GitLab, say what they need, for which team and quarter, roughly how many days, which expertise (or someone specific), by when and how urgent, and the details; **Send request** writes an issue in your follow-ups project (label `capacity-request`). Under **My team's requests** they follow each request and read your answer. Who may ask for which team comes from `requesters` in topics.yml: someone asking for one team doesn't choose it, and anyone not listed is told whom to ask (your own team may ask for any team; without `requesters` anyone may). They need to see the follow-ups project (Guest is enough). **Try it with demo data** shows it without GitLab.
- **Quarter planning** (`g i`), for the Quarter Planning ceremony: the next quarter for everyone, with the work still open in the current quarter carried over (untick to leave it out), requests not answered yet and early requests. Click a person to see their issues and fix the plan there: **Set weight** on issues without one, move one of your own epics to another quarter (**→ 27Q2**; Arch comments on the epic and its `Increment::` label changes), **Hand over…** an issue to someone less loaded (Arch shows each person's load after taking it). **Commit 27Q1 plan** writes what you agreed to `plans/2027.yml` in your follow-ups project through a merge request, to compare later with what happened.
- **Team load** (`g l`): everyone's booked days against what is left after the reserve, split into your initiatives and other teams' deliverables, with who is over capacity and which issues have no weight. **Copy as Markdown** for a status report. Click a name for **one person**: every increment at a glance and their issues by team.
- **Absences:** on Team load, **Import absences…** reads the CSV export of your HR tool: the user in column 1 (their GitLab username or name), the type in 3, the start date in 4 (MM/DD/YYYY), `X` in 5 when the first day is a half day, the end date in 6, `X` in 7 when the last day is a half day, and a comment in 9. Arch shows what it found and which lines it left out, then saves them to `plans/absences.yml` in your follow-ups project (members of that project can read them). Each import replaces the absences of the people in the file. Absences count in working days (Monday to Friday) and come off a person's days per quarter before the reserve; public holidays aren't known, so keep `days` net of them.
- **Team board** (`g b`): your people's issues in Not started, In progress, Done and Dropped, in lanes by person, team or epic. Read-only: a card opens the issue in GitLab.
- **Quarters:** click a quarter to see it; Ctrl-click (Cmd-click) or Shift-click adds or removes quarters, and their capacity adds up. **Now** shows this quarter plus everything already in progress in other quarters (work started early or running late), handy for the round with the team.

Needs GitLab Premium or Ultimate (epics) and reads them with GraphQL, one request per group.

### Publish Arch and the request page on GitLab Pages

The `pages` job in `.gitlab-ci.yml` builds Arch on the default branch and publishes it with GitLab Pages: Arch at `…/index.html`, the request page at `…/request.html`. Set these CI/CD variables (Settings ▸ CI/CD ▸ Variables) so the request page knows where to write:

| Variable | Example |
|---|---|
| `VITE_ARCH_GITLAB_URL` | `https://gitlab.example.com` |
| `VITE_ARCH_FOLLOWUPS_PROJECT` | `architecture/follow-ups` |
| `VITE_ARCH_STANDARDS_PROJECT` | `architecture/standards` (for topics.yml: teams and domains) |
| `VITE_ARCH_TOPICS_FILE` | `topics.yml` (the default) |
| `VITE_ARCH_OAUTH_CLIENT_ID` | the application ID below (optional) |

For **Sign in with GitLab**, add an application (your group's Settings ▸ Applications, or the Admin area): callback URL the request page's address (`https://…/request.html`), **Confidential** off, scope `api`. Put its application ID in `VITE_ARCH_OAUTH_CLIENT_ID`; there is no secret to keep. Without it, people sign in with a personal access token. Teams need to open the Pages site (Settings ▸ Pages access: everyone with access to the project, or public on your instance) and to see the follow-ups project (Guest is enough; with Guest, GitLab leaves the `capacity-request` label off and Arch finds the request by a marker in its text).

## Views

**+ Meeting notes** (`n`) and **Prepare** (`p`) sit at the top right of every screen, after ↻. The navigation on the left has groups you can fold (Arch remembers which): **Follow-up** (Focus, My actions, Waiting on others), **Meetings** (Meetings, Decision log, Weekly digest) and **Domains** (Portfolio with your domains, Team matrix, Standards) and, when topics.yml has a `capacity:` block, **Planning** (Overview, Team load, Team board, Requests, Quarter planning). Your domains show how many items are overdue, Team matrix how many teams are late. Hover an entry to see its jump keys: `g f` Focus, `g m` My actions, `g w` Waiting, `g e` Meetings, `g d` Decision log, `g r` Weekly digest, `g o` Portfolio, `g x` Team matrix, `g s` Standards, `g c` Capacity overview, `g l` Team load, `g b` Team board, `g q` Requests, `g i` Quarter planning. Click your name at the bottom for **Settings** and the **Theme**: System (follows your computer), Light or Dark; Arch remembers the choice in this browser.

Arch keeps itself up to date while its tab is visible: every 5 minutes it asks GitLab what changed (one small request) and updates the lists, so an action someone closed in GitLab leaves Waiting on its own. Coming back to the tab checks at once, and everything is reloaded every 30 minutes. "Updated 3 min ago" beside ↻ shows when; ↻ still reloads everything at once. Text you are typing is never touched. Settings ▸ **Refresh in the background**: every 5 min, every 15 min or off.

- **Focus**: what's overdue, due today and due in the next 7 days, plus counters.
- **My actions**: everything assigned to you, sorted by follow-up date.
- **Waiting on others**: open items grouped by person. **Copy list** / **Copy full digest** copy markdown you can paste into a 1:1 or a crew-sync agenda.
  **Nudge** posts a comment that @-mentions the assignee, so GitLab notifies them, and moves the follow-up date 3 days on, counted from today or from the current date if that is later.
- **Standards**: the catalog by category, with search. See below.
- **Decision log**: searchable, grouped by month.
- **Meetings**: each meeting with its outcomes, the items it updated, and how many are still open.
- **Weekly digest**: the last 7 days in one Markdown summary: what's overdue, who owes you what, decisions taken, standards adopted or late, and actions closed. Copy it, or set a digest issue in Settings and post it there as a comment.

## Code map

```
src/lib/parser.ts    meeting-notes syntax → drafts
src/lib/dates.ts     due-date tokens
src/lib/model.ts     label conventions, issue → Item mapping, adoption issues
src/lib/gitlab.ts    minimal REST v4 client (fetch + PAT), and GraphQL for the capacity planner
src/lib/service.ts   use cases: capture meeting, apply updates, nudge…
src/lib/standards.ts          standard documents: front matter, versions, changelog, wiki pages
src/lib/standardsService.ts   catalog, merge requests, wiki publishing, adoption cycles
scripts/sync-standards-wiki.ts   the optional CI wiki sync (npm run build:sync)
src/lib/digest.ts    the weekly digest
src/lib/refresh.ts   background refresh: when to check, merging what changed
src/lib/prep.ts      meeting preparation: series, attendees, agenda
src/lib/topics.ts    topics.yml, topic labels, team × topic matrix, campaigns
src/lib/components.ts  component updates: build files, versions, baseline
src/lib/capacity.ts  capacity planner: increments, the capacity block, load, the epics query
src/lib/absences.ts  absences: the HR export (CSV), plans/absences.yml, working days
src/lib/requestService.ts  the request page: send a request, read the requests and answers
src/lib/oauth.ts     Sign in with GitLab (OAuth with PKCE) for the request page
src/request/         the request page (request.html)
src/lib/demo.ts      in-memory fake GitLab (demo mode + tests)
src/editor/          the Markdown editor (CodeMirror 6), renderer, checks and completions, ported from GitLab Everything
src/editor/rich/     the rich text editor (ProseMirror), Markdown in and out
src/components/      React views (no UI library)
```

## Contributing / AI agents

Tests: `npm test` (unit tests) and `npm run test:e2e` (browser tests with Playwright in demo mode; run `npx playwright install chromium` once). GitLab CI/CD (`.gitlab-ci.yml`) runs both on every push and merge request.

The full product and technical specification is in [`docs/SPEC.md`](docs/SPEC.md). It covers the GitLab data contract, architecture, invariants, known limitations and a prioritized enhancement backlog. Agents should start with [`AGENTS.md`](AGENTS.md).
