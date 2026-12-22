# Upgrading

The [changelog](../CHANGELOG.md) says what each version changed. To update:

```sh
npm i -g @p.otero/nf-stack
nf setup
```

From a checkout, run `git pull` and `bun run setup`. The board in the background
[restarts on the new version](board.md#in-the-background) by itself. Stop an `nf serve` that runs in a
terminal first and start it again afterwards.

## The store migrates itself

Every command opens the store at its latest schema, so the first `nf` after an update migrates the
database. Before it applies pending migrations, nf copies the store with `VACUUM INTO` to
`$NF_HOME/backups/nf-pre-v<current schema>-<UTC timestamp>.db` and names that file on stderr, so you
can restore it if the migration goes wrong. When that copy cannot be written, nf aborts and the
store stays at its old schema. A fresh store (no `nf.db` yet) needs no copy.

[Backups](tasks.md#backups) explains how to restore one.

The store records its schema version in SQLite's `user_version`. If a newer nf has migrated it, an
older nf refuses it before opening it: it prints the store's version, its own latest version and the
command that updates it, and touches nothing. From 0.7.1 on it names the command for your install
(`npm i -g @p.otero/nf-stack@latest` from npm, `git pull && bun install` from a checkout); 0.7.0 and
earlier always name the checkout command, so from npm run `npm i -g @p.otero/nf-stack@latest`.

## Upgrading from 0.7.0

### The store moves to schema v17

The first 0.7.1 command moves the store to schema v17 and first writes a backup,
`$NF_HOME/backups/nf-pre-v16-<timestamp>.db`. After that, 0.7.0 cannot open the store. To go back,
follow the steps of [the next section](#the-store-moves-to-schema-v16) with that backup and
`npm i -g @p.otero/nf-stack@0.7.0`; it loses any task changes made since the upgrade.

Every acceptance result and its evidence stay. A result gets the attempt it was checked on when its
check is in the task's history, and none becomes stale until another implementation or repair starts.

### A review ends with a verdict

`nf attempt finish --status succeeded` on a review attempt is refused without
`--verdict accept|changes`. Add `--reviewed-head <sha>`, the commit the reviewer read. Reviews that
ended before the upgrade keep opening an integration as they did. See
[Review gate](review-gate.md#the-review-an-integration-needs).

### Rejecting, repairs and closing

- `nf task reject` and the board's Reject work only on a task in `review`. Start a `todo` task with
  `nf attempt start`.
- A repair or a new implementation makes the acceptance results checked before it stale. Check each
  item again (`--check` in the worker's report and `nf task deliver --pass all`, or `nf task check`):
  until then the task stays in `working` and `nf task accept` refuses it.
- `nf task accept` refuses while a review that asked for changes stands: repair and review again, or
  pass `--override --reason <text>`.
- A review finished with `--verdict accept` but no `--reviewed-head` and no recorded commit opens no
  integration; add it with `nf attempt update <REVIEW> --add-commit <sha>`.

### The board's API

`POST /api/tasks/<KEY>/accept` and `/reject` need `shown`, the revision the caller looked at:
`{"shown": {"attempt": "NF-001-A2", "commit": "<sha or null>", "updatedAt": "<task updated_at>"}}`.
Without it they answer 400; when the task changed since, 409 with `"code": "task_changed"` and
nothing is recorded. `POST /api/answers` answers 409 when it recorded none of the answers.

### A proxy in front of the board

A request for `localhost` or `127.0.0.1` that carries `X-Forwarded-For`, `X-Forwarded-Host` or a
`Tailscale-*` header gets 403. A local reverse proxy must not add those headers; reach the board from
other devices with `nf serve --private on`.

## Upgrading from 0.6.0

### The store moves to schema v16

The first 0.7.0 command moves the store to schema v16 and first writes a backup,
`$NF_HOME/backups/nf-pre-v15-<timestamp>.db`. After that, 0.6.0 cannot open the store.

To go back to 0.6.0:

1. `nf serve stop`;
2. `npm i -g @p.otero/nf-stack@0.6.0`;
3. delete `$NF_HOME/nf.db-wal` and `$NF_HOME/nf.db-shm`;
4. copy the backup over `$NF_HOME/nf.db`.

Going back loses questions, answers and any task changes made since the upgrade.

### A value starting with one dash

Any value that starts with one dash, placed after an option that takes a value, is now taken as that
value. For example, `nf task add --title -x` creates a task titled "-x", where 0.6.0 refused it.
`--opt --word` still fails as "ambiguous".

## Upgrading from 0.5.0

### `nf task list --json` prints a summary

Each task is now a summary instead of the whole record:

| 0.5.0 field                     | 0.6.0 summary                             |
| ------------------------------- | ----------------------------------------- |
| `acceptance` (the items)        | `acceptance: { "total": 2, "pass": 1 }`   |
| `depends_on`, `dependencies`    | `parents` and `needs`, lists of task keys |
| `blocker`, `decision_needed`    | the same, `null` when empty               |
| `goal`, `evidence`, other brief | left out                                  |

A script that reads whole records passes `--full`, which prints them as 0.5.0 did:

```sh
nf task list --json --full
```

### The board starts by itself

`nf attempt start`, `nf task add`, `nf task deliver` and `nf coordinator register` start the live
board in the background, on `127.0.0.1:4646`, when it is not running. It stays off when:

- `NF_HOME` is set, unless that home's `config.yaml` says `serve.autoStart: true`;
- [`serve.autoStart`](configuration.md#serveautostart) is `false`;
- you ran `nf serve stop`, until `nf serve --background`.

This concerns you if you run `nf serve --port <n>` in a terminal: the first of those commands starts a
second board for the same store on 4646. Run yours in the background instead, which also keeps the
port:

```sh
nf serve --background --port 5050
```

If another program holds port 4646, nothing starts and `nf serve status` says the port is in use;
choose a port the same way. [In the background](board.md#in-the-background) has the details.

### The board answers only its own address

In 0.5.0 only writes checked the Host. Now reads do too: the board answers when the Host is
`localhost` or `127.0.0.1` on its own port, or its [tailnet address](board.md#on-your-phone). An SSH
tunnel that forwards a different local port, such as `ssh -L 8080:127.0.0.1:4646`, gets 403. Forward
the same port:

```sh
ssh -L 4646:127.0.0.1:4646 my-server
```

### New refusals

Each refusal names what to run instead.

- `nf task set` cannot drop an acceptance item that doesn't pass and close the task in the same call.
  Edit the list first, then close it.
- `nf task add`, `nf task depend` and `nf import` refuse a link that leaves a parent and its children
  waiting on each other. A store that already has such a loop still opens, and `nf task accept` on the
  parent says how to get out.
- `nf review decide` asks for `--head` when the repair of an integration recorded no commit, and for
  `--base` when a repair after an integration recorded no base.

## Upgrading from 0.4.0

This affects you only if you used `nf task add --parent X --depends-on Y` in one command with
0.4.0. That version stored both edges as `parent`, so a task that merely needed `Y` looks like a
child of `Y`.

Accepting a task from review now checks its parent children, so such a store can refuse with a
message like this:

```text
children not done: T-003 (todo)
```

Here `T-003` only needed `T-002`. The refusal itself names the repair for a child that carries the two
`parent` edges 0.4.0 wrote, which turns the extra one back into a needs edge:

```sh
nf task depend T-003 --on T-002 --kind needs
```

Nothing is migrated automatically, because the rows cannot say which edge was the real parent. Use
the keys your message prints.
