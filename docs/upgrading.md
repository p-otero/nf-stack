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
commands that update a checkout (`git pull && bun install`), and touches nothing.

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
