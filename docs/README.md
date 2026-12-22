# NF-Stack documentation

Start with the [README](../README.md) for what NF is and a first task.

## Using NF

- [Getting started](getting-started.md): install from npm or a checkout, register a project, connect
  T3 Code.
- [Upgrading](upgrading.md): updating NF, store migrations and upgrading from
  [0.5.0](upgrading.md#upgrading-from-050) and [0.4.0](upgrading.md#upgrading-from-040).
- [Tasks and store](tasks.md): task keys, states, dependencies, acceptance, the store, its
  backups and cleaning up with `nf clean`.
- [Attempts and liveness](attempts.md): starting attempts, the route they record, reusing a thread,
  finding stuck ones, and the branch, commits and pull request they produced.
- [Usage and prices](usage.md): `nf sync`, `nf stats` and where prices come from.
- [Policy](policy.md): the models each kind of work uses, price caps, quota blocks and probes.
- [Review gate](review-gate.md): when a change needs an independent review.
- [UI review and design tasks](ui-review.md): screenshots, small and large changes, who approves.
- [Board](board.md): the snapshot, the live board and its HTTP routes.
- [Configuration](configuration.md): every file and environment variable NF reads.
- [Changelog](../CHANGELOG.md): what changed in each version.

`nf help` lists the commands; `nf help <command> [subcommand]` or `nf <command> --help` explains
one command, and `nf help --all` prints every option.

## Working on NF

- [Development](development.md): packages, commands, board components, releasing.
- [Architecture](architecture.md): package layout, schema and Effect conventions.
- [Lint](lint.md): the lint presets.
- [Coordinator rules enforcement](coordinator-enforcement.md): plan for enforcing the `nf-meta`
  rules.
- [Board decisions wake the meta-thread](design/board-wakes-meta.md): design of the coordinator
  notices.
