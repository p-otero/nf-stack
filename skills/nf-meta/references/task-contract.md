# Tasks and attempts

## Store

Task keys are `<PREFIX>-001`, attempt keys `<PREFIX>-001-A1`, with the project's prefix. `nf project set --prefix XYZ` changes the current project's prefix and re-keys its tasks and attempts.

Reuse the project's authorized tracker if any; keep only missing execution references locally. Otherwise, when `nf` is on PATH, it is the store (SQLite in `$NF_HOME`, default `~/.nf`). Only the coordinator writes tasks and attempts, only through `nf`; never touch the database or `.nf/tasks.json`. Add `--json` to read. `nf` rejects illegal transitions, a second live writing attempt, cycles and `done` with unpassed acceptance. Never restore a backup while an `nf` command runs.

- Tasks: `nf task add --title --goal --acceptance (repeat) [--depends-on NF-001] [--parent NF-001] [--profile] [--strategy s] [--status proposed|todo] [--ui] [--kind implementation|design]`; `list`, `show`, `next`, `approve`; `set NF-001 --status s [--reason] [--blocker JSON]`; `check NF-001 --item n --result pass|fail|unverified --evidence` (start evidence with `cmd: <command>` when a command verifies it; `nf review decide` counts those); `accept [--approved-by-user]`; `reject --comment`; `intervene --note`; `depend --on [--parent]`.
- Attempts: `nf attempt start NF-001 --kind --mechanism --provider --model --profile --strategy --reason [--branch] [--override --reason]` prints the attempt key and its client request id before dispatch. It refuses past policy `limits`, an integration without `--branch`, a second live integration on that branch, an integration without a succeeded review or a `review_decision` skipping one, and any attempt while a `needs` dependency is neither done nor integrated on its `--branch` (any branch without one); `update` (`--status` while live; thread/task IDs, worktree, branch, `--add-commit` also after finish) and `finish --status succeeded|failed|cancelled|superseded`; `show A --reports --attachments`; `attach A --file path --theme light|dark --name screen`, `detach A <id|name>`; `reconcile` judges each live attempt from T3's state (read-only; `--apply` records a missing thread as `unknown`, a finished failure as `failed` and a `stale_dispatch` as failed `dispatch_lost`, freeing locks and limit slots; never the task); `nf status` lists live attempts with liveness and ready tasks.
- Workers append `nf attempt report <attempt> --kind checkpoint|result`; it never changes task state. `nf import` loads an existing `.nf/tasks.json` once.

Without `nf`, use `.nf/tasks.json` in the durable primary checkout, not a worktree; workers report only in their final message. Keep `.nf/` untracked: if `git ls-files -- .nf` lists files, stop and ask; otherwise append `/.nf/` to `info/exclude` in the Git directory if missing and confirm `git check-ignore .nf/tasks.json` before writing. Never edit the shared `.gitignore` or commit state. Write valid UTF-8 JSON, preserve unrelated records and re-read to validate.

Times are ISO 8601 UTC. Record only real host IDs; unknown values stay `null`.

```json
{
  "schema_version": 2,
  "coordinator": { "environment_id": null, "thread_id": null, "thread_link": null },
  "tasks": []
}
```

Upgrade a `schema_version: 1` file in place, adding missing fields as `null`.

## Task

- `id` (`NF-001`, never renumbered), `title`, `goal`, `acceptance` (list of observable checks).
- `status`: `proposed`, `todo`, `working`, `review`, `blocked`, `done`, `cancelled`.
- `depends_on`: edges `{key, kind}`, no cycles. Link each subtask to its app with `parent` (`--parent`): never blocks; the app closes once its `parent` children are done. Use `needs` (`--depends-on`) only for real ordering: it blocks attempts until the dependency is done or integrated on the target branch.
- `authorization` (allowed work and exclusions).
- `profile`, `analysis_mode` (`review` | `autonomous`) when relevant.
- `strategy` (`direct`, `plan`, `cheap`, `review`, `auto` or none; attempts inherit).
- `attempts`, `evidence` (exact checks, results, commits).
- `accepted_first_pass`: true only if the first implementation attempt was accepted without repair.
- `human_interventions`: count of user corrections, manual edits or decisions.
- Optional: `source`, `design_ref`, `decision_needed`, `blocker` (failing acceptance, no-progress cycles, tried hypotheses, last verified state, checkpoint, escalations), `superseded_by`.

A `todo` task is ready when `needs` dependencies are `done`, decisions resolved and no attempt may still own it. Ready is derived, never stored.

Transitions: `proposed` → `todo` on user approval (or autonomous mode); `todo` or `review` → `working` when a writing attempt starts; `working` → `review` when a succeeded writing attempt ends with no other live one and every acceptance item is checked, or `blocked` with a concrete condition; `review` → `done` only with verified acceptance and integration evidence; a parent (a task with `parent` children, else any dependents) goes straight to `done` with `nf task accept` once they are all done; a `design` task needs a person's approval; `review` → `working` on `nf task reject --comment`, keeping the comment as `decision_needed`; `blocked` → `todo` once resolved; anything unfinished → `cancelled` after stopping its work. Reopen `done`/`cancelled` only on explicit request.

## Attempt

At most one active writing attempt per task. Record before dispatch, complete after:

- `id` (`NF-001-A1`), `kind` (implementation, integration, research, design, review), `status` (dispatching, active, succeeded, failed, cancelled, superseded, unknown).
- `mechanism`: `delegate_task`, `t3_thread_launch`, `thread_send_reuse`, `fork` or `direct`.
- `environment_id`, `thread_id`, `thread_link`, `task_id` (T3 delegated task ID), `client_request_id`.
- `provider_instance_id`, `model`, `options` as requested; `executed_model` when T3 reports a different one.
- `profile`, `reason` (one line: why this model, why delegate), `fallbacks` (routes tried before, with failure and reset).
- `context_mode` (`fresh`, `fork`, `reuse`, `compact`); `reuse` needs `source_thread_id` from a finished attempt of the same task.
- `repair_of` (attempt ID) for repairs.
- `started_at`, `ended_at`; `base_commit`, `worktree`, `branch`, `commits` or a recoverable diff location.
- `outcome`, `failure` (class + evidence), `retry_at` (host reset), `last_verified`, `remaining`.

Never store tokens, credentials, transcripts, tool logs or quota guesses; usage and cost derive from T3 through `thread_id`.

## Result contract

Workers end with:

```text
TASK: NF-001
ATTEMPT: NF-001-A1
RESULT: SUCCEEDED | BLOCKED | FAILED
OUTCOME: <observable result>
WORKTREE / BRANCH: <path and branch, or n/a>
COMMITS / DIFF: <SHAs or recoverable diff location>
CHECKS: <exact command -> PASS | FAIL | NOT RUN + reason>
REMAINING: <unfinished work and checkpoint, or none>
RISKS: <residual risks or needed decision, or none>
```

A blocked result adds `BLOCKER` (`reasoning_stalled`, `environment`, `decision_needed` or a specific cause), `TRIED`, `LAST_VERIFIED`, `CHECKPOINT` and `NEEDS`.

Discussion threads (review mode) end with a single message sent to the coordinator:

```text
NF-RESULT <topic>
decision: <one line>
tasks:
  - title: <title>
    goal: <observable outcome>
    acceptance: [<verifiable check>, ...]
    depends_on: [<task id or title>]
    profile: bounded | reasoning | lookup
END
```

Match late results to their attempt; a superseded result never closes or reopens work automatically.
