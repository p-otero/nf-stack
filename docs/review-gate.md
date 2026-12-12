# Review gate

Before a change is integrated, `nf review decide` says whether it needs an independent review:

```sh
nf review decide OR-001
nf review decide OR-001 --base <sha> --head <sha>
```

It applies the `review_gate` block of [`policy.yaml`](policy.md) to the task, its acceptance evidence
and its diff, prints the decision with its rule and reason, and records it as a `review_decision`
event. `nf attempt start --kind integration` then needs either a succeeded review attempt or a
decision that skips the review. `nf stats --by review` groups the recorded decisions by the rule
that made them.

Without a `review_gate`, every task is reviewed.

## Which commits it compares

The base is the base commit of the latest succeeded implementation or repair attempt, inherited from
the attempt it continues. The head is, in order:

1. that attempt's last recorded commit;
2. its own branch tip or its worktree's `HEAD`;
3. the branch or worktree of the attempt it continues.

When none of them answers, or a recorded one cannot be found, the command fails and asks for `--head`
(or `--base` when the attempt recorded no base). It never guesses from the checkout's current commit.

## Rules

Rules apply in order: `always_when` first, then `never_when`, then `default`.

```yaml
review_gate:
  default: sample
  sample_rate: 0.25
  ignore_paths: []
  always_when:
    kinds: [design]
    strategy: [review]
    paths: ["**/migrations/**", "**/auth/**"]
    manifest_changed: non_registry
    lockfile_changed: true
    module_collision: true
    diff_lines_over: 400
    unverified_acceptance: true
  never_when:
    diff_lines_under: 40
    all_acceptance_by_command: true
  note_paths: ["components/ui/**"]
```

- `default` is `always`, `never` or `sample`. `sample` compares `sample_rate` with a stable hash of
  the task key, so the same task always gets the same answer.
- `always_when` takes `kinds`, `strategy`, `paths` (globs over the changed paths),
  `manifest_changed`, `lockfile_changed`, `module_collision`, `diff_lines_over` and
  `unverified_acceptance`.
- `never_when` takes `diff_lines_under` and `all_acceptance_by_command` (the evidence of every check
  starts with `cmd:`).
- `lockfile_changed: true` fires for a lockfile that existed at the base. `created_too` also fires for
  one the change creates.
- `module_collision` fires when one import specifier matches two files.
- Lockfiles, build output, `.gitattributes` `linguist-generated` files and `ignore_paths` stay out of
  the diff count.
- `note_paths` is reported on the decision but never forces a review.

### `manifest_changed`

This rule reads every changed `package.json` at both ends of the diff:

- `any` reviews whenever a `package.json` changed, like listing `**/package.json` in `paths` but with
  its own rule and reason.
- `non_registry` reviews only a hand-made manifest change. That is either any field outside
  `dependencies`, `devDependencies`, `peerDependencies` and `optionalDependencies` (a new `scripts`
  entry, an `overrides` or `workspaces` change, a version bump, ...), or a dependency specifier that
  is not a plain registry version, range or tag: `git:`/`github:`, `file:`, `link:`, `http(s)` and
  tarball URLs, `workspace:` and `npm:` aliases.

With `non_registry`, adding, bumping or removing a dependency with a registry specifier never
triggers the rule, so a registry install that also updates the lockfile stays out of review.

A manifest the change creates or deletes reads as empty on the missing side: it triggers only when it
carries such content. One git cannot read at a side it exists at (a submodule gitlink, a missing
object) counts as changed.

The rule reads `package.json` files alone, so `pnpm-workspace.yaml` overrides and `.npmrc` registries
stay invisible to it. The reason names the manifest and the fields.
