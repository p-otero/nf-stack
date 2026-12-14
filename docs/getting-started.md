# Getting started

## Requirements

- Node 24.13 or newer.
- `git`.
- `gh` is optional. The board uses it to show pull request state.
- T3 Code, to run agents. [Without T3 Code](#without-t3-code) lists what still works.

## Install from npm

```sh
npm i -g @p.otero/nf-stack
nf setup
```

The package carries the CLI as one JavaScript bundle and the prebuilt board page, so the install
builds nothing.

`nf setup` links the `nf-*` skills the package ships into `~/.agents/skills` and `~/.claude/skills`.
It then checks the install: `nf --version`, `nf status`, `nf policy status`, and the `/api/health`
route of an `nf serve` it starts on a free port and stops again. Each step prints what it did, and
running it again changes nothing.

`nf skills link --dry-run` shows what the links would change. A target that is a real folder, or a
link to another place, is skipped unless you pass `--force`.

## Install from a checkout

To run NF from its TypeScript sources you also need Bun 1.4 or newer:

```sh
git clone https://github.com/p-otero/nf-stack.git
cd nf-stack
bun run setup
```

`bun run setup` checks those prerequisites, runs `bun install`, builds the board bundle, links the
`nf` command and then runs `nf setup`, so a checkout goes through the same skills, store and
live-board checks as an npm install. If `nf` is not on the `PATH`, it tells you to add
`~/.bun/bin`.

Update an existing checkout with the same command:

```sh
git pull
bun run setup
```

## Register a project

Run this once per project, inside its Git repository:

```sh
nf init
```

Worktrees resolve to the primary checkout, so one registration covers them all. The setup output
says when the checkout you are in is not registered yet. [Tasks and store](tasks.md#task-keys)
explains the key prefix `nf init` chooses.

## Open the board from T3 Code

```sh
nf t3 init
```

This adds a Board script, `nf serve` and its preview URL, to the `t3.json` at the root of the
registered checkout. Import it in T3 Code: project Actions settings → **Import scripts** →
**Import from t3.json**. The details are in [Board](board.md#register-the-board-in-t3-code).

You don't have to keep that script running: the first task or attempt you record starts the board
[in the background](board.md#in-the-background). `nf serve status` says where it is, and `nf serve stop`
turns it off.

## Choose the models

The routing policy in `~/.nf/policy.yaml` belongs to this machine. Run `/nf-autoconfigure` in T3
Code: it reads the model catalog T3 offers. With an existing policy, it shows a diff and writes it only
after you approve. With no policy yet, it writes one from the catalog with the template's price caps and
reports what it wrote; ask it to run `nf policy propose` without `--init` if you want to see the diff
first. `nf setup` repeats that hint while the policy is missing or its catalog is stale. See
[Policy](policy.md).

## The skills

| Skill | What it is for |
| --- | --- |
| `nf-autoconfigure` | Proposes this machine's routing policy |
| `nf-meta` | Turns a project's main T3 Code thread into the coordinator: it creates and routes tasks, keeps their state and accepts them, and never edits product code |
| `nf-direct` | Does the current task in the thread itself, while NF records the task and the attempt |
| `nf-worker` | Implements or integrates one bounded task from a brief |
| `nf-review` | Reviews a result independently, read-only |

You start the first three by name (`/nf-meta`). A coordinator names `nf-worker` and `nf-review` in
the briefs it sends.

The skills call `nf` instead of editing `.nf/tasks.json` by hand; without `nf` on the `PATH` they
fall back to that file. `nf import` loads an existing one into the store.

## Without T3 Code

`nf` itself never starts a model, so these work without T3 Code: tasks, attempts, acceptance,
dependencies, the board and its Git tab.

These need T3 Code: the threads that `nf-meta` creates, the model catalog behind the policy, the
[liveness](attempts.md#liveness) of running attempts, and the token usage of T3 threads.
