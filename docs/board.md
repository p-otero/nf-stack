# Board

The board shows a project's tasks, attempts, checks, dependencies, usage, cost, liveness, screenshots
and where the code is. It comes in three forms:

- `nf board` writes a **snapshot**: one HTML file that works offline.
- `nf serve` runs the **live board** of every project, which follows the store and records review
  decisions.
- `nf app` opens the same live board in its own window, without a server. Opening `nf.exe` with the
  mouse does the same.

![The board of an invented project, with tasks in five columns](images/board.png)

## What it shows

- **Tasks**: a board with columns, the same tasks as a table, and the backlog of proposed tasks and
  to-dos still waiting on a dependency. The columns leave out proposals; the table and the search
  list every task. Every backlog row ends with a copyable `nf task approve <key>`.
- **Inbox**: the questions coordinators asked you, answered in place and sent together
  ([Inbox](#inbox)).
- **Telemetry**: what it cost to reach acceptance per strategy, model or coordinator.
- **Git** (live board only): the project's repositories, branches, history and changes.

The stage filter ends in **No code** for tasks without a derived location
([how it is derived](attempts.md#branch-commits-and-pull-request)).

Every task opens in one dialog. Its header carries the task's stats and a git line, above a collapsible
Changes section with the branch's commits, uncommitted work and diff. A snapshot has no branch data
and says so.

Liveness comes from the T3 reading of [`nf attempt reconcile`](attempts.md#liveness) when the state
database is readable, and from the recorded attempt status and usage timestamps otherwise.

### Appearance

The button in the top-right corner opens three settings: **Colours** (System, Light or Dark),
**Density** (Comfortable or Compact) and **Liquid** (Off or On, a thicker glass with pill-shaped
controls). On the live board the button sits beside the project selector; in a snapshot, at the end
of the tab row.

Each choice applies at once and is kept in this browser's local storage. The page paints with it
before anything shows, so a reload never flashes the other colours. The storage belongs to the page's
address: the live board (`http://127.0.0.1:<port>`) and snapshot files (`file://`) each keep their
own choice, and so does a live board on another port.

### Attachments

The dialog shows the latest attempt with attachments and collapses the earlier attempts' strips under
one toggle each. A light and a dark screenshot of the same name on one attempt become one item. An
attachment whose file is gone from `$NF_HOME/artifacts` becomes a file item named after it, with no
link, rather than a broken image.

A snapshot embeds a 320 px JPEG thumbnail per image, up to 8 MiB per board, and links to the full-size
file with `file://`. The live board serves the full image over `/artifacts` and needs no thumbnail.

### Telemetry tab

The numbers come from the same events and cost rules as [`nf stats`](usage.md). The totals are the
project's tasks alone: the coordinator thread is its own row and is never added to a task metric, so
the tab shows its spend beside the cost, not inside it.

- Cost to acceptance (stacked per strategy, model or coordinator) beside cost against first pass (a
  scatter sized by the task count).
- A cache card: cache read share per context transfer or model, the savings at the price chain, and
  the cost per accepted task with repairs apart.
- Cost per day, with stacked workers and coordination series, a legend with both totals, and their
  total (the same total as `nf stats`).
- A table that adds each row's cache read share.

Above the statistics the tab says when the telemetry last synced, in relative time, and the live board
offers Refresh. The board's task view has no strategy field, so the recorded strategy is only in this
tab, `nf task show`, `--json` and `nf stats`.

## Snapshot

```sh
nf board
nf board --out board.html
nf board --json-only
```

The first form writes `$NF_HOME/boards/<project>-<UTC timestamp>.html` and prints the path.
`--json-only` writes the JSON the page embeds to a file instead, for debugging.

The page opens from `file://` with no network, also in an HTML preview: React, the board components,
the stylesheet, the Geist font and the data are all inlined. `generatedAt` is the snapshot time, every
relative time is computed against it, and the time zone is the machine's.

## Live board

```sh
nf serve
nf serve --port 5000
nf serve --background
nf serve status
nf serve stop
```

It serves every project in `$NF_HOME` at `http://localhost:4646/`, bound to `127.0.0.1` only.
`--port 0` picks a free port. The page refetches every 5 seconds while its tab is visible, so the board
follows the store without a model turn. The project selector switches project, or shows all of them, and
keeps the choice in the URL without a reload.

One server serves the whole store. A second `nf serve` on the same port finds the running one and exits
0, so several worktrees and threads share it. A running server whose `NF_HOME` differs is refused with
an error rather than answered from another store, and a port held by anything else fails with a clear
message.

### In the background

`nf serve` belongs to its terminal: closing that stops the server. `nf serve --background` starts one
that needs no terminal and opens no window. It outlives the shell and the worktree that started it,
and each NF home has one. On Windows it also outlives the agent: T3 Code ends an agent's processes
together, and the server is created outside that group through WMI. Where PowerShell or WMI is
blocked it starts as a plain detached process, and ends with the agent. `nf serve status` prints its URL, pid, version, NF home, log and
how to stop it.
A board busy building a page can take seconds to answer. While the home's `serve/server.json`, written
since the machine last booted, names a live process on the port, `nf serve status` says it is running
but slow to answer, and `nf serve --background` reuses it instead of reporting the port as taken.
`nf serve stop` then waits up to 30 s for it to leave, and fails with `serve_stuck` if it is still busy.

You rarely start it yourself. `nf attempt start`, `nf task add`, `nf task deliver` and
`nf coordinator register` start it when nothing listens on its port, with one note on stderr. They
don't wait for it, and they never fail because of it. Commands that only read never start it.

- **The port** is the one the home's background server used last, 4646 the first time. If another
  program or another NF home holds it, those commands do nothing and say nothing;
  `nf serve --background` says why. To change it, run `nf serve stop` and then
  `nf serve --background --port <n>`.
- **`nf serve stop` keeps it off**: nothing starts it again until you run `nf serve --background`. It
  refuses to stop a server that runs in a terminal.
- **To turn auto-start off** and still start the board by hand, set
  [`serve.autoStart`](configuration.md#serveautostart) to `false`. With `NF_HOME` set, auto-start is
  off unless that home's config says `true`.
- **After an update** the server restarts itself on the new code, about 20 seconds after the files of
  its install or checkout stop changing. While an install is missing or incomplete it keeps running,
  for ten minutes at most. If you update by installing somewhere else, the next of those
  commands replaces a server of an older version. A newer one is never replaced by an older `nf`, and
  a server in a terminal is never replaced.
- **If a start fails**, the next try is two minutes later and a note names the log.

Its files are in `$NF_HOME/serve`. The log keeps the starts, the stops and the errors, up to about
128 KiB.

### On your phone

```sh
nf serve --private on
nf serve --private status
nf serve --private off
```

Private access opens the board to your own devices through [Tailscale](https://tailscale.com), and to
nobody else. It is off until you turn it on. You need Tailscale on this machine and on the phone,
signed in to the same account, with MagicDNS on (the tailnet default).

1. Run `nf serve --private on`. It prints an address such as
   `http://my-pc.example-tailnet.ts.net:4646/`.
2. Make sure the board runs: `nf serve status`, or `nf serve --background`. The address works only
   while it does.
3. Open that address on the phone, with Tailscale connected. Approve and Reject work there as on the
   computer.
4. To keep it as an app, on an iPhone choose **Share** → **Add to Home Screen** in Safari. It opens
   from its icon without Safari's bars.

When the computer does not answer (it sleeps, Tailscale is off, the board is stopped), the page keeps
the last board it read and says how old it is. It asks again ever less often, up to once a minute,
and at once when you come back to it. Without the computer the page cannot be opened from scratch:
over plain HTTP a phone keeps no copy of it.

How it works:

- The server still listens on `127.0.0.1` only. While the board runs, nf keeps a
  `tailscale serve --bg --http=<port> http://127.0.0.1:<port>` entry, so Tailscale forwards the
  board's port inside the tailnet. Nothing listens on the LAN and nothing reaches the internet: nf never uses
  `tailscale funnel`, and refuses to turn on when the port is already published with Funnel.
- It is plain HTTP inside the tailnet. WireGuard already encrypts the traffic, and an HTTPS
  certificate would write the machine's name in the public certificate logs. The page works without
  a secure context, its copy buttons included. What browsers keep for HTTPS is missing: notifications
  and opening the page while the computer is off.
- Tailscale tells the server who is asking: `tailscale serve` adds the `Tailscale-User-Login` header
  and removes any copy a client sent. The board answers its tailnet address, reads included, only
  when that login is the one that owns this machine. Anyone else on the tailnet, a user you shared
  the machine with, or a tagged device gets 403. Writes also need the page's token and its own
  origin.
- The board adds the entry once it listens and removes it before it closes. `nf serve stop` removes
  the entry and its `tailnet.json` record, keeping the private-access choice in `private.json`; the
  next `nf serve --background` publishes it again. The command waits a few seconds for the first
  claim, then returns and says publishing continues in the background if Tailscale has not answered.
  A background board whose claim timed out retries with backoff after 30 s, 1 min, 2 min and 5 min,
  then every 5 min while private access is chosen and the board runs; every try is logged to
  `serve.log`, and `nf serve --private status` shows `missing, retrying (tailscale did not answer)`.
  A definite answer, such as Tailscale being signed out, Funnel or another owner, is not retried.
  Tailscale keeps the entry when the board does not close cleanly: it crashes, is killed or the
  machine restarts. Until nf runs again, any other program that takes the port then is reachable
  from the tailnet, with no check of who asks. The next `nf serve status`, `nf serve stop`,
  `nf serve --private on` or command that starts the board in the background (`nf attempt start`,
  `nf task add`, `nf task deliver`, `nf coordinator register`) removes that entry when no board of
  this NF home holds the port: it is
  free, it answers without this home's board, or it does not answer in time and `serve/server.json`
  names no live board started since the machine booted. Those writes wait at most about a second for
  the answer. `nf serve status` waits up to 5 s for it and up to 5 s more for its own check, so up to
  10 s on a busy board.
  To close the window at once after a crash, run `nf serve stop` or
  `tailscale serve --http=<port> off`. `--private on` while the board is down only records the choice. The background board keeps that choice after a
  restart, an update or a port change, and on a new port it moves the entry there.
- `--private off` removes nf's own entry and never one that someone else added. nf knows its entry by
  its target, `http://127.0.0.1:<port>`, so it still finds it after the machine is renamed. Tailscale
  can only remove an entry through the machine's current name, so the one under the old name stays in
  `tailscale serve status` with nothing listening behind it, and comes back whenever the board publishes
  again; the board refuses that old address. `tailscale serve reset` clears it, along with every other
  serve entry of the machine.
- When Tailscale is missing, stopped or signed out, `--private on` says what to do. The local board
  serves without waiting for Tailscale. nf looks for the `tailscale` command on `PATH` and where the installers
  put it (`C:\Program Files\Tailscale\tailscale.exe` on Windows); `NF_TAILSCALE_CLI` names another
  path. On Linux, `tailscale serve` may need operator rights: run
  `sudo tailscale set --operator=$USER` once.

### Review decisions

A live page can record a review decision. Approve runs the same checks as `nf task accept
--approved-by-user`; Reject asks for the comment of `nf task reject`. Everything they record is a
`user` event, each decision in one transaction with its event. The page refetches once it succeeds and
shows the server's message inline when it does not.

A decision counts only for what the page showed. The page sends the task's latest attempt, its newest
commit and when the task last changed. If any of them moved on, such as a repair delivered while the
phone was locked, the server records nothing. The page then says that the task changed, loads its
latest version and keeps a rejection comment you had typed for the next try. A screenshot attached or
detached also counts as a change of the task.

After a decision, `nf serve` sends a message to the task's coordinator thread through the `t3` command,
so the coordinator continues without you writing to it. The card shows whether the message arrived and
offers **Notify again** when it did not. Without a registered coordinator it says how to register one.

A message that did not arrive is tried again by itself. `nf serve` checks every 30 seconds for one that
is due, whatever `sync.intervalMinutes` says, and sends nothing when none is. The wait depends on why
the last try failed:

- **T3 Code was closed or is not installed:** every 30 seconds, for as long as it takes. The message
  arrives within a minute of T3 Code opening, even after a night closed.
- **T3 Code may have received it**, such as a try that timed out: 1, 2, 4 and then 8 minutes after the
  last try.

The Telemetry tab's Refresh tries every undelivered message at once. A review notice expires after 24
hours, and gets 5 automatic tries of the second kind; tries that found T3 Code closed do not count.
Refresh or **Notify again** still sends it until it expires, and **Notify again** also after.

### Inbox

A coordinator asks with `nf question ask` from its own T3 thread; the question records that thread
(`$T3CODE_THREAD_ID`, or `--thread`), this machine's id and, with `--environment-id`, the T3
environment. The Inbox tab counts what waits, also in the page title, and groups the questions by the
thread that asked, the most blocking first. Each card shows the context, the options with the
recommended one and why, and the tasks it blocks.

Pick an option, write an answer, or both: a note goes with the option. Ready answers wait, kept in this
browser, until **Send**, which closes each question and gives every asking thread one message with
only its own answers:

```text
2 answers from the board.
1. Can people buy without an account? (NF-Q1) → Yes, ask only for an email
   Note: Check it again at 50,000 orders
2. Which countries do we ship to? (NF-Q2) → Spain and Portugal
```

The message goes through `t3 thread send` like a review notice, with its retries and landed check, but
it never expires and has no try limit: one not delivered is retried with the notices' waits until it
arrives. It stops only when T3 says the thread is gone or refuses the message; an error `t3` prints
that NF does not recognise is retried. **Notify again** sends it at once. Every send, automatic or
not, first checks whether an earlier try landed, so a send that timed out but arrived is not sent
twice. The window and the server share the store, so only one of them sends each message. A message to
a thread that is gone stays listed but leaves the count.

A question is answered and delivered only on the machine it was asked on: the board refuses an answer
to another machine's question, and neither the drain nor **Notify again** sends another machine's
message. A question the coordinator
withdrew or recorded as answered in chat (`nf question withdraw`, `nf question answered`) while it was
on screen shows as no longer needed, with the answer you had written, and that answer is not sent.
History searches the closed ones.


While it runs, `nf serve` does the same work as `nf sync --source all` every ten minutes
([`sync.intervalMinutes`](configuration.md#machine-config), `0` stops the timer), and again after an
attempt finishes, which it notices by watching the newest recorded attempt end. It never runs two
passes at once: a refresh that arrives during one joins it. The window of `nf app` and the server take
turns, so having both open does not repeat the work. A machine with neither a T3 database nor a
Pi sessions directory skips quietly instead of failing.

The Telemetry tab's Refresh runs a pass, shows it in progress and puts a failed pass's message inline.
It also sends the [undelivered messages](#review-decisions) to coordinators.

### Git tab

The Git tab picks a repository and, when it has more than one, one of its worktrees. The branch, its
history and its uncommitted changes (staged, unstaged and untracked, in the same tree and diff viewer
as a commit) follow that checkout. The worktree travels in the URL with the repository, branch and
commit.

## Register the board in T3 Code

Once per project:

```sh
nf t3 init
nf t3 init --port 5000
```

This merges the Board script into T3 Code's checked-in project file, `t3.json`, at the root of the
registered checkout. It creates the file with T3's `$schema` when it is missing, updates that one
script in place on a rerun, and leaves every other script and key as written. `--port` changes both
the command and the preview URL. The entry is the same in every project's file, and only its
`previewUrl` names the prefix:

```json
{ "name": "Board", "command": "nf serve", "icon": "play", "previewUrl": "http://localhost:4646/?project=NF", "autoOpenPreview": true, "runOnWorktreeCreate": false }
```

T3 Code reads it from the checkout: in the project's Actions settings choose **Import scripts** →
**Import from t3.json** (a thread's scripts menu lists it under **From t3.json**). `autoOpenPreview`
opens the URL in T3's in-app browser, and `runOnWorktreeCreate: false` keeps it out of a fresh worktree.

## HTTP routes

The routes exist for the page alone and are not a public API.

| Route | What it does |
| --- | --- |
| `GET /api/health` | `{ app: "nf", version, nfHome, pid, background }` |
| `GET /api/board[?project=<PREFIX>]` | The JSON a snapshot embeds. Without `project`, every project's board |
| `GET /artifacts/<id>` | A recorded attachment |
| `GET /api/git/{repos,worktrees,branches,log,commit,compare,worktree}?project=<PREFIX>` | Read-only git data for the Git tab |
| `GET /api/tasks/<KEY>/branch` | Read-only git data for a task's Changes section |
| `POST /api/tasks/<KEY>/accept` | Approve; needs `{ "shown": { "attempt", "commit", "updatedAt" } }`, what the page showed |
| `POST /api/tasks/<KEY>/reject` | Reject; needs `shown` and `"comment"` |
| `POST /api/tasks/<KEY>/notices/<id>/retry` | Notify the coordinator again |
| `POST /api/answers` | Answer questions; `{ "answers": [{ "question", "option"?, "text"? }] }`, at most 64 KiB. 409 when none could be recorded |
| `POST /api/messages/<id>/retry` | Send a message of answers again |
| `GET /api/questions?project=&state=closed\|waiting&search=&before=` | The Inbox history, newest first, 50 at a time |
| `POST /api/sync` | Refresh the telemetry and retry undelivered messages |
| `GET /api/phone` | Private access as this machine sees it: `{ state, url, port, trouble }`; `state` is `off`, `on`, `retrying` or `stopped`, and `trouble` is `null` or `{ code, message }` |
| `POST /api/phone/on`, `POST /api/phone/off` | Turn private access on, starting the background board, or off, leaving the board running. They answer the new state |

### Writes

`nf serve` makes a random token per run, embeds it in the served HTML and requires it in
`X-NF-Board-Token` on every `POST`. The request's `Origin` and `Host` must be this server's own origin
(`localhost` or `127.0.0.1` on its port, or its tailnet address while [private access](#on-your-phone)
is on),
the body must be JSON of at most 16 KiB, and no CORS header is ever sent. Approve and Reject answer the
gate's own message with 409 when it refuses, and 409 with `"code": "task_changed"` when the task is no
longer what the page showed.

The `/api/phone` routes answer only on this machine: through the tailnet they get 403 with
`"code": "only_here"`, so a phone cannot turn its own access on or off.

### Reads

Every request, reads included, must name the server in its `Host`: `localhost` or `127.0.0.1` with its
port, or its tailnet address with the owner's login. Anything else gets 403, which keeps DNS
rebinding out. So does a loopback `Host` with any `Tailscale-*` header, `X-Forwarded-For` or
`X-Forwarded-Host`: a request that came through Tailscale never skips the owner check.

Every response forbids framing (`Content-Security-Policy: frame-ancestors 'none'` and
`X-Frame-Options: DENY`), so another site cannot trick you into pressing Approve, and sends
`X-Content-Type-Options: nosniff`. T3 Code's in-app browser is not affected: it opens the board as a
page of its own, not in a frame.

`GET /api/board` answers `tasks` (for one project, exactly what `nf board --json-only` writes),
`stages`, `telemetry`, `sync`, `inbox`, `project` (`null` for every project), `projects`,
`generatedAt` and `timeZone`. `inbox` holds the waiting questions and those closed in the last 24
hours, the messages that carried answers, the asking threads with their T3 titles and links, and what
waits in each project.

Each request rebuilds the payload from SQLite; nothing is cached in the store and no `GET` changes
anything. The one thing kept between requests is the git and `gh` derivation behind a task's location
and links, in memory for five minutes. One `gh pr list` per repository answers every recorded pull
request and attempt branch of it (an older pull request costs one lookup). A request that finds those
facts stale still answers from them, and one background refresh warms their replacement, so only the
first request after a start waits for them. A merge outside NF shows up that much later, or after a
restart.

Every answer carries an `ETag` over the data, not over its render time. The page sends it back every
five seconds, so an unchanged board costs a `304` without a body, and a running sync does not
invalidate the page.

Attachments are not inlined over HTTP: their `src`, `srcDark` and `href` point at `/artifacts/<id>`,
which checks that the file is inside `$NF_HOME/artifacts` and answers 404 for anything else. The git
routes answer from the project's workspace folder and refuse a path outside it.

How the page is built is in [Development](development.md#the-board-page).
