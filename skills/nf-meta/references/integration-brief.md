# Integration brief

Copy this template into the integrator's brief. The integrator merges the sources in the target branch's worktree with `delegate_task`; the coordinator does not cherry-pick, resolve conflicts or commit in product paths.

## Goal

<The outcome the merged result delivers and the tasks it completes.>

## Inputs

- Source attempts: <attempt ID -> branch, head SHA, review verdict or the `nf review decide` skip>
- Source branches: <branch -> what it carries, and its dependencies>
- Target branch: <branch, base SHA, worktree path>

## Steps

1. <Ordered merges, with the exact commits and the order they must land in.>
2. <Where each source lands when the order matters.>
3. <Stop at the first conflict outside the surfaces named below.>

## Conflicts

Usual conflicts: <files that always conflict, and which source owns each>.

Keep both behaviors when they compose. When they do not, stop and report the incompatible pair with both sides and the affected acceptance item; never pick a side silently.

## Shared contracts

A shared contract changes (schema, status or kind enum, public type, CLI output): stop and report. The coordinator decides whether the source changes or the merge waits. Never redesign the contract, rewrite acceptance or widen the merge scope to make it fit.

## Verification

- Full project check: `<the repository's full check command>` -> PASS.
- Task acceptance: <each acceptance item, the command or artifact that shows it, and its result>.
- Merged surfaces: <targeted commands for the code both sources touch>.

Run every check on the merged tree, not on a source. Name the run that produced each result (your attempt key, exact command, ports), never the implementer's; an unrun check is reported as unrun.

## Commit identity and window

- Author: <name and email from the repository configuration>; never change it.
- Window: <the commit window the coordinator authorized; stop and report outside it>.
- One commit per logical change; no unrelated cleanup.

## Report

```text
MERGED SHAS: <one per source, plus the merge commit if there is one>
CONFLICTS: <file -> both sides -> how they compose; or none>
CHECKS: <attempt key, command, ports -> PASS | FAIL -> acceptance items covered>
REMAINING RISKS: <untested surfaces, follow-ups, or none>
```
