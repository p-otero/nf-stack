# Policy

The policy says which models this machine uses for each kind of work. It is one file,
`$NF_HOME/policy.yaml`: profiles of ordered candidates, disabled routes, the analysis mode and the
recovery rules. A *route* is a provider and a model, such as `pi` with `zai/glm-5.3`.

Use `/nf-autoconfigure` in T3 Code to write or update it. It wraps the commands below and applies a
change to an existing policy only after you approve the printed diff.

The template is
[`policy.example.yaml`](../skills/nf-meta/references/policy.example.yaml). `nf policy show` copies it
when the file is missing, validates the file and prints its profiles.

## Commands

| Command | What it does |
| --- | --- |
| `nf policy show` | Validates and prints the policy; `--profile p`, `--json` |
| `nf policy check < capabilities.json` | Merges a T3 `orchestrator_capabilities` result into the cached catalog; `--env <id>` (default `local`), `--file f` |
| `nf policy status` | One line. Exits 3 when the catalog is stale (older than 24 h) or was never checked |
| `nf policy propose < capabilities.json` | Compares the policy with the catalog and saves the proposal; `--file f`, `--env <id>`, `--reorder`, `--json`, `--init` |
| `nf policy apply` | Writes that proposal, with a timestamped backup; `--file p` |
| `nf policy resolve bounded` | Prints the first eligible candidate and its `delegate_task` target; `--env e`, `--exclude provider:model` (repeatable), `--approved` |
| `nf route list` | Blocked routes, whether each is manual or automatic, its attempt, and whether a probe is due |
| `nf route block`, `nf route unblock`, `nf route probe-result` | See [Blocked routes](#blocked-routes) |

In PowerShell, use `--file capabilities.json` instead of `<`.

## Catalog and resolution

`nf policy check` caches the catalog per environment, so the coordinator refreshes it only when
`nf policy status` says it is stale. Migration v3 added the `catalog_snapshots` and `route_blocks`
tables that hold the catalog and the blocks.

Resolution needs a cached local catalog. It skips a route blocked until its `ends_at` (or until
unblocked), validates every policy option against the catalog values, and prints the
`{providerInstanceId, model, options}` object `delegate_task` takes.

## Proposing a change

`nf policy propose` ranks the catalog routes from the versioned traits table
([`model-traits.yaml`](../packages/core/src/policy/model-traits.yaml)) plus the
[price chain](usage.md#prices) and the active route blocks. The table holds each model's family,
OpenRouter id, reasoning support and option names, context window, per-profile ranks and options, and
how many candidates a profile keeps.

It keeps the order the policy already has and only appends new routes after it, best rank first, then
the cheaper price. `--reorder` ranks the existing candidates too and prints where each one moved.

It prints one line per candidate to add, reorder, remove or mark unavailable, the routes a profile's
price rules keep out, and the models it cannot classify, which are never added automatically:

- A model the catalog dropped is proposed for `disabled`.
- A candidate whose provider instance is no longer in the catalog is removed. A pinned one stays where
  it is and is reported as broken.
- A blocked route is reported where it is and left alone.
- A candidate marked `pinned: true` is never moved.

On a machine without `policy.yaml`, `nf policy propose --init` plans against the template's caps and
frontier profile, writes the file in one step and prints what it wrote, so no approval or backup is
involved. Without `--init` nothing is written except `$NF_HOME/policy.proposal.json`, also when there is no
policy yet: review the diff, then `nf policy apply` creates the file.

`nf policy apply` refuses a proposal whose content hash no longer matches `policy.yaml`. It backs the
previous file up next to it (`policy.yaml.bak-<UTC>`), keeps comments, unknown keys and a profile's
rules through the `yaml` document API, and validates the result with the Policy schema.

## Price caps, allow-lists and the frontier profile

A profile may carry rules:

- `max_input_per_m` and `max_output_per_m`: USD per million tokens, from the same price chain
  `nf stats` costs with.
- `models`: the model IDs the profile may hold even without a price.
- `requires_approval`: the profile is used only when you agree.

A profile with rules writes its candidates under `candidates:`. A bare list keeps working and has no
rules.

```yaml
profiles:
  bounded:
    max_output_per_m: 15
    candidates:
      - { provider: pi, model: opencode-go/deepseek-v4.1-flash, options: { thinking: max } }
  reasoning:
    max_output_per_m: 20
    candidates:
      - { provider: pi, model: openai-codex/gpt-6.1-sol, options: { thinking: medium } }
  frontier:
    requires_approval: true
    models: [ claude-fable-5-2, gpt-6-astra ]
    candidates:
      - { provider: claudeAgent, model: claude-fable-5-2, options: { effort: max } }
      - { provider: pi, model: openai-codex/gpt-6-astra, options: { thinking: high } }
```

A model priced above a cap is never proposed for that profile. An existing candidate stays where it is
and is reported as `over_cap` with its price; a new one is listed under `over cap` instead of being
added. `nf policy resolve` skips an over-cap candidate with the same reason. A model with no price is
only proposed in a capped profile when the profile's `models` list names it.

A profile with `requires_approval: true` is never chosen by a skill: `nf policy resolve` exits non-zero
until the user agrees and the caller adds `--approved`.

`nf policy show` prints each profile's rules after its candidates, and `nf stats --by profile` lists
these profiles like any other.

## Limits

`limits` caps the live attempts of a project. Without it nothing is capped.

```yaml
limits:
  max_writers: 2
  max_reviews: 1
  per_route: { "pi:zai/glm-5.3": 1 }
```

`nf attempt start` refuses to go past a cap; `--override --reason "..."` starts anyway and records why.

## Blocked routes

```sh
nf route block --provider pi --model zai/glm-5.3 --reason quota --reset-at 2027-01-01T00:00:00Z --evidence "weekly limit"
nf route probe-result --provider pi --model zai/glm-5.3 ok --note "answered"
nf route unblock --provider pi --model zai/glm-5.3
nf route list
```

`--reason` is `quota`, `auth`, `availability` or `other`. `nf route unblock --all` clears every block.

### Automatic quota blocks

A failed attempt on quota blocks its route by itself: `nf attempt finish --status failed
--failure-class quota`, or a failure detail carrying the provider's 429 body, records a block with
`source: auto` linked to that attempt.

NF reads the reset time from the provider's message and normalises it to UTC:

- zai's code 1308 states UTC+8 and is recognised on any route it arrives through.
- An instant spelled with `Z`, `UTC`, `GMT` or an offset is used as written. `UTC` and `GMT` carry an
  offset when the message states one: `UTC+8`, `UTC+08:00`, `GMT+0800` and negative ones all stand for
  the instant they name. A word that merely starts with `z` is not a zone.
- OpenAI and Codex give an ISO instant or a "try again in …".
- When a message names several dates, the earliest one still ahead wins.

NF only believes a reset up to 35 days ahead, longer than any monthly quota, and ignores one that is
already past, so a misread date cannot block a route for years. Either case falls back to
`recovery.quota_block_minutes` (default 60). A manual `nf route block --reset-at` is kept as written.

A manual block or `nf route unblock` wins over an automatic one. Every blocking period keeps its start
and end in the store, so stats can measure blocked time.

### Probes

A probe is one cheap check that a blocked route answers again. A quota block, manual or automatic,
records when it may be probed: `blocked_at` + `recovery.quota_probe_minutes` (default 45), or the
provider reset when that is later, so no probe fires before the reset. Once that passes, `nf route
list` and `nf policy resolve` report the route as `probe_due`, once per window, since every probe
result opens a new one.

`nf route probe-result` records the check as a route probe event, never an attempt. `ok` ends the
block, so resolution and delegation can use the route again. `fail` moves the window one interval
forward. A block with another reason never becomes probe due, and a probe needs an active quota block.

## Recovery

| Key | Default | Meaning |
| --- | --- | --- |
| `recovery.quota_block_minutes` | 60 | How long a quota failure blocks its route when no reset can be read |
| `recovery.quota_probe_minutes` | 45 | How long a quota block waits before it may be probed |
| `recovery.dispatch_timeout_minutes` | 15 | How long a live attempt may wait for its thread before it is [`stale_dispatch`](attempts.md#liveness) |

The [review gate](review-gate.md) is the policy's `review_gate` block.
