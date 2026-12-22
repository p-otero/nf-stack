# Board Approve/Reject wakes the meta-thread (NF-088)

Status: design, for review. Issue: p-otero/nf-stack#28.

When a person presses Approve or Reject on the `nf serve` board, NF sends exactly one message to
the project's coordinator thread in T3 Code. The thread wakes up and carries on. After a Reject it
dispatches the repair with the comment. After an Approve it moves on to the next task.

Today NF only reads T3 Code: `usage-sync.ts`, attempt reconcile, `t3-liveness.ts`, and the
read-only `statev2.sqlite` from `system/home.ts`. This feature adds NF's first write into T3. It
goes through T3's own public command line, so NF never writes T3's files.

## 1. Delivery paths

Everything below was checked on this machine against T3 Code Nightly, server
`0.1.11-nightly.20261119.4918`. The checks read the bundled server
(`%LOCALAPPDATA%\Programs\t3code\resources\server.asar`, `apps/server/dist/bin.mjs`), ran the
`t3` command line, and read `statev2.sqlite` read-only. No project data was sent to any outside
service.

### (a) T3 Code's own write path: `t3 thread send`

What was verified:

- T3 installs a launcher at `~/.t3/bin/t3.cmd`. It runs the desktop app's bundled CLI, and the
  launcher sets `T3CODE_CLI_PATH`. `t3 thread --help` lists `list | start | send | show`.
  `t3 thread send [--wait] [--json] <thread> <message|->` is described as: "Send a message to a
  thread. A busy thread gets it as its next turn; nothing is interrupted." Passing `-` reads the
  message from stdin.
- How the command works, from `withThreadTools` and `threadSendCommand` in `bin.mjs`:
  1. It finds the running server from `userdata/server-runtime.json`. Here that is
     `http://127.0.0.1:3773`.
  2. It issues itself a short-lived MCP client session (`issueMcpClientSession`,
     `label: "t3 thread cli"`, `access: "full-access"`, `deviceType: "bot"`). The session is
     revoked when the command ends.
  3. It calls the server's `/mcp` tool `t3_thread_send` with `{ threadId, message, mode: "queue" }`.
  4. The server-side `OrchestratorMcpService.sendToThread` appends a message with
     `createdBy: "agent"` and `creationSource: "mcp"`. It then starts a turn on an idle thread or
     queues the message as the next turn of a busy one.
- With `--json`, the command prints
  `{ threadId, link?, messageId, runId, taskId?, status, delivery: "started"|"queued"|... }`.
- If the thread does not exist, the command exits 1 and prints one line on stderr. A probe with a
  made-up thread id took 0.4 s: `Thread nf-design-probe-nonexistent was not found…` and `exit=1`.
  When the server is down, `ThreadServerNotRunningError` reports that no server is running. When
  the server cannot be reached, `ThreadServerUnreachableError` reports it. Both exit non-zero.
- Retries are not deduplicated across calls. `t3_thread_send` accepts a `clientRequestId`
  ("Reuse it to retry the same call"), but the command line never passes one. The server's
  dedupe key is `stableCommandId({ requestNamespace, operation: "thread-send", requestKey })`,
  and for an MCP client `requestNamespace` is `client:<sessionId>`. Every `t3 thread send` run
  opens a new session, so even a reused key would not dedupe across runs. NF has to own
  idempotency itself.
- A sent message can be confirmed afterwards. It appears read-only in
  `orchestration_v2_projection_messages` (`message_id, thread_id, run_id, role, created_at,
  payload_json, search_text`), and NF already reads that table in `t3-liveness.ts`.

Not verified:

- Whether a thread that is waiting on a pending approval or question accepts a queued send
  differently. The help text only says "nothing is interrupted".
- That the `t3 thread` subcommands stay stable across T3 releases. They are a documented
  command-line surface, unlike the internal MCP tool shapes.

Assessment: this is the path T3 supports for "a script messages a thread". It handles auth with
no tokens stored in NF, wakes an idle thread and queues on a busy one. The weak spots are the
missing cross-call idempotency, roughly 0.4 s of process start per send, and a new dependency on
the `t3` binary being installed.

### (b) Outbox in the NF store that the meta-thread reads

The idea is that NF records the decision and the meta-thread picks it up, for example with
`nf task list --decided-since` or a new `nf inbox`.

What was verified:

