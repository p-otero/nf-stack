# Usage and prices

`nf sync` reads token usage, read-only, from T3 Code and Pi and attributes it to attempts. It also
records every subagent T3 spawned (app-owned and provider-native) and attributes it to the attempt
that launched it. `nf stats` reports the result.

```sh
nf sync
nf stats
nf stats --by model
nf stats --by coordinator --profile-breakdown
nf stats --all-projects
nf stats task OR-001
```

- `nf sync` reads both sources. `--source t3|pi` reads one, `--dry-run` writes nothing, `--json`
  prints data.
- `nf stats` prints one row per task, with tokens and API-equivalent cost.
- `--all-projects` includes coordination and unattributed usage.
- `nf stats task` prints the breakdown per attempt, its subagents and the cost to acceptance. It lists
  an attempt's subagents by kind and model, with the usage of its app-owned child threads as a
  sub-bucket; a child thread that is itself an NF attempt keeps its own usage.

While `nf serve` runs, it syncs [on a schedule](board.md#telemetry-sync).

## What is read and stored

Sources are `~/.t3/userdata/statev2.sqlite` (`NF_T3_STATE`), `~/.pi/agent/sessions`
(`NF_PI_SESSIONS`) and prices. Only numbers, IDs, model and provider names and timestamps are
stored; prompts and tool output are never read into the store.

Cost is `estimated` from the price chain (`~$` in human output) or `reported` by Pi. An unknown price
stays NULL and prints as `—`. Syncing again is idempotent, and forked Pi sessions are counted once
(`responseId`-based dedupe).

## Grouping with `--by`

`--by` takes `task`, `attempt`, `model`, `profile`, `month`, `strategy`, `context`, `coordinator` or
`review`. Human output notes `n < 10: indicative` for small samples.

### `strategy`

The coordinator records how it runs a task with `--strategy direct|plan|cheap|review|auto` on
`nf task add`, `nf task set` or `nf attempt start`; an attempt inherits the task's. The view compares
strategies by task count, spawns, cost to acceptance (quality-aware) and first-pass rate.

The coordinator thread's own usage and the spawns it made form their own `coordination` row, which
is no task and never counts in a first-pass rate. Tasks older than migration v4, which added the
column, stay unknown.

### `context`

The same metrics per context transfer (`fresh`, `fork`, `reuse`, `compact`). A task that changed
context counts in each, while the per-context acceptance costs still add up to the task-level cost.

### `model`

Adds spawns per model.

### `coordinator`

Compares coordinating models: tasks, accepted tasks, first-pass rate, repairs, human interventions,
each model's own turns priced per turn (a thread that switched models counts for each), the workers'
cost to acceptance and the total cost per accepted task. `--profile-breakdown` adds a sub-row per
task profile.

### `review`

Takes each task's latest `review_decision` event and groups the tasks by its rule, with the decisions
that ran a review or skipped one, the repair attempts behind each branch and its accepted first-pass
rate. Tasks the [review gate](review-gate.md) never decided form a `no_decision` row.

## Coordinator threads

```sh
nf coordinator register --thread <id>
```

This adds a coordinator thread beyond the project's recorded one. Like `nf sync` once the
coordinator's turns are ingested, it re-derives the attempts that thread left without a coordinator.

`nf attempt start` records the coordinator thread plus the model of its closest turn at or before the
start. Usage is written when a turn completes, so an attempt dispatched by the coordinator starts
before that turn is recorded; with no turn at or before the start, the first turn after it answers.
`--coordinator-model` overrides the model.

## Questions to the person

```sh
nf question ask --title "Can people buy without an account?" \
  --context - --option "Yes, ask only for an email" --option "No, keep accounts" \
  --recommend 1 --why "It removes the step people leave at" --blocks NF-012
nf question list [--all | --state answered] [--thread <id>] [--search <text>] [--all-projects]
nf question withdraw NF-Q1 --reason "the courier decides it" [--force <reason>]
nf question answered NF-Q2 --option 2 [--text "…"] [--force <reason>]
```

`ask` records the asking thread (`$T3CODE_THREAD_ID`, or `--thread <id>`), this machine and, with
`--environment-id`, the T3 environment, and prints the question's key, `<prefix>-Q<n>`. `--context -`
reads the context from stdin, `--option "label :: detail"` adds a detail, and `--recommend` takes the
option's number or label. The question waits on the board's [Inbox](board.md#inbox); the answer
arrives in the asking thread as a message. `withdraw` and `answered` close it from the thread, the
second for an answer given in chat; a question closes once, and a second close says who closed it.
Inside a T3 thread (`$T3CODE_THREAD_ID` set), only the thread that asked closes its question;
another thread needs `--force <reason>`, which is kept with the question. `list` takes `--all` or
`--state`, not both.

## Prices

Every price nf uses (`nf stats` costs, the policy's caps, `nf policy propose` and `resolve`) comes
from the same chain. The first match wins, and each answer carries the layer it came from
(`litellm`, `openrouter` or `manual`):

1. T3's cached LiteLLM rates, `~/.t3/userdata/usage-model-rates.json` (`NF_PRICES`).
2. OpenRouter's public catalog, `GET https://openrouter.ai/api/v1/models` (no auth, nothing about this
   machine in the request). `pricing.prompt` and `pricing.completion` are USD per token. A model's
   `openrouter` id in `model-traits.yaml` maps an NF model to it, and `:batch` variants are never
   used. The catalog is cached in `$NF_HOME/openrouter-models.json`, refreshed by `nf sync` and on
   demand when it is missing or older than 7 days.
3. Manual overrides in `$NF_HOME/policy.yaml`:

   ```yaml
   prices:
     "opencode-go/glm-5.3-flash": { input_per_m: 0.04, output_per_m: 0.08 }
   ```

`NF_OFFLINE` set to any value keeps nf on the cache and skips the network; without a cache the model
stays unpriced.

A price prints as `$0.14/$0.42 per M (openrouter)` in proposals and resolutions. `nf sync` prints the
layers it refreshed, and `nf stats` notes the layers its stored costs were estimated from.

## How tokens are counted

Both sources are normalized to one convention:

- `input_tokens` is uncached input only; cache reads and writes are separate.
- `output_tokens` already includes reasoning. `reasoning_tokens` is a reporting subset, never priced
  on top.

Pi already reports this shape. T3 reports input including its cache components, so `nf sync`
subtracts them, and marks a turn `partial` if the result would be negative. It also skips T3
local-command turns, whose counters are not model work.

T3 `otherUsage` has no cache split, so its reported input total is stored as-is with no cost
(`unknown`). Stats show those aggregate tokens in the `AGG-*` columns, outside the priced totals and
counted in the unknown-price events.
