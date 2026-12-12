---
name: nf-direct
description: Implement the current task in this T3 thread while NF records the task and attempt. Use when the user wants the thread itself to do the work, with no nf-meta coordinator.
---

# NF Direct

## Start

1. Reuse the task the user names, or create one:
   `nf task add --title "..." --goal "..." --acceptance "..."` (repeat `--acceptance`).
2. Read this thread's T3 id from `orchestrator_capabilities` (`parentThreadId`).
3. Record the attempt, naming this thread's provider and model (else NF records the policy's route):
   `nf attempt start <task> --kind implementation --mechanism direct --strategy direct --provider <provider> --model <model> --base-commit <HEAD>`
4. Attach the thread: `nf attempt update <attempt> --thread-id <parentThreadId>`, adding
   `--status active` only while the attempt is live (a finished one refuses `--status`).

## While working

Implement directly in this thread. For complex work, run nf-direct on a frontier model in T3.
Subagents are allowed; do not register them by hand: `nf sync` reads every spawn from T3 and
attributes it to this attempt. Record each commit, newest last, with
`nf attempt update <attempt> --add-commit <sha>`; `nf review decide` reads it.

## Finish

1. Verify every acceptance item against observable evidence.
2. `nf task check <task> --item N --result pass|fail --evidence "..."` (`cmd: <command>` first when a command verifies it)
3. `nf attempt finish <attempt> --status succeeded|failed --outcome "..."`
4. `nf task accept <task>` only when every item passes. A `ui` task needs one screenshot per
   project theme of every changed screen and state (`nf attempt attach`); `large` also needs
   `--approved-by-user`. Otherwise leave it in review, with the failures in
   `nf task check` and the attempt outcome.
