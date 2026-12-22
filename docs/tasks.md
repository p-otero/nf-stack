# Tasks and store

A task has a title, a goal, a list of acceptance checks and a state. It closes when every check has
passed. The tries at it are its [attempts](attempts.md).

```sh
nf task add --title "Add a health endpoint" --goal "Monitoring can tell whether the API is up" --acceptance "GET /health answers 200"
nf task list
nf task next
nf task show OR-001
```

`nf task list` takes `--status` and `--all-projects`; its `--json` prints one summary per task — key,
title, status, kind, profile, strategy, ui, parents and needs dependencies, the acceptance item count
and how many pass and are not stale, `blocker` and `decision_needed` (`null` when empty) and `updated_at` — and
`--json --full` prints the whole record. `nf task next`
prints the next ready task, and `nf task show` takes `--events` for the history. Commands print
compact text; add `--json` for machine output. A rejected operation exits non-zero with a one-line
error.

## Task keys

Task keys are `<PREFIX>-<number>` (`NF-018`). Attempt keys add `-A<attempt>` (`NF-018-A1`).

Every project has a key prefix, unique in the store, derived from its name:

- A two-letter first word is already an abbreviation and becomes the prefix: `nf-stack` → `NF`.
- Otherwise it is the first two letters of the first word plus the first letter of the following
  words: `oxlint-rules` → `OXR`, `demo` → `DE`.
- A collision extends the prefix with the name's following letters (`NFS`), then a number.

Choose it yourself when registering, or change it later for the current project:

```sh
nf init --prefix XYZ
nf project set --prefix XYZ
```

The change re-keys the project's tasks and attempts without changing their numbers. A duplicate
prefix is rejected.

Every command that takes a key also accepts the legacy form (`T-018`, `T-018-A1`). Migration v6
assigned prefixes to existing projects and re-keyed their tasks. Recorded event notes keep the keys
they were written with: the audit trail is append-only.

## States

| State | Meaning | Next |
| --- | --- | --- |
| `proposed` | Suggested, waiting for a person's `nf task approve` | `todo`, `cancelled` |
| `todo` | Approved, not started | `working`, `cancelled` |
| `working` | A writing attempt has started | `review`, `blocked`, `cancelled` |
| `review` | The work is done and every check has a result on it | `done`, `working`, `cancelled` |
| `blocked` | Waiting on a stated condition | `todo`, `cancelled` |
| `done`, `cancelled` | Closed; `--reopen` returns it to `todo` | |