- The decision is already recorded durably. `acceptTask` and `rejectReview` in
  `task-transitions.persistence.ts` write a `task_events` row (`accept` / `review_rejected`,
  `actor_role = 'user'`) in the same transaction as the status change. `rejectReview` also stores
  the comment as `decision_needed`.
- On its own this wakes nothing. An idle T3 thread runs only when something starts a turn. The
  only triggers that need no write into T3 are polling: a T3 `schedule_task` that runs the
  meta-thread every N minutes and spends a turn on every poll, or the person typing in the
  thread. The first adds latency, costs tokens even when the inbox is empty, and is still a T3
  write when it is set up. The second is exactly what this feature removes.

Assessment: an outbox is the right place for state and idempotency, but it cannot wake the thread
alone. As a delivery path it fails the goal.

### (c) Rejected alternatives

- Calling `/mcp` or T3's WebSocket orchestration API (`thread.turn.start`, used by the UI)
  directly from NF. Both need a T3 session token, which NF could only get by reading or writing
  T3's auth state (`userdata/secrets`, `server-owner.sqlite`). That breaks the rule that T3 data
  stays read-only for NF and ties NF to unversioned internals. Only the `t3` command line can mint
  a session legitimately.
- Writing a message row into `statev2.sqlite`. It is forbidden, and the server would not start a
  turn from it anyway.

### Recommendation

Use both: (b) as the source of truth, with (a) delivering it.

1. In the same transaction as the board decision, NF writes a notice row to a new
   `coordinator_notices` table: the transactional-outbox pattern.
2. `nf serve` delivers pending notices by running `t3 thread send --json <thread> -`, with the
   text on stdin.
3. NF records the result (`messageId`, `runId`, `delivery`), or the failure, on the notice row.
   The board renders that state.

## 2. Spec

### What triggers a notice

Only Approve and Reject that succeed through `POST /api/tasks/<key>/accept|reject` (see
`serve-write.ts`). `nf task accept|reject` on the command line sends nothing: the meta-thread runs
those commands itself, so notifying it would only echo its own action. A refused action (403, 409,
and so on) writes no notice.

### Message text

There is one line, plus the comment when there is one:

- Approve with no comment: `NF-084 approved on the board.`
- Approve with a comment: `NF-084 approved on the board: <comment>`
- Reject: `NF-084 rejected on the board: <comment>`. The board already requires the comment.

The comment is passed through verbatim, without trimming its inner text. The request body is
already capped at 16 KiB, well under T3's 120 000-character prompt limit
(`OrchestratorMcpPrompt`), so no truncation is needed. The text names the task key only. The
meta-thread reads everything else, including the repair brief, from `nf task show`. What the
meta-thread does when it receives the message belongs to the `nf-meta` skill (see follow-ups).

### Which thread receives the notice

1. The `coordinator_thread_id` of the task's latest attempt, if that thread is still one of the
   project's coordinator threads (`selectCoordinatorThreads`).
2. Otherwise, the project's most recently registered coordinator thread: the latest
   `coordinator_threads.created_at`, falling back to the legacy `projects.coordinator_thread_id`.
3. Otherwise, there is no recipient. The notice is stored with state `no_coordinator` and nothing
   is sent.

The thread id is taken from the store when the notice is created and saved on the row. It never
comes from the HTTP request.

### Idempotency

- Each notice belongs to exactly one decision event. `coordinator_notices.task_event_id` is
  `UNIQUE` and references the `task_events` row that `acceptTask` or `rejectReview` wrote in the
  same transaction. Repeating the same Approve or Reject cannot create a second event, because
  `done -> done` and `working -> working` are illegal transitions (409). So a retried board
  request, a double click, or a second tab gets 409 and no second notice. A task that goes back to
  review and is decided again is a new event and correctly gets a new notice.
- Each notice is sent at most once while the server is running. The sender claims a row in a
  conditional `UPDATE … SET state = 'sending' WHERE id = ? AND state IN ('pending', 'failed')`, so
  two `nf serve` processes, or an inline send racing the background drain, cannot both send it.
- Before resending after an uncertain failure, NF checks whether the first try landed. The
  uncertain cases are a timeout, a crash while the row is `sending`, or an `unreachable` result
  after the request may already have reached the server. In those cases, before any new send, NF
  looks read-only in `orchestration_v2_projection_messages` for a user-role message in the target
  thread with `created_at >= notice.created_at` whose text equals the notice text. If it finds
  one, the notice becomes `sent` with that `message_id`, and nothing is sent again. Every send
  makes this check, because a try that certainly never reached T3 (`t3` not installed, or no
  server running) can follow an uncertain one.
