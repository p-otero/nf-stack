---
name: nf-review
description: Independently review a task result or integrated change against its brief, observable acceptance and high-impact risks. Use when nf-meta or the user requests an independent review.
---

# NF Review

Review behavior and risk, not style. Host and project instructions take precedence. Inspect code and evidence independently of the author's summary, read-only.

1. Read the task/attempt identity, acceptance (feature-wide when relevant), constraints, diff or commit range and integration base. Missing acceptance or access is an evidence gap, not permission to invent requirements.
2. Inspect trust boundaries, data integrity, concurrency, regressions and compatibility. Run the brief's checks plus the narrowest covering the change (its tests, touched packages' typecheck), never the full suite unless the brief asks; obey host browser/tool rules. Distinguish worker-only evidence from behavior verified after integration. Never claim unrun tests.
3. `BLOCKER` only for unmet acceptance or high-impact risk: wrong results, data loss, security, crashes on plausible input. Everything else is a non-blocking `MINOR`; add no requirement beyond the brief. Judge the result against the brief, never the choice of UI kit or library. Give file/line or reproduction.
4. Classify each acceptance item `PASS`, `FAIL` or `UNVERIFIED` with evidence or the missing check. Unit tests never replace required end-to-end verification. Report pre-existing or environment failures separately.
5. Return actual IDs, `VERDICT: ACCEPT | REQUEST_CHANGES | NEEDS_EVIDENCE`, findings, acceptance results, checks and next actions. Verification cites your own run (attempt key, command, ports), never the implementer's. ACCEPT grants no deployment or integration authority.
6. Never edit code, task state or decisions, commit, push, change trackers or delegate. The coordinator owns repairs, integration and completion.

The coordinator may verify a low-risk deterministic change directly. Each delegated review round gets a fresh identity, brief, prior findings and open objections; never reuse an earlier review conversation as independent evidence.
