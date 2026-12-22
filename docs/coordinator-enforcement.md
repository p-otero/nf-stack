# Enforcing the coordinator rules (NF-087)

Plan for [#12](https://github.com/p-otero/nf-stack/issues/12); design only, no product code here.
Coordinators on long contexts drift from `nf-meta`: integrators as plain threads, runnable tasks left in
`todo`, hand integration, unbound thread ids, unchecked acceptance. Each rule below moves as far down these
levels as it can, or is explicitly advisory.

## Levels

### (a) nf invariant — a command refuses

Domain checks surfaced as `NfError`, exit 1. **Shipped:** legal transitions, the accept gate
(`acceptance_incomplete` refuses unchecked criteria), one live writer (`live_writer`), `review` → `working` on
a writing attempt (NF-079), reuse refusals (NF-077), `frontier` needs `--approved`, frontmatter validation
(NF-078), design acceptance (NF-083, in flight). **New:** `nf attempt start --kind integration` accepts only
mechanism `delegate_task` (`invalid_mechanism`); implementation with `t3_thread_launch` warns and requires
`--reason` — the drift modes, since plain threads never wake the coordinator. Repairs may `thread_send_reuse`;
`direct` untouched. **Cost:** none at runtime. **False positives:** a deliberate plain-thread implementation
is exactly what is refused. **Bypass:** none inside nf — the refusal is the data path; the kind can be
mislabeled. **Test:** CLI tests assert the message and exit code per combination; help updated.

### (b) git hook installed by nf

`nf hooks install` writes `pre-commit` into the hooks directory of the repository containing the project's
registered `root_path` (the durable primary checkout `nf init` recorded). Hooks live in `$GIT_COMMON_DIR`,
shared by every worktree of the repo, so the hook decides per commit: `nf hooks check` resolves `git
rev-parse --show-toplevel` and exits 0 when it is no registered project root (a worker worktree, another
repo). In the coordinator's checkout every staged path is a product path unless the project config excludes
it (`hooks.product_exclude` globs, default none). Without `NF_ATTEMPT` in the environment the commit is
rejected, the message naming the bypasses; with `NF_ATTEMPT=<key>` the store must hold that attempt, live
(`dispatching|active|unknown`), writing kind. **Identification:** `projects.root_path` — nothing else
distinguishes the coordinator's checkout. **A person bypasses** with `--no-verify`, `NF_ATTEMPT=<live
attempt>`, or `nf hooks remove`. **Cost:** one node startup per commit (~0.3 s). **False positives:** the
user's own commits to main from that checkout need the bypass too — intended friction, the main cost.
**Test:** scratch repo, temporary `NF_HOME`: a product file without `NF_ATTEMPT` fails; a live attempt's key
succeeds; a finished attempt's key fails; `--no-verify` succeeds; a linked worktree succeeds. `nf hooks check`
is unit-tested in core.

### (c) rule card + runnable todos in command output

`nf status` and `nf task list` — human output only, `--json` byte-identical — end with a five-line card
(delegate, never edit product code; one writer per task; integration only via `delegate_task`; reconcile
before recovery; accept only through `nf task check` + `nf task accept`) and runnable commands: each live
attempt's `t3code://threads/...` link, `nf attempt reconcile` when unbound, per ready task the copyable `nf
attempt start <key> ...` line. nf cannot detect a meta-thread caller, so the card prints for every human
caller; per-project off switch (`card: false`). **Cost:** five lines of noise; the two golden outputs
re-recorded (the change is the point). **False positives:** workers see coordinator rules — harmless.
**Bypass:** `--json`, config. **Test:** a CLI test asserts card and commands, JSON unchanged.

### (d) context budget warning

`nf status` reads the coordinator threads' newest synced usage turn (`usage_events`, bucket `coordination`);
input + cache-read tokens approximate live context. Above a configurable threshold it prints one line —
context ~N tokens, hand off to a fresh meta-thread (`t3_thread_launch`), register it there, nf state is the
source of truth — and `--json` gains an additive field. **Cost:** one query. **False positives:** long but
healthy threads; a stale sync is silent, never blocks. **Bypass:** raise the threshold. **Test:** a ~400k
fixture turn shows the line, a small one does not, the JSON field matches.

### (e) optional harness hook templates

Not installed by default. A Claude Code `PreToolUse` (Edit/Write) template rejecting product-path edits when
the session cwd is the registered root — same identification as (b), before the edit — plus `UserPromptSubmit`
printing the card; other providers as they grow equivalent hooks. **Cost:** provider-specific maintenance.
**False positives:** a worker session in the primary checkout (rare; T3 gives writers worktrees).
**Bypass:** delete the template. **Test:** a shape check in CI; behavior verified by hand — CI cannot drive a
provider session.

### (f) advisory

The skill text stays the guarantee; the (c) card keeps it in recent context.

## Rule map

Every rule of `skills/nf-meta/SKILL.md` and its references a coordinator can break, at its strongest feasible
level:

| Rule (source) | Level |
| --- | --- |
| Register the coordinator thread; no invented ids (invocation) | (c) status warns on live work with no registered coordinator; the T3 id comes from the host |
| Read state only through `nf`; never edit the store or `.nf/tasks.json` (task-contract) | (f) store edits are undetectable; (c) warns when the project root tracks `.nf` |
| `attempt reconcile` before recovery (recovery) | (a) `live_writer` refusal names reconcile; (c) card lists unbound attempts |
| `policy status` exit 3 handled (invocation) | (c) card shows policy freshness |
| Question → answer, no delegation (choose) | (f) |
| Delegate analysis, design, implementation; never edit product code, tests or docs (choose) | (b) commits, (e) edits, (f) reads |
| Review mode: one `t3_thread_send` `NF-RESULT`, tasks stay `proposed` (choose) | (a) proposed-only add path, `approve` the gate; one-send and no-reading are (f) |
| Autonomous mode: record returned tasks as `todo` (choose) | (c) reminder; the discussion is invisible to nf |
| `policy resolve` first candidate; a non-zero exit is a report, never a substitute (delegate, routing) | (a) frontier gate; (c) status flags attempts on blocked or catalog-missing routes |
| `reuse` only to continue the same task and route (delegate) | (a) shipped, NF-077 |
| One writer per task; two workers only on independent scopes (delegate) | (a) shipped, `live_writer` |
| Integration and implementation via `delegate_task`, never a plain thread (delegate, integration-brief) | (a) new refusals; repairs may `thread_send_reuse` |
| Record the attempt before dispatch; bind returned ids (delegate) | (a) `client_request_id` + reconcile binding; (c) card |
| Self-contained briefs; never `bun run setup` or `bun link` in a brief (delegate) | (f) brief text is not stored |
| Do not poll; follow completions (delegate) | (f) |
| End turn after dispatch; route user messages to the worker (while work runs) | (f) |
| Success moves the task to `review`, not `done` (accept) | (a) shipped |
| Evidence checked; no accept with unchecked criteria (accept) | (a) shipped, `acceptance_incomplete` |
| Independent review for risky tasks; cap two rounds (accept) | (c) warn on `strategy: review` without a review attempt, and after two rounds |
| Corrections return delivered work to `working` (accept) | (a) shipped, NF-079 |
| Design/mockup: one verifiable criterion; approval is the board's (accept) | (a) NF-083 in flight |
| Integration in the target worktree via the brief; never cherry-pick, resolve or commit product paths (accept, integration-brief) | (a) mechanism refusal, (b) hook, (c) card |
| `done` only with verified acceptance and integration evidence (accept) | (a) acceptance shipped; integration evidence is a follow-up |
| UI evidence: screenshot per theme, `--approved-by-user` for large (accept) | (a) shipped |
| No push, PR, merge, deploy, tracker update without authorization (accept) | (f) now; (b) `pre-push` optional later |
| A user stop overrides everything (accept) | (f) |
| Cite thread links verbatim; count interventions (communicate) | (c) status prints links; card reminds `intervene` |
| Board via `nf serve`, never `html_render` (communicate) | (f); (e) template can block `html_render` |
| Store writes only through `nf`; `.nf` untracked (task-contract) | (c) + (f), as above |
| Schema discipline: real ids or null, ISO times, no tokens (task-contract) | (a) Schema at the boundaries, shipped |
| Result contract and `NF-RESULT`; a superseded result moves nothing (task-contract) | (a) state effects; (f) text shape |
| Classify before escalating; reconcile and `task_cancel` before replacing a worker (routing, recovery) | (a) one-writer; the T3-side cancel is (f) |
| Block routes on quota/auth; record fallbacks; no repeats (recovery) | (a) `route block`; (c) reminder and drift flag |
| Repair and escalation budgets (recovery) | (c) warning when a `repair_of` chain passes `max_repair_cycles` |
| Context exhaustion → fresh attempt with a compact brief (recovery) | (d) |
| Never replace a worker with coordinator execution, weaken acceptance or skip checks (recovery) | (b) execution, (a) skip-checks, (f) weakening |
| Stop at conflicts and shared-contract changes (integration-brief) | (f) worker-side rule |

## Follow-up tasks

Smallest valuable first; keys assigned when the coordinator files them.

1. **Rule card and runnable commands in `nf status` and `nf task list`** — the rules and exact next commands
   stay in recent context. Acceptance: human output ends with the card, links and per-ready-task `nf attempt
   start` lines; `--json` byte-identical; golden re-recorded; `card: false` removes it. Depends on: none.
   Profile: bounded. UI: no.
2. **Refuse non-delegated integration dispatches** — integration attempts are `delegate_task` only.
   Acceptance: `nf attempt start --kind integration` with another mechanism exits 1 (`invalid_mechanism`);
   implementation + `t3_thread_launch` requires `--reason`; help and `task-contract.md` updated; tests.
   Depends on: none. Profile: bounded. UI: no.
3. **Context budget warning in `nf status`** — level (d). Acceptance: warning line and additive JSON field
   above the threshold, absent below; threshold from the project config; fixture-store tests. Depends on: none
   (better with 1). Profile: bounded. UI: no.
4. **Coordinator guard git hook** — `nf hooks install|remove|check`, level (b). Acceptance: the scratch-repo
   matrix in (b) passes; the hook installs only into the registered root's hooks dir; `nf hooks check`
   unit-tested. Depends on: decisions 1–4. Profile: bounded. UI: no.
5. **Drift warnings in `nf status`** — active attempts on blocked or catalog-missing routes, live attempts
   with no thread past `stall-minutes`, each with its exact fix command. Acceptance: a fixture store shows
   each line and command; JSON additive. Depends on: none. Profile: bounded. UI: no.
6. **Annotate `nf-meta` with enforcement levels** — every rule in the skill and its references names its level
   or says advisory (issue acceptance, second bullet). Depends on: 1–4, so annotations match shipped behavior.
   Profile: bounded. UI: no.
7. **Harness hook templates** (optional) — Claude Code `PreToolUse`/`UserPromptSubmit` templates plus docs,
   level (e). Depends on: decision 8 and 6. Profile: bounded. UI: no.

Later candidates: an accept-time review gate (refuse `task accept` when `strategy: review` has no review
attempt), a `pre-push` guard, an integration-evidence requirement for `done`.

## Decisions for the user

1. **May nf install git hooks?** Proposed: yes, but only via an explicit `nf hooks install`, never automatic
   in `nf init` or `setup` (the issue suggests `nf init`; default off until you run it).
2. **Product paths.** Default every tracked path (docs and skills included — the skill forbids coordinator
   edits there too) with per-project `hooks.product_exclude` globs. Confirm.
3. **User friction.** Your own commits in the primary checkout will need `NF_ATTEMPT=<live attempt>` or
   `--no-verify`. Accept, or keep the hook advisory (print-only)?
4. **Env var name** `NF_ATTEMPT`, and whether a `pre-push` guard follows later.
5. **Context threshold.** Default and config key (proposed: warn at 250k tokens — drift near 400k was already
   late; `context.warn_tokens` in the project config). Warn-only.
6. **Card default.** On, with `card: false` per project; confirms re-recording the golden outputs of `nf
   status` and `nf task list`.
7. **Refusal strength** for implementation dispatches via `t3_thread_launch`: warn + required `--reason`
   (proposed) or hard refusal like integration.
8. **Harness templates.** Ship at all, and where (repo templates plus docs, nothing installed)?
