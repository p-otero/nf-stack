---
name: nf-direct
description: Implement the current task in this T3 thread while NF records the task and attempt. Use when the user wants the thread itself to do the work, with no nf-meta coordinator.
---

# NF Direct

## Start

1. Reuse the task the user names, or create one (repeat `--acceptance`):
   `nf task add --title "..." --goal "..." --acceptance "..."`
2. Record the attempt with this thread's provider and model (else NF records the policy's route):
   `nf attempt start <task> --kind implementation --mechanism direct --strategy direct --provider <provider> --model <model> --base-commit <HEAD>`
3. Attach this thread, the `parentThreadId` of `orchestrator_capabilities`:
   `nf attempt update <attempt> --status active --thread-id <parentThreadId>`

Implement here. Never register subagents; `nf sync` finds them.

## Finish

1. Verify every acceptance item and commit. A `ui` task needs one screenshot per project theme of
   every changed screen and state (`nf attempt attach`).
2. Report from the checkout that holds the work, a summary on stdin and one `--check` per passing
   item. It records the commits; act on any `note:`.
   `nf attempt report <attempt> --kind result --check "1=cmd: <command>" --check "2=<evidence>"`
3. `nf task deliver <task> --pass all` finishes the attempt. Follow its `next:` lines: failed or
   missing checks, a review, a repair (then `--pass 1,2`, since `all` keeps earlier results).
4. `nf task accept <task>` once every item passes and the change is merged. A `large` UI change or a
   design task needs the user's approval, then `--approved-by-user`.
