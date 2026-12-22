# Changelog

What changed for people who use `nf`, newest first. How to update is in
[Upgrading](docs/upgrading.md). The data in `~/.nf` migrates by itself, after a backup.

## 0.7.1 (2026-12-22)

### What you must do

- **The first 0.7.1 command migrates the store to schema v17:** it first writes a backup,
  `$NF_HOME/backups/nf-pre-v16-<timestamp>.db`; after that, 0.7.0 cannot open the store.
  [Details](docs/upgrading.md#upgrading-from-070). (NF-156)
- **Finishing a review as succeeded now needs its verdict:**
  `nf attempt finish NF-001-A2 --status succeeded --verdict accept --reviewed-head <sha>`, or
  `--verdict changes`. Without `--verdict` the command is refused and says what to add. (NF-156)
- **Name the reviewed commit:** a review finished with `--verdict accept` opens an integration only
  for the commit it names. Pass `--reviewed-head <sha>`; without it, and without a commit recorded on
  the review, the integration is refused until `nf attempt update <REVIEW> --add-commit <sha>`. (NF-156)
- **After a repair, check every acceptance item again:** a repair or a new implementation makes the
  results checked before it stale. `nf task deliver` keeps the task in `working` and `nf task accept`
  refuses (`#1 stale pass`) until each item is checked on the new work: have the worker `--check`
  every item again and deliver with `--pass all`, or run `nf task check`. (NF-156)
- **A review that asked for changes blocks closing:** `nf task accept` and `nf task set --status done`
  refuse while it stands and name the repair. Repair and review again, or pass
  `--override --reason <text>`. (NF-156)
- **`nf task reject` works only on a task in `review`:** it refuses `todo` and every other status
  (`NF-001 is todo; only a task in review can be rejected`). Start work with `nf attempt start`. (NF-156)
- **Scripts that call the board's API:** `POST /api/tasks/<KEY>/accept` and `/reject` need
  `{"shown": {"attempt": …, "commit": …, "updatedAt": …}}`, the revision you looked at; without it
  they answer 400, and on a task that changed since, 409 with `"code": "task_changed"`.
  `POST /api/answers` answers 409 when it recorded none of the answers. [Details](docs/board.md). (NF-157)
- **A proxy on this machine:** a request for `localhost` or `127.0.0.1` that carries
  `X-Forwarded-For`, `X-Forwarded-Host` or any `Tailscale-*` header now gets 403. Point a local proxy
  at the board without those headers, or use `nf serve --private on` for your other devices. (NF-157)

### Changed

- The skills teach the short path: the worker sends its result and checks in one `nf attempt report`,
  and the coordinator closes with `nf task deliver` and `nf task accept`. nf-meta loads a third less
  text, and reads its recovery rules only after a failure. (NF-155)
- A store from a newer nf names the update command for the install it runs from:
  `npm i -g @p.otero/nf-stack@latest` from an npm install, `git pull && bun install` from a
  checkout. (NF-158)
- A command that cannot take the store within the busy wait says the store is busy with another nf
  command and to run the command again (`store_busy`), instead of `internal error: database is
  locked`. (NF-158)
- **An acceptance result belongs to the attempt it was checked on.** It records that attempt, its
  last commit when known and the time. When an implementation or repair starts later, `nf task show`
  and the board mark the result as stale, with the attempt it was checked on and its old evidence.
  `nf task deliver` keeps the task in `working` while an item is stale or unverified and prints the
  command that confirms it, `--pass all` covers stale items too, and a stale pass does not close a
  task. Results recorded before the upgrade get their attempt where NF can tell it, and none starts
  out stale. [Details](docs/tasks.md#stale-results). (NF-156)
- **An integration needs an accepted review of the commit it takes.** A review that asked for changes,
  or that read another commit, no longer opens it; the refusal names the next command, and
  `--override --reason` still works and is recorded. Reviews recorded before 0.7.1 have no verdict
  and keep opening it as they did. [Details](docs/review-gate.md#the-review-an-integration-needs).
  (NF-156)
- **A task does not close while a review that asked for changes stands**, also when it was merged
  through a pull request without an integration attempt. A later repair, a later accepted review or
  `nf task accept --override --reason` closes it. [Details](docs/tasks.md#closing-a-task). (NF-156)
- `nf task show` prints a stale result as `[stale pass]` with the attempt it was checked on, and
  attempts show `verdict=`. With `--json`, acceptance items add `attempt`, `commit`, `checked_at` and
  `stale_since`, review attempts add `verdict` and `reviewed_head`, `nf task deliver` adds `stale`
  and `nf serve --private status` adds `retrying`. `nf task set --status review` refuses stale items
  as it refuses unverified ones. (NF-153, NF-156)

### Fixed

- Approve and Reject on the board count only for what the page showed. If the task changed meanwhile,
  such as a repair delivered while your phone was locked, nothing is recorded: the page says so, loads
  the latest version and keeps the comment you had typed. An answer to a question withdrawn under the
  page stays readable too. (NF-157)
- Answers and review notices that T3 Code did not take are retried on their own timer, also with
  `sync.intervalMinutes: 0`. They arrive within a minute of T3 Code opening, however long it was closed,
  and a night closed no longer uses up a notice's tries. They used to wait for the next telemetry sync,
  or for a restart. The Telemetry tab's Refresh sends them at once. (NF-157)
- No other site can show the board in a frame and trick you into pressing Approve. (NF-157)
- A request that came through Tailscale can no longer skip the owner check by naming `localhost`.
  (NF-157)
- Automatic backup pruning and `nf clean` always keep the newest `nf-pre-v*.db` backup, even after
  newer backups push it past the kept count. (NF-158)
- `nf task reject` and the board's Reject refuse a task that is not in `review`; they used to start a
  `todo` task. (NF-156)
- The comment of a reject no longer stays as `decision needed` after the repair reaches review or the
  task is accepted, which kept a reopened task out of `nf task next`. (NF-156)
- `nf attempt start` no longer leaves a live attempt on a task that was accepted at the same moment.
  (NF-156)
- Restarting the background board with `nf serve stop` and `nf serve --background` publishes its
  private Tailscale entry again, and a port change moves it to the new port. `nf serve --background`
  waits a few seconds for the first claim and then returns saying publishing continues in the
  background, rather than hanging. When Tailscale does not answer, the board retries with backoff
  (30 s, 1 min, 2 min, then every 5 min), logs every try, and `nf serve --private status` shows the
  retry; definite Tailscale refusals are not retried. (NF-153)

## 0.7.0 (2026-12-22)

### What you must do

- **The first 0.7.0 command migrates the store to schema v16:** it first writes a backup,
  `$NF_HOME/backups/nf-pre-v15-<timestamp>.db`; after that, 0.6.0 cannot open the store. Going back
  to 0.6.0 needs the backup and loses questions, answers and any task changes made since the
  upgrade. [Details](docs/upgrading.md#upgrading-from-060).
- **If your scripts pass a value starting with one dash after an option that takes a value:** it is
  now taken as that value. `nf task add --title -x` creates a task titled "-x", where 0.6.0 refused
  it; `--opt --word` still fails as "ambiguous".
  [Details](docs/upgrading.md#upgrading-from-060).

### Changed

- The board's data answers in about a tenth of a second while the store is unchanged, instead of
  several seconds on a large store. `nf serve` reads each project in a fixed number of queries,
  keeps what it derived until the store changes and keeps answering health checks while it builds.
  (NF-151)
- nf-meta asks the user through `nf question ask` once instead of repeating questions each turn
  (NF-150).
- **Notify again** on a review notice first checks whether an earlier try that timed out already
  arrived, so the coordinator never gets the same notice twice. An error `t3` prints that NF does
  not recognise is retried instead of stopping the notice. (NF-137)
- The Git tab reads a repository's branches in a few git calls instead of one per branch, so a
  workspace with hundreds of branches loads much faster. Git before 2.41 keeps the older reads.
  (NF-149)
- `nf serve` gzip-compresses its JSON responses when the browser accepts it, so the board is
  lighter to load over a phone connection. (NF-149)

### Added

- A coordinator asks you a question through NF instead of repeating it every turn:
  `nf question ask --title "…" --option "…" --recommend 1 --why "…" --blocks NF-012` stores the
  context, the options, its recommendation with the reason and the tasks the question blocks. The
  board's new **Inbox** tab shows the waiting questions with a count, grouped by the coordinator that
  asked. You pick an option or write an answer in place, and one **Send** gives each coordinator a
  single message with only its own answers, through the same `t3 thread send` delivery as review
  notices. An answer that is not delivered stays saved and is retried until the message arrives, when
  its thread is gone, or when T3 refuses it; it never expires. `nf question withdraw` and
  `nf question answered` close a question the coordinator no longer needs or that you answered in
  chat, and `nf question list` shows them. Inside a T3 thread only the thread that asked closes its
  question, unless `--force <reason>`. [Details](docs/board.md#inbox). (NF-137)

### Fixed

- A board busy for a few seconds is no longer taken for another program. `nf serve status` says it
  is running but slow to answer, `nf serve --background` reuses it instead of failing with
  `port_in_use`, and a command that starts the board no longer removes its private Tailscale access.
  It counts as busy only while `serve/server.json`, written since the machine booted, names a live
  process on the port; a port that does not answer otherwise loses nf's Tailscale entry as before.
  Commands that start the board wait about a second for its answer, and `nf serve status` up to 10 s.
  `nf serve stop` on a busy board waits up to 30 s for it to leave and fails with `serve_stuck` if it
  is still busy. (NF-148)
- A value starting with one dash, placed after an option that takes a value, is that value:
  `nf task intervene NF-001 --note -h` records the note `-h`, and `nf task add --title -x` titles the
  task `-x`. Where an option name stands, `-h` and `--help` still print the help. `--help` right
  after such an option is now taken as its value and refused: `nf task add --title --help` fails
  with "Option '--title' argument is ambiguous" instead of printing the help. (NF-148)
- The Git tab asks git for its version again after that failed, instead of using the slower
  per-branch reads until nf restarts. (NF-148)

## 0.6.0 (2026-12-22)

Ordinary work now closes in three commands: `nf attempt start`, `nf task deliver` and, once the change is
merged, `nf task accept`.

### What you must do

- **If your scripts read whole records from `nf task list --json`:** pass `--full`. Without it the
  command now prints a summary per task: `acceptance` is a count, `{ "total", "pass" }`,
  `depends_on` and `dependencies` become `parents` and `needs`, and `evidence` and the brief's other
  fields are left out. `nf task show --json` still prints the whole record.
  [Details](docs/upgrading.md#upgrading-from-050).
- **If you run `nf serve --port <n>` in a terminal, or another program uses port 4646:** the board now
  starts by itself in the background, on `127.0.0.1:4646`, at the first `nf attempt start`,
  `nf task add`, `nf task deliver` or `nf coordinator register`. Next to a terminal board on another
  port, that is a second board on the same store; run yours with `nf serve --background --port <n>`
  instead. When another program holds 4646, nothing starts; choose a port the same way. Auto-start is
  off when `NF_HOME` is set, `serve.autoStart: false` turns it off, and `nf serve stop` keeps it off.
- **If you open the board through an SSH tunnel or another host name:** it now answers reads, not only
  writes, only when the Host is `localhost` or `127.0.0.1` on its own port. A tunnel to a different
  local port gets 403; forward the same port, `ssh -L 4646:127.0.0.1:4646 <host>`.
- **If your scripts edit tasks and reviews:** `nf task set` no longer drops an acceptance item that
  doesn't pass and closes the task in one call, `nf task add`, `nf task depend` and `nf import` refuse
  a link that makes a parent and its children wait on each other, and `nf review decide` asks for
  `--head` or `--base` in more cases. Each refusal names what to run. [Changed](#changed) has the
  details.

### Added

- `nf task deliver <task> [--pr] [--pass 1,2|all] [--attempt]` finishes the attempt, records its pull
  request, marks the acceptance items you confirm, moves the task to `review` and prints the review
  decision with the next command. If any of it is refused, nothing changes.
  [Details](docs/tasks.md#deliver). (NF-133)
- `nf attempt report --check "1=cmd: bun test"` lets a worker propose evidence for an acceptance item.
  The item changes only when the coordinator confirms it. (NF-133)
- `nf attempt start <task> --repair-of <attempt>` with no other flag continues that attempt's thread, with
  its kind, its route and the right base. When it cannot, it says what to pass. (NF-133)
- `nf <command> [subcommand] --help` prints only that command's usage, flags and notes, `nf help` is a
  short index, and `nf help --all` prints every command. Asking for help on an unknown command fails.
  (NF-134)
- The live board runs by itself. `nf attempt start`, `nf task add`, `nf task deliver` and
  `nf coordinator register` start it in the background when it is not running, so telemetry keeps
  syncing without a terminal. `nf serve --background` starts it by hand, `nf serve status` says where it
  runs, and `nf serve stop` stops it and keeps it off. `serve.autoStart: false` in `~/.nf/config.yaml`
  turns the automatic start off; with `NF_HOME` set it is off by default. After an update it restarts
  on the new version. [Details](docs/board.md#in-the-background). (NF-138)
- The board has an Appearance button in its top-right corner. It sets the colours (System, Light or
  Dark), the density (Comfortable or Compact) and Liquid glass. Each choice applies at once and is kept
  in the browser, so the board opens in it with no flash. The live board and a snapshot file each keep
  their own. [Details](docs/board.md#appearance). (NF-144)
- `nf serve --private on` opens the live board on your phone through Tailscale: it publishes the
  board's port inside your tailnet with `tailscale serve` (plain HTTP, never Funnel) and prints the
  address to open. Only the Tailscale login that owns the machine gets in. The address is published
  only while the board runs, and the background board keeps the choice across restarts, updates and
  port changes; `--private off` removes it and `--private status` shows it. When the board crashed or
  the machine restarted, Tailscale keeps the entry until the next `nf serve status`, `nf serve stop` or
  command that starts the board removes it. Off by default. [Details](docs/board.md#on-your-phone).
  (NF-143, NF-147)
- `nf clean` lists what NF no longer needs on this machine and the space each item frees: attachments
  of closed tasks unchanged for more than 30 days and with no unfinished attempt, store backups past
  the newest 5, board snapshots past the newest 10 per project, and worktree folders git no longer
  knows. `nf clean --yes` builds that list again with the same rules, deletes it, except the worktree
  folders, which it only lists, prints what it deleted and detaches the deleted attachments so the
  board no longer links them. `--older-than`, `--keep-backups`, `--keep-boards` and `--json` adjust
  it. [Details](docs/tasks.md#cleaning-up). (NF-145)

### Changed

- `nf task list --json` prints one summary per task: key, title, status, kind, profile, strategy, ui,
  `parents`, `needs`, the acceptance count and how many pass, `blocker`, `decision_needed` (`null` when
  empty) and `updated_at`. `nf task list --json --full` prints the whole records, as 0.5.0 did.
  (NF-134, NF-147)
- `nf attempt report`, run in a checkout of the project, records the worktree, branch and commits of an
  implementation attempt, and the worktree and commits of an integration. What you recorded by hand
  wins. From a checkout that may not hold the attempt's whole work, such as the registered one on the
  default branch, it records nothing. Notes about what it could not record go to stderr. (NF-133)
- `nf review decide` notes on stderr when the recorded worktree has uncommitted changes. (NF-133)
- `nf review decide` and `nf task deliver` note on stderr when the branch merged a newer main, with the
  `--base` that measures only its own change. (NF-140)
- `nf attempt report` and `nf task deliver` bind a `delegate_task` attempt to the thread T3 created for it.
  (NF-133)
- A `review_decision` that skips the review stops counting when a later attempt starts or another commit
  is recorded. `nf attempt start --kind integration` then asks for `nf review decide` again. (NF-131)
- `nf task set` cannot drop an acceptance item that doesn't pass and close the task in the same call. Edit
  the list in a separate call. (NF-131)
- `nf task add`, `nf task depend` and `nf import` refuse a link that leaves tasks waiting on each other
  through a parent and its children, and name the tasks. If your store already has such a loop, it still
  opens, and `nf task accept` on the parent says how to get out. (NF-131)
- `nf review decide` asks for `--head` when the repair of an integration recorded nothing, and for
  `--base` when a repair after an integration recorded no base. (NF-131)
- The board runs on Eskais UI 0.5.0. The task dialog can fill the window, menus and cards mark the
  keyboard's position with a soft fill, and the board prints. (NF-135)
- The help no longer lists `attempt update --diff-location`, `attempt update --add-check`, or
  `--design-ref` and `--source` on tasks. The options and the stored fields keep working. (NF-134)

### Fixed

- The live board answers only requests addressed to its own host, reads included, so a page on
  another site cannot read it through DNS rebinding. The copy buttons no longer throw where the page
  has no clipboard access. (NF-143)
- The board's reject dialog says why it could not send a task back: the comment is missing, or the
  server's reason. It only showed a red border. (NF-135)
- A diff line, a chart or a table row with the keyboard's focus shows its outline on the board. (NF-135)
- A background board that crashes writes its error to `$NF_HOME/serve/serve.log`, and a start that
  failed is retried two minutes later instead of ten. (NF-141)
- `nf` no longer ends with an error when Node prints a warning other than the one for `node:sqlite`.
  On Windows, the screenshot `nf attempt detach --delete-file` removes and the backups pruning
  discards are gone even when `$NF_HOME` has non-ASCII characters. (NF-141)
- An attempt that failed, recorded nothing or ran in parallel before an integration no longer hides a
  screen the user has not approved. Neither does an integration that failed after recording the commit
  it landed. (NF-131)
- After a reopen, only a close that checked the interface counts as an earlier approval. (NF-131)
- When NF cannot measure an interface change, `nf task show` and the refusal of `nf task accept` say why
  a person has to approve it. A small change no longer needs one because of a cancelled attempt, a rebase
  or a deleted branch before its integration. (NF-131)

## 0.5.0 (2026-12-13)

### What you must do

- **If you used `nf task add --parent X --depends-on Y` in 0.4.0:** that version stored both links as
  `parent`. Accepting `Y` can now fail with `children not done: ...`. The message names the repair:
  `nf task depend <task> --on <Y> --kind needs`.
  [Details](docs/upgrading.md#upgrading-from-040).
- **If your scripts run `nf attempt start` without `--provider` and `--model`:** it now takes both from
  your policy, and fails when the policy gives none. Pass both, or `--profile`. Passing only one of the
  two also fails.
- **If you continue an attempt that recorded no model with `--context-mode reuse`:** pass `--provider`
  and `--model` too. A reuse start inherits the route of the attempt it continues, and 0.4.0 let you
  continue one that recorded none; it now fails naming both.
- **If your scripts run `nf task set --status done`:** it now runs the same checks as `nf task accept`. A
  design task, or a large interface change, closes only with `nf task accept --approved-by-user`.
- **If `nf review decide` asks for `--head` or `--base`:** pass it. It no longer guesses from the
  checkout's current commit when the attempt didn't record one.

### Added

- `nf task depend --kind needs|parent` changes the kind of an existing link. (NF-111)
- The review gate can react to `package.json` changes with `manifest_changed: any` or `non_registry`.
  (NF-118)
- `nf task accept --override --reason` closes a task with open children and records why. (NF-116)

### Changed

- `nf attempt start` records the same model that `nf policy resolve` gives, including price caps and the
  environment. Reviews use the policy's `review` profile first. Continuing a thread keeps its model.
  (NF-117, NF-121)
- A cancelled child no longer keeps its parent open once another child is done. Accepting from review now
  checks the task's children. (NF-116)
- Closing a task always runs the same checks, whichever command closes it. (NF-122)
- The skills for 0.5.0 tell agents that a cancelled child counts as closed once a sibling is done, that
  `--override --reason` closes a task with open children, and that `nf task depend --kind` changes a
  link; that a start needs a route; and that workers record their own commits, branch and worktree.
  (NF-124)
- An attempt records the profile its route came from, and `nf stats --by profile` groups by it. (NF-127)
- `nf-review` runs the checks that cover the change instead of the whole test suite. (NF-114)

### Fixed

- `nf review decide` and the UI approval see the whole change a task's attempts delivered, so a repair
  cannot skip a review, an integration cannot hide a screen the user has not approved, and a stale
  recorded commit cannot pass as small. (NF-128, NF-130)
- `nf task add --parent X --depends-on Y` stores one link of each kind. (NF-111)
- `nf review decide` compares the right commits when an attempt continued another one, and never uses an
  unrelated commit. (NF-113, NF-120)
- A model that ran out of quota stays blocked until the time its provider gives, in the right time zone.
  Dates in the past or more than 35 days ahead are ignored. (NF-115, NF-123)
- `--repair-of` says that it needs an attempt key. (NF-112)

### Known limitation

- A loop that mixes parent and needs links isn't detected: P has child C, C needs D, and D needs P.
  Closing P then needs `nf task accept P --override --reason "..."`.

## 0.4.0 (2026-12-07)

### Added

- Two kinds of link between tasks: `--parent` groups tasks and never blocks; `--depends-on` sets the
  order. Links from earlier versions become `needs`. (NF-105)
- A dependency also counts as met once its work is integrated on the branch you target. (NF-105)
- `nf status` and `nf attempt reconcile` report `stale_dispatch`: an attempt that never got a thread.
  `nf attempt reconcile --apply` closes it and frees what it was holding. (NF-106)
- `nf review decide` reports files that the same import name matches, and can require a review for them.
  (NF-107)

### Changed

- `nf attempt update` can still fill in the thread, branch, commits and pull request after the attempt
  finished. (NF-108)
- `lockfile_changed: true` ignores a lockfile the change creates. Use `created_too` for the old
  behaviour. (NF-107)
- `nf review decide` starts from the latest successful implementation or repair. (NF-107)

## 0.3.0 (2026-12-06)

### What you must do

- **Check every acceptance item before review.** A task moves to review only when each item has a pass or
  a fail. (NF-098)
- **Finish dependencies first.** An attempt is refused while a task it depends on isn't done. (NF-100)
- **Pass `--branch` to integrations,** and review first: an integration needs a successful review, or a
  `nf review decide` that skips it. Only one can run per branch. (NF-099, NF-100)

`--override --reason "..."` bypasses each of these and records why.

### Added

- `nf review decide` and the policy's `review_gate`: rules for when a change needs an independent review.
  `nf stats --by review` shows the results. (NF-094, NF-095)
- Policy `limits` for how many agents run at once. (NF-099)
- A model that runs out of quota is blocked automatically, and `nf route probe-result` brings it back
  early. (NF-096, NF-101)
- `nf brief lint` finds restrictions that the coordinator added to a worker's instructions. (NF-097)
- A parent task closes straight from its finished children. (NF-098)
- Design tasks (`--kind design`), which only a person can accept. (NF-083)
- `nf attempt detach` removes a screenshot. The board shows the latest attempt's screenshots first.
  (NF-086)
- Approving or rejecting on the live board sends a message to the coordinator, and the card shows whether
  it arrived. (NF-089 to NF-093)
- `nf serve` updates token usage by itself, every ten minutes by default. (NF-085)

### Changed

- `nf stats --by model` shows one row per model, whichever provider ran it. (NF-102)
- `nf stats` separates the time spent waiting for a blocked model. (NF-102)

### Fixed

- "Open in T3" works for attempts started by a coordinator. (NF-082)
- The Git tab no longer jumps while it loads. (NF-084)

## 0.2.0 (2026-12-04)

### Added

- A follow-up attempt can continue the previous one's thread:
  `nf attempt start --context-mode reuse --source-thread <thread>`. (NF-077)
- `nf-meta` ships its coordination rules and a template for integration instructions. (NF-080)

### Changed

- Starting an implementation or integration attempt on a task in review moves it back to working. (NF-079)

### Fixed

- The `nf-meta` skill loads in agents that read its header strictly, and `nf setup` refuses to link a
  skill with an invalid one. (NF-078)

## 0.1.0 (2026-11-29)

First release on npm, as `@p.otero/nf-stack`.

- Tasks with acceptance checks, dependencies and a history; attempts with their model, thread, branch,
  commits and reports.
- `nf board` writes the board to one offline HTML file. `nf serve` runs it live, with Approve and Reject
  for interface changes, and a Git tab with worktrees and uncommitted changes.
- `nf sync` and `nf stats`: token usage and estimated cost from T3 Code and Pi.
- A policy per machine that says which models do which work, with price caps.
- `nf attempt reconcile` finds agents that stalled, failed or wait for an answer.
- Five skills: `nf-meta`, `nf-direct`, `nf-worker`, `nf-review` and `nf-autoconfigure`.
