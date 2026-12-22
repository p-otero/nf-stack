# NF-Stack

NF-Stack is a task board for your coding agents. You write what each task must do and how to check
it. Your agents do the work. NF-Stack records who did what, what it cost and the evidence that it works.

![The board: tasks in To do, Working, Review, Blocked and Done. Each card shows its model, its cost, how many checks passed and whether the code is merged](https://raw.githubusercontent.com/p-otero/nf-stack/main/docs/images/board.png)

## Why you'd want it

With several agents working at once it is easy to lose track: which chat changed what, whether anyone
tested it, what is still open. With NF-Stack:

- Every task has a checklist, and it can't be closed until each item is marked as passed.
- One page shows what is waiting, running, ready for you to look at, and done.
- A second agent can review the work of the first before it is merged.
- Designs and big visual changes wait for your approval.
- You see roughly what each task cost and how many tries it took.

It runs on your machine, next to [T3 Code](https://t3.codes), an open-source app for running coding
agents such as Claude Code and Codex. You get a command (`nf`), the board, and five *skills*:
instructions that teach your agents to use both.

## How it works

```text
 You say what you want
   │
   ▼
 Coordinator: an agent in T3 Code that splits the work and never edits code
   │
   ├──► writes the task and its checklist ───────────────► NF-Stack
   │                                                         ▲
   └──► starts other agents in T3 Code, one per task         │
          │                                                  │
          └──► they change the code and report back ─────────┤
                                                             │
 You approve what needs a person, on the board ──────────────┘
```

T3 Code runs the agents: their conversations, their copies of the code, the models you can use.
NF-Stack keeps the record, using three words you will see everywhere:

- A **task** is something you want done, with a goal.
- Its **acceptance** is the checklist that says when it is done. Each item stores its evidence, such as
  the test command that passed.
- An **attempt** is one try at the task by one model. A failed try, a fix and a review are each their
  own attempt, so you can see what it really took.

## What you need

- Node 24.13 or newer, and `git`. GitHub's `gh` command is optional: the board uses it to show pull
  requests.
- T3 Code, to run agents. `nf` never starts a model by itself.

Without T3 Code you can still write tasks, record attempts and checks by hand, and use the board. You
don't get the coordinator, live agent status or token usage per task.

Some limits to know about: it is for one person on one machine, with no accounts and no sharing. All
data is in one SQLite file in `~/.nf`, and the board is only reachable from your own computer. An item
passes because someone, often the agent, marks it as passed: NF-Stack stores the evidence but doesn't
run the command again. Costs are estimates from public prices; a model without a known price shows `—`.

## Set up with your agent

Paste this into your coding agent in T3 Code, in the project where you want to use NF-Stack:

```text
Set up NF-Stack (the nf command, its board and its agent skills) in this project. It needs
Node 24.13+ and git; gh is optional. The commands are the same in bash and PowerShell.

It also changes things outside this repository: a global npm package, skill links in
~/.agents/skills and ~/.claude/skills, and data in ~/.nf. Tell me so and wait for my OK
before step 2.

If a step fails, stop, show me the command and its output, and ask. Don't work around it: no
sudo, no --force, no changes to the release-age settings of npm or any package manager. Never
overwrite an existing ~/.nf/nf.db or ~/.nf/policy.yaml.

1. Check versions. Stop if Node is too old or git is missing; continue without gh.
   node --version
   git --version
   gh --version
2. Install the package:
   npm i -g @p.otero/nf-stack
3. Preview the skill links. If any says "skipped", ask me before replacing that folder:
   nf skills link --dry-run
4. Link the skills and check the install:
   nf setup
5. Register this repository:
   nf init
6. Ask if I want a Board button in T3 Code. If so, run this (it writes t3.json here) and
   tell me how to import it:
   nf t3 init
7. Choose which models do which work with the nf-autoconfigure skill. If you can't see the
   skill yet, skip this and tell me to run /nf-autoconfigure in a new thread. Use
   "nf policy propose" without --init, even with no policy yet: it only saves a proposal.
   Show me its diff, and run this only after I approve it:
   nf policy apply
8. Check the result:
   nf status

Then report the versions of Node, git, gh and nf, what changed on this machine and in this
repository, and what you skipped and why.
```

## Set up by hand

```sh
npm i -g @p.otero/nf-stack
nf setup
```

`nf setup` links the skills into `~/.agents/skills` and `~/.claude/skills`, then checks that the command,
the data file and the board work. You can run it again at any time. Then, in your project's folder:

```sh
nf init
```

Updating from an older version? Read
[Upgrading](https://github.com/p-otero/nf-stack/blob/main/docs/upgrading.md) first. Data written by 0.4.0
may need [one repair](https://github.com/p-otero/nf-stack/blob/main/docs/upgrading.md#upgrading-from-040);
from 0.5.0, see [what changes for scripts and the board](https://github.com/p-otero/nf-stack/blob/main/docs/upgrading.md#upgrading-from-050).

## Your first task, by hand

This needs no agent. It shows what NF-Stack records, in a few commands. Write a task with two checks:

```sh
nf task add --title "Add a health endpoint" --goal "Monitoring can tell whether the API is up" --acceptance "GET /health answers 200" --acceptance "A test covers it"
```

It prints the task's key. The letters come from your project's name: in a project called `orchard` it
is `OR-001`. Use your own key below. Start an attempt, saying which model does the work:

```sh
nf attempt start OR-001 --kind implementation --mechanism direct --provider claudeAgent --model claude-sonnet-5-5
```

Make the change. Then mark each check with its evidence, finish the attempt and close the task:

```sh
nf task check OR-001 --item 1 --result pass --evidence "cmd: curl -i http://localhost:3000/health"
nf task check OR-001 --item 2 --result pass --evidence "cmd: npm test"
nf attempt finish OR-001-A1 --status succeeded --outcome "Endpoint and test added"
nf task accept OR-001
```

`nf task show OR-001` prints the whole record. To see it on the board, run `nf serve` and open
<http://localhost:4646/>; `nf serve --private on` opens it on your phone over
[Tailscale](docs/board.md#on-your-phone). `nf help` lists every command, and `nf help <command>` explains one.

## Let agents do it

The skills run those commands for you. In T3 Code, type the skill's name and what you want:

| Skill | What it is for | Who starts it |
| --- | --- | --- |
| `/nf-direct` | One task, done in the conversation you are in | You |
| `/nf-meta` | Several tasks: this conversation becomes the coordinator, which sends work to other agents and checks it | You, in the project's main thread |
| `/nf-autoconfigure` | Chooses which models do which kind of work on this machine | You, once, and when your models change |
| `nf-worker` | Does one task from written instructions and returns evidence | The coordinator |
| `nf-review` | Checks someone else's work without editing it | The coordinator, or you |

Start with `/nf-direct` for a single change, for example: `/nf-direct add a health endpoint with a test`.
Move to `/nf-meta` when you have several tasks or want the work reviewed by another agent.

## Documentation

| Page | What it covers |
| --- | --- |
| [Getting started](https://github.com/p-otero/nf-stack/blob/main/docs/getting-started.md) | Install from npm or a checkout, register a project, connect T3 Code |
| [Upgrading](https://github.com/p-otero/nf-stack/blob/main/docs/upgrading.md) | Updating, store migrations, the steps from 0.4.0 and 0.5.0 |
| [Tasks and store](https://github.com/p-otero/nf-stack/blob/main/docs/tasks.md) | Keys, states, dependencies, acceptance, backups |
| [Attempts and liveness](https://github.com/p-otero/nf-stack/blob/main/docs/attempts.md) | Which model an attempt uses, continuing a conversation, stuck agents, branches and pull requests |
| [Usage and prices](https://github.com/p-otero/nf-stack/blob/main/docs/usage.md) | Tokens, cost, `nf stats` |
| [Policy](https://github.com/p-otero/nf-stack/blob/main/docs/policy.md) | Which models do which work, price caps, models out of quota |
| [Review gate](https://github.com/p-otero/nf-stack/blob/main/docs/review-gate.md) | When a change needs an independent review |
| [UI review and design tasks](https://github.com/p-otero/nf-stack/blob/main/docs/ui-review.md) | Screenshots, approvals |
| [Board](https://github.com/p-otero/nf-stack/blob/main/docs/board.md) | Snapshot, live board, its HTTP routes |
| [Configuration](https://github.com/p-otero/nf-stack/blob/main/docs/configuration.md) | Files and environment variables |
| [Development](https://github.com/p-otero/nf-stack/blob/main/docs/development.md) | Working on NF, releasing it |

What changed in each version is in the
[changelog](https://github.com/p-otero/nf-stack/blob/main/CHANGELOG.md).

## License

MIT, see [`LICENSE`](https://github.com/p-otero/nf-stack/blob/main/LICENSE). The licenses of the
third-party work it includes are in
[`THIRD-PARTY-NOTICES.md`](https://github.com/p-otero/nf-stack/blob/main/THIRD-PARTY-NOTICES.md).
