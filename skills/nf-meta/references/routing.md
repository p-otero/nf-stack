# Routing and recovery

## Classify the dispatch unit

Classify the question, not the feature, by uncertainty, coupling, impact and verification:

- **bounded:** acceptance is clear, the pattern is known, impact is limited, checks are concrete. Settled security or data work is bounded.
- **reasoning:** a decision or diagnosis is open, or a contract is still being defined. It returns decisions plus implementable tasks and stops; re-classify each returned task from scratch (normally bounded). It implements only when splitting costs more than it saves; record why.
- **lookup:** locate code, extract facts or summarize sources without a hard decision.
- **review:** independent verification justified by risk or an evidence gap; prefer a model different from the implementer's.

Escalate bounded or lookup work to reasoning only after concrete uncertainty or reasoning failure; missing tools, broken services, quota and failing tests prove nothing about the model.

## Pick a destination

Run `nf policy resolve <profile>` (`--env` for a linked environment, `--exclude provider:model`). It returns the first eligible candidate (cached catalog, not `disabled` or blocked, within price caps, options valid) and its `delegate_task` target. Use only catalog options; raise effort only for concrete reasoning difficulty, within `max_options`. Report an unavailable requested target; never substitute. Record `profile`, the candidate and a one-line `reason`; on a non-zero exit, report its per-candidate reasons.

`nf attempt start` records that same route unless given `--provider` and `--model`, as an `--exclude` pick needs. On its `per_route` refusal, resolve again with `--exclude`, not `--override`.

`frontier` needs the user's explicit request; `nf policy resolve frontier` refuses until the user approves (`--approved`), and `nf attempt start` needs its route named.

A route is the exact provider instance + model ID; different prefixes are different routes. Never assume two routes share a quota without evidence.

## Recovery

T3 owns restarts, session resume, queued messages and retries; build no competing retries or polling. On a failed or dead attempt:

1. **Classify** from the host error: quota/usage limit, throttling (429), auth/permission, environment, code/verification failure, context exhaustion, crash, cancellation.
2. **Reconcile** before acting: is the run active, waiting on a question or recoverable natively? Never start a second writer for the same task; `task_cancel` the old delegate before replacing it.
3. **Act by class:**
   - **Quota:** `nf attempt finish <ATTEMPT> --status failed --failure-class quota --failure-detail "<provider error>"` blocks the route until the provider's reset, read in its own timezone (zai: UTC+8), or `recovery.quota_block_minutes`. Never block it by hand. Dispatch the next candidate from `nf policy resolve <profile>` and record it with `nf attempt update <ATTEMPT> --add-fallback '{"route":"provider:model","failure":"quota"}'`; never wait on a blocked route while another is eligible. If none is left, `schedule_task` the resume at the reset (standing authorization in `policy.yaml`) or ask for a named alternative.
   - **Probe due:** when `nf policy resolve` or `nf route list` shows `probe due`, send one cheap request on that route (a one-line `delegate_task`, no attempt) and record `nf route probe-result --provider <p> --model <m> ok|fail --note "<evidence>"`: `ok` unblocks, `fail` waits another `recovery.quota_probe_minutes`.
   - **Auth/permission:** `nf route block --provider <p> --model <m> --reason auth` and ask the user. Never widen permissions.
   - **Code or verification failure:** delegate one focused repair (`repair_of` = failed attempt). After `max_repair_cycles` consecutive cycles without verified progress, the worker returns `BLOCKED`. A `reasoning_stalled` blocker allows `reasoning_escalations` diagnostic escalation to the reasoning profile, then one implementation of its solution. If the same acceptance still fails, stop and ask the user.
   - **Environment/dependency:** delegate an authorized prerequisite fix or report the blocker; do not switch models.
   - **Context exhaustion:** continue with a fresh attempt carrying a compact brief of decisions, evidence and remaining work.
   - **Lost dispatch:** a live attempt with no thread after `recovery.dispatch_timeout_minutes` (default 15) shows `stale_dispatch` in `nf status` and `reconcile`. If T3 has no delegate for it, `--apply` fails it (`dispatch_lost`), releasing locks and slots; dispatch again.
4. **Continue only the remainder** in a new attempt with a new ID, carrying commits/diff location, last verified result and blocker history. Quota-only interruptions do not consume repair or escalation budgets; renaming a blocker does not reset them.

Never replace a worker with coordinator execution, weaken acceptance or skip required checks to pass a blocker.
