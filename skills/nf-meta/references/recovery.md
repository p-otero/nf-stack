# Recovery

T3 owns restarts, session resume, queued messages and retries; build no competing retries or polling. On a failed, blocked or dead attempt:

1. **Reconcile** before acting: `nf attempt reconcile` (read-only) says `running`, `stalled`, `waiting_input`, `finished_ok`, `finished_failed`, `missing` or `stale_dispatch`; if T3's state is unreadable, use `t3_thread_read` or `task_status`. `finished_ok`: read its result and deliver. `waiting_input`: answer in its thread. `--apply` records failures and lost threads, never the task. Never start a second writer for the same task; `task_cancel` the old delegate before replacing it.
2. **Classify** from the host error: `quota`, `throttled` (429), `auth`, `availability`, `context_exhausted`, `cancelled`, `interrupted`, or `failed` for code, verification or environment. End the attempt with `nf attempt finish <ATTEMPT> --status failed --failure-class <class> --failure-detail "<error>" --remaining "<work left>"`.
3. **Act by class:**
   - **Quota:** finishing with `--failure-class quota` and the provider's error blocks the route until the provider's reset, read in its own timezone (zai: UTC+8), or `recovery.quota_block_minutes`. Never block it by hand. Dispatch the next candidate from `nf policy resolve <profile>` and record it with `nf attempt update <ATTEMPT> --add-fallback '{"route":"provider:model","failure":"quota"}'`; never wait on a blocked route while another is eligible. If none is left, `schedule_task` the resume at the reset (standing authorization in `policy.yaml`) or ask for a named alternative.
   - **Probe due:** when `nf policy resolve` or `nf route list` shows `probe due`, send one cheap request on that route (a one-line `delegate_task`, no attempt) and record `nf route probe-result --provider <p> --model <m> ok|fail --note "<evidence>"`: `ok` unblocks, `fail` waits another `recovery.quota_probe_minutes`.
   - **Auth/permission:** `nf route block --provider <p> --model <m> --reason auth` and ask the user. Never widen permissions.
   - **Code or verification failure:** delegate one focused repair (`--repair-of` the failed attempt). After `max_repair_cycles` consecutive cycles without verified progress, the worker returns `BLOCKED`. A `reasoning_stalled` blocker allows `reasoning_escalations` diagnostic escalation to the reasoning profile, then one implementation of its solution. If the same acceptance still fails, stop and ask the user.
   - **Environment/dependency:** delegate an authorized prerequisite fix or report the blocker; do not switch models.
   - **Context exhaustion:** continue with a fresh attempt carrying a compact brief of decisions, evidence and remaining work.
   - **Lost dispatch:** `stale_dispatch` means no thread after `recovery.dispatch_timeout_minutes` (default 15). If T3 has no delegate for it, `--apply` fails it (`dispatch_lost`), releasing locks and slots; dispatch again.
4. **Continue only the remainder** in a new attempt, carrying commits/diff location, last verified result and blocker history. Quota-only interruptions do not consume repair or escalation budgets; renaming a blocker does not reset them.

If the task cannot continue: `nf task set <KEY> --status blocked --blocker '<json>'` with the failing acceptance, tried hypotheses, last verified state and checkpoint; back to `todo` once resolved.

Never replace a worker with coordinator execution, weaken acceptance or skip required checks to pass a blocker.