Starting a writing attempt moves the task to `working`, also from `review`. A writing attempt that
succeeds moves it to `review` unless a check is still unverified or [stale](#stale-results): then it
stays in `working` and the note names the missing ones.

## Deliver

Ordinary work closes in three commands. The merge happens outside nf, between the last two:

```sh
nf attempt start OR-001 --kind implementation --mechanism delegate_task --base-commit <sha>
nf task deliver OR-001 --pr 12 --pass all
nf task accept OR-001
```

`nf task deliver` does this in one transaction:

1. finishes the live implementation attempt as succeeded, or takes the latest succeeded one
   (`--attempt` says which one you mean, and fails if it is not that one);
2. records the pull request (`--pr`, a number or a URL);
3. marks the items in `--pass` as passed, with the evidence the worker
   [proposed](attempts.md#proposed-evidence);
4. moves the task to `review`.

`--pass all` covers the unverified and [stale](#stale-results) items. Any other item that already passed
or failed changes only when you give its number. An item without proposed evidence makes the command fail, naming the item and the
`nf task check` to run. After any refusal the store is as it was. An integration is not delivered: finish
it with `nf attempt finish`.

Items you leave out stay unverified or stale and are listed with the command that confirms them. As with `nf attempt finish`, they keep the task in
`working`; check them and deliver again.

Then it runs [`nf review decide`](review-gate.md) and prints whether the change needs a review, why, and
the next command. If that decision cannot be computed, the delivery stands, the exit code is 0 and the
output gives the reason and the `nf review decide` call to run, with `--base` or `--head` when it needs
one. With `--json`, `decision` is then `null` and `decision_error` holds the reason.

## Reject

`nf task reject OR-001 --comment "..."` sends a task in `review` back to `working` and refuses any other
status; see
[UI review](ui-review.md#reject-with-a-comment).

## Acceptance

Record each check with its evidence, then accept the task:

```sh
nf task check OR-001 --item 1 --result pass --evidence "cmd: npm test"
nf task accept OR-001
```

`nf task deliver --pass` records the evidence the worker proposed, without a `nf task check` per item.

Start the evidence with `cmd:` when a command verifies it; the [review gate](review-gate.md) can
count those.

### Stale results

Each result records the attempt it was checked on (the live implementation or integration, else the
latest succeeded one), that attempt's last recorded commit when there is one, and the time. When an
implementation or repair starts later, the result is stale: it says nothing about the new work. Review
and integration attempts leave results as they are.

`nf task show` keeps the old result and evidence and says where they come from:

```text
  1. [stale pass] GET /health answers 200  -- cmd: npm test  (checked on OR-001-A1, before OR-001-A2 started)
```

With `--json` the item has `attempt`, `commit`, `checked_at` and, only while it is stale,
`stale_since`, the attempt that made it so. The first three are absent when unknown. The board shows a
stale item as not verified, with the same explanation. Checking the item again, with `nf task check` or
`nf task deliver --pass`, clears the mark. Until then the task neither moves to `review` nor closes.

### Closing a task

`nf task accept` and `nf task set --status done` run the same checks before they close a task:

- every acceptance check passed, and none is stale;
- no review that asked for changes still stands: a later implementation or integration succeeded, or a
  later review accepted that commit or the [current head](review-gate.md#the-review-an-integration-needs);
- the task's children are closed (next section);
- a design task, or a large interface change, has a person's approval, and a `ui` task has its
  screenshots ([UI review and design tasks](ui-review.md)).

`--override --reason "..."` bypasses open children and a standing review, and records it. It does not bypass the design
and UI checks. A close is checked as the task was and as it now is, so `--kind` or `--ui`/`--no-ui` in
the same call cannot skip a check: change the kind or the flag in a separate call. Acceptance works
the same way: a call that closes the task cannot drop a criterion that does not pass, with
`--remove-acceptance` or with a new `--acceptance` list. Edit the list in a separate call.

## Dependencies

There are two kinds of edge between tasks:

- **needs** (`--depends-on OR-002`): real ordering. No attempt on the task starts until `OR-002` is
  done, or integrated on the attempt's `--branch`.
- **parent** (`--parent OR-001`): the task is part of a larger one. It never blocks an attempt.

A parent closes with `nf task accept` straight from `todo` or `working` once its children are done.
A cancelled child counts as closed once another child is done.

```sh
nf task depend OR-003 --on OR-002 --kind needs
nf task depend OR-003 --on OR-001 --kind parent
```

`nf task depend` adds an edge or changes the kind of an existing one. A new edge without `--kind` is
a needs edge, and an existing one keeps its kind.

`nf task add`, `nf task depend` and `nf import` refuse an edge that would leave tasks waiting on each
other, and name them. A task waits on what it needs, and a parent waits on its children: if P has
child C and C needs D, then D cannot need P. A closed task holds nobody, and neither does a needed task
that is already integrated.

A store from an earlier version can already hold such a loop, and reopening a closed task can wake one
up. The store opens as usual, and `nf task accept` on the parent names the loop and the two ways out:
make one of its needs links a parent link with `nf task depend <task> --on <other> --kind parent`, or
accept the parent with `--override --reason`.

## Store

The store is `$NF_HOME/nf.db` (default `~/.nf`): SQLite in WAL mode through Effect SQL
(`@effect/sql-sqlite-node`, backed by `node:sqlite`). Migrations run by themselves; see
[Upgrading](upgrading.md#the-store-migrates-itself). If another nf command holds the store locked past
the wait, a command fails with `store_busy` and asks you to run it again.

### Backups

```sh
nf backup
```

This writes a consistent snapshot to `$NF_HOME/backups/nf-<UTC timestamp>.db`. These and the copies
made before a migration are pruned to the newest 10 files, except that the newest copy made before a
migration is always kept. `NF_BACKUP_KEEP=n` keeps another number; a value that is not a positive
integer keeps 10.

To restore a backup, stop the board and delete `$NF_HOME/nf.db-wal` and `$NF_HOME/nf.db-shm`, then
copy the backup to `$NF_HOME/nf.db` while no `nf` command runs. Otherwise the restored store can read
as malformed.

### Cleaning up

```sh
nf clean
nf clean --yes
```

`nf clean` lists what NF no longer needs on this machine, with the space each item frees and a total,
and deletes nothing. `nf clean --yes` builds the list again with the same rules, deletes it and prints
every item it deleted. It does not reuse an earlier dry run, so an item that crossed a limit since then,
such as a task that turned 30 days old, is deleted too. Nothing runs it on a schedule. It covers:

| What | Removed | Flag |
| --- | --- | --- |
| Screenshots and files in `$NF_HOME/artifacts/<project>/<task>` | Of tasks done or cancelled and last changed more than 30 days ago | `--older-than <days>` |
| Store backups in `$NF_HOME/backups` | All but the newest 5; the newest pre-migration copy is always kept; a `.db` goes with its `-shm` and `-wal` | `--keep-backups <n>` (at least 1) |
| Board snapshots in `$NF_HOME/boards` | All but the newest 10 of each project; an `.html` and a `.json` with the same timestamp are one snapshot | `--keep-boards <n>` |
| Worktree folders git no longer knows | Never: they are only listed | |

A task's last change is its newest event, a new attempt or attachment on a closed task included.
Attachments of open tasks, of tasks changed within `--older-than` days and of tasks with an attempt
that has not finished are never touched. When its files go, `nf clean --yes` also detaches them from
their attempts and records an `attachment_detached` event, so the board no longer links them. A file
is only deleted when its real path, with links and junctions resolved, lies inside the real
`$NF_HOME`, and folders of tasks the store does not know stay.

A worktree folder is listed when it sits next to the project's worktrees, or an attempt recorded it,
and `git worktree list` no longer names it: its `.git` still points into the repository, or, with
`.git` gone, it still holds a good part of the repository's top-level files. Check it and remove it
yourself. `--json` prints the list, the total and, with `--yes`, what was freed.