- Retries are bounded. The drain retries `failed` notices on its own timer with backoff, at most
  5 automatic tries. A try that never reached T3 is not counted and is repeated every 30 seconds,
  so the notice arrives soon after T3 opens. A notice older than 24 h becomes `expired` and is
  never sent automatically, so an old decision cannot wake a thread long after the fact.

### When there is no coordinator or T3 cannot be reached

The board action always succeeds once the store commits. Delivery never changes the HTTP status of
the decision.

- The response is still `200 { key, action, status }`, with an added
  `notice: { state, reason? }`. The server tries one send inline, bounded to 5 s, so the response
  usually already shows the final state. If the send is still running it returns `pending`.
- The states are:
  - `pending`: queued, not yet tried.
  - `sending`: claimed by a sender.
  - `sent`: delivered. The row also stores `delivery` as `started` or `queued`, plus
    `t3_message_id` and `t3_run_id`.
  - `failed`: the last try failed. The row stores `reason`, the one stderr line from `t3`, and an
    error kind: `t3_missing`, `server_not_running`, `unreachable`, `thread_not_found` or
    `rejected`.
  - `no_coordinator`: no thread to notify.
  - `expired`: older than 24 h and never delivered.
- `thread_not_found` and `rejected` are not retried automatically. They need a person to look.

### How the board shows delivery

- Below the decision in the task detail, and as a small chip on the card after a decision, the
  board shows:
  - `sent` with `started`: "Coordinator notified".
  - `sent` with `queued`: "Coordinator notified (queued after its current turn)".
  - `pending` or `sending`: "Notifying coordinator…".
  - `failed`, `no_coordinator` or `expired`: "Not notified: <reason>", plus a "Notify again"
    button for `failed` and `expired`.
  - Example reasons: "no coordinator registered — run `nf coordinator register`", "T3 Code is not
    running", "thread not found".
- `BoardPageData` carries the latest notice per task. It is part of the store data, so it is in
  the ETag, and the existing board polling picks up state changes without new endpoints for
  reading.
- "Notify again" calls `POST /api/tasks/<key>/notices/<id>/retry`. It is guarded the same way as
  accept and reject. It moves the notice to `pending`, even an `expired` one, and runs the same
  sender with the same landed-check.

### Security

- `nf serve` keeps binding `127.0.0.1` only. The new retry route uses the existing
  `pageMayWrite` guard: the page's own random token, Origin and Host checked against
  `localhost` / `127.0.0.1` on the bound port, JSON content type, and the 16 KiB body cap. Accept
  and reject keep exactly that guard. No route takes a thread id or free text that NF would
  forward: the recipient comes from the store, and the text is built from the task key and the
  comment of a decision that passed the guard.
- No shell injection. NF runs `t3` with `execFile`-style argv: `thread`, `send`, `--json`, the
  thread id, and `-`. The message goes on stdin, so the comment never reaches a command line. On
  Windows `t3.cmd` is a batch file, which Node only runs through `cmd.exe`. Only the thread id
  goes into that argument string, and NF validates it first: it must be one of the project's
  registered coordinator threads and match `^[A-Za-z0-9:_-]+$`.
- NF handles no credentials. The `t3` command line mints a session as the same OS user and revokes
  it when it exits. NF never reads `userdata/secrets` or `server-owner.sqlite`. The session is
  `full-access`, and that is T3's choice for its own command line; NF only uses it to send one
  message.
- The comment becomes a prompt for an agent that runs tools. It comes from the person at the board,
  and only a page served by this `nf serve` instance can submit it, so it is trusted as much as
  typing into the thread. The message only names the task. The meta-thread re-reads state from
  `nf` rather than trusting the message text for anything beyond the comment.
- Which `t3` binary is used: `$NF_T3_CLI`, else `$T3CODE_CLI_PATH`, else
  `~/.t3/bin/t3.cmd` on Windows or `~/.t3/bin/t3` elsewhere. Tests point `NF_T3_CLI` at a fake
  script and never touch the real `~/.t3`.

## 3. Implementation tasks

Each task is one PR, in this order. Every task runs `bun run verify`. Tests use a temporary
`NF_HOME` and a fake `t3` set through `NF_T3_CLI`, a small script that records argv and stdin and
prints a canned `--json` result or a failure.

