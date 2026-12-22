# Review gate

Before a change is integrated, `nf review decide` says whether it needs an independent review:

```sh
nf review decide OR-001
nf review decide OR-001 --base <sha> --head <sha>
```

[`nf task deliver`](tasks.md#deliver) runs the same decision after it hands the task over.

It applies the `review_gate` block of [`policy.yaml`](policy.md) to the task, its acceptance evidence
and its diff, prints the decision with its rule and reason, and records it as a `review_decision`
event. `nf attempt start --kind integration` then needs either
[an accepted review](#the-review-an-integration-needs) or a decision that skips the review. `nf stats --by review` groups the recorded decisions by the rule
that made them.

A decision that skips the review covers the work as it was. It stops counting when the task starts
another implementation or repair attempt, or when one of them records any commit other than the one
the decision compared, also together with it. `nf attempt start --kind integration` then refuses,
names that attempt and asks for `nf review decide` again. Recording the same commit, a thread, a
branch or a worktree keeps the decision, and so does a research, review or integration attempt. NF
sees what the attempts record: a commit nobody recorded does not change a decision.

Without a `review_gate`, every task is reviewed.

## The review an integration needs

A review attempt ends with its verdict and the commit it read:

```sh
nf attempt finish OR-001-A2 --status succeeded --verdict accept --reviewed-head <sha>
nf attempt finish OR-001-A2 --status succeeded --verdict changes --reviewed-head <sha>
```

`--verdict` is required when a review ends as `succeeded`; a review that reached no conclusion ends as
`failed` or `cancelled`. Without `--reviewed-head`, the last commit recorded on the review attempt
answers (`nf attempt update OR-001-A2 --add-commit <sha>`, also after the finish).

`nf attempt start --kind integration` opens only when the newest verdict on the current head is
`accept`. The current head is the last commit recorded by the latest succeeded implementation or
repair, else by the latest one. A SHA may be abbreviated. Otherwise it refuses and names the next
command:

| Refused because | Next |
| --- | --- |
| The review asked for changes on the current head | Repair it: `nf attempt start OR-001 --repair-of OR-001-A1` |
| The review read another commit than the current head | Review it again: `nf attempt start OR-001 --kind review ...` |
| The review names no commit, or the implementation recorded none | Record it: `nf attempt update <attempt> --add-commit <sha>` |

A decision that skips the review also covers a head no review has read. It does not lift a request for
changes on the current head, or one NF cannot compare because a commit is missing.
`--override --reason "..."` starts the integration anyway and records it.

A task merged through a pull request has no integration attempt, so `nf task accept` checks too: it
refuses while a review that asked for changes [still stands](tasks.md#closing-a-task).

Reviews that ended before 0.7.1 have no verdict. They keep opening the gate as before, whatever they
said and also after a repair, until a review with a verdict ends on the task.

## Which commits it compares

The base starts at the base commit of the latest succeeded implementation or repair attempt. Without
one, it is inherited from the attempt it continues, never from before a succeeded integration: a
repair of that integration starts at the integration's last commit, and any other repair fails asking
for `--base`. From there the base walks back over the task's earlier implementation and
repair attempts, with or without `--repair-of` and whatever their status. An earlier attempt's head
is its last recorded commit, else its branch tip. When the current base contains that head — or, when
the attempt recorded no commit, its branch tip contains the current base — and that attempt's own base
is a strict ancestor of the current base, the walk continues from that own base, so a repair started
at the previous attempt's head still reviews everything the task delivered. An attempt whose head is
its own base wrote nothing, so it never widens the range. One that recorded a commit but no base, and
whose work the current base contains, leaves the range unmeasurable unless it continues an attempt
whose base answers for it: the command then fails asking for `--base`. A branch tip says where the
branch is now, not where the attempt ended, so a shared branch that was rebased onto a newer main can
put commits main gained inside the range: the safe side. A takeover whose work the current base does
not contain — one that cherry-picks, or starts from a newer main the old branch's tip does not
contain — leaves the base alone, so the commits main gained in between stay out of the range. A
succeeded integration stops the walk: the work before it is already integrated. An attempt in the
continuation chain that recorded neither a commit nor a branch hands back its base when that base is
an ancestor of the current one: seeing too much is safer than too little. An explicit `--base` wins.

A branch that merged main after its base is also charged with what main gained in between. `nf review
decide` and `nf task deliver` then say so on stderr, with the `--base` that measures only the branch's
own change; the decision stays as it is. There is no note when main already holds a commit the task
recorded, but NF cannot see a squash nobody recorded: don't use that base if part of the task already
landed that way.

The head is, in order:

1. that attempt's last recorded commit;
2. its own branch tip or its worktree's `HEAD`;
3. the branch or worktree of the attempt it continues, when the base does not contain it yet. One the
   base contains is work from before this attempt, and an integration's target branch grows with every
   other task, so a repair of an integration has to record its own commit, branch or worktree.

A recorded commit that is strictly behind the branch tip the attempt recorded, or behind another
commit it recorded, fails asking for `--head` and names both commits: the branch may carry someone
else's work. A branch that no longer exists, or one that does not contain the commit (rebased, or
deleted after a squash merge), is no refusal. An explicit `--head` wins.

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
  starts with `cmd:`). A [stale](tasks.md#stale-results) check counts as not verified in both rules.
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