1. **Store: `coordinator_notices` migration and operations.**
   - Change: a new migration that adds the table (`id`, `project_id`, `task_id`, `task_event_id`
     UNIQUE, `thread_id` NULL, `text`, `state`, `error_kind`, `reason`, `delivery`,
     `t3_message_id`, `t3_run_id`, `tries`, `created_at`, `updated_at`). Add store operations to
     enqueue, claim, mark the result and list the latest notice per task.
   - Acceptance:
     - A store at the previous `user_version` opens and migrates (`compat.test.ts` still passes).
     - Inserting a second notice for the same `task_event_id` is refused.
     - When two claims race on one row, exactly one wins.
     - The SQL lives only under `persistence/`.

2. **Core: the decision and its notice in one transaction.**
   - Change: `acceptTask` and `rejectReview` return the id of the decision event. New board-only
     operations wrap each decision together with the notice enqueue and the recipient rules
     from section 2.
   - Acceptance:
     - Tests cover the text in all three variants.
     - Tests cover recipient choice: the latest attempt's coordinator, the newest registered
       thread, and none, which gives state `no_coordinator`.
     - A rolled-back decision leaves no notice.
     - `nf task accept` and `nf task reject` create no notice.

3. **Core: the T3 sender.**
   - Change: a `CoordinatorNotifier` service that resolves the `t3` binary and runs
     `thread send --json <thread> -` with the text on stdin and a 15 s timeout. It decodes the
     JSON result with Schema, maps exit status and stderr to error kinds, and performs the
     read-only landed-check against `statev2.sqlite` before any uncertain resend.
   - Acceptance:
     - The fake `t3` receives exactly the expected argv and stdin.
     - A canned `started` or `queued` result becomes `sent` with the message id and run id.
     - Each failure maps to its error kind.
     - After a simulated timeout, a matching message in a fixture `statev2.sqlite` marks the
       notice `sent`, and the fake `t3` is not called again.
     - A comment containing `&|"%^` reaches stdin byte-for-byte on Windows and POSIX.

4. **Serve: inline send, drain, retry route.**
   - Change: `serveTaskAction` uses the task 2 operations, tries one send inline with a 5 s
     bound, and adds `notice` to the response. `nf serve` drains `pending` and `failed` notices
     on its sync tick with backoff and the limits from section 2. Add
     `POST /api/tasks/<key>/notices/<id>/retry` behind `pageMayWrite`.
   - Acceptance:
     - Accept or reject with the fake `t3` returns 200 and `notice.state = "sent"`.
     - With `NF_T3_CLI` pointing at a missing file, it returns 200 and `notice.state = "failed"`
       with `t3_missing`.
     - With no coordinator, it returns 200 and `no_coordinator`.
     - A repeated request returns 409 and creates no second notice or second send.
     - The retry route without the token or with a foreign Origin returns 403.
     - A notice older than 24 h is marked `expired` and never sent automatically.
     - The golden CLI outputs are unchanged.

5. **Board: show delivery state.**
   - Change: `BoardPageData` carries the latest notice per task. The task card chip and the
     detail line render the states from section 2, with "Notify again" for `failed` and
     `expired`.
   - Acceptance:
     - Each state renders the copy specified above.
     - "Notify again" posts to the retry route and the chip moves to "Notifying coordinator…".
       This is a `ui` task, so it needs light and dark screenshots of the card and the detail in
       `sent`, `queued`, `pending`, `failed` and `no_coordinator`.

6. **Manual end-to-end check (documented, not automated).**
   - Change: none in code.
   - Acceptance: with T3 Code running and a registered meta-thread, run Reject on a review task in
     a scratch project. Exactly one user message
     `<KEY> rejected on the board: <comment>` appears in the thread, and the thread starts a turn.
     The board shows "Coordinator notified". Pressing Reject again returns 409 and adds no second
     message.

### Follow-ups (not in this change)

- `skills/nf-meta`: say what the meta-thread does when it receives `<KEY> approved on the board…`
  or `<KEY> rejected on the board: <comment>`. On a rejection, start the repair attempt with the
  comment. On an approval, move to the next ready task. In both cases re-read `nf task show <KEY>`
  first. `skills/` is frozen while the benchmark round is open, so this waits until it closes.
- `nf doctor`, or a line in `nf serve` start-up output, that reports whether `t3` was found and
  the server is running, so "not notified" can be diagnosed ahead of time.
