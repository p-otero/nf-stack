# Attempts and liveness

An attempt is one try at a task by one model in one thread. It records the model, the thread, the
branch, the commits and how it ended. At most one writing attempt per task is live at a time.

```sh
nf attempt start OR-001 --kind implementation --mechanism direct --provider claudeAgent --model claude-sonnet-5-5
nf attempt update OR-001-A1 --status active --thread-id <T3 thread id>
nf attempt report OR-001-A1 --kind checkpoint --file notes.md
nf attempt finish OR-001-A1 --status succeeded --outcome "Endpoint and test added"
nf attempt show OR-001-A1 --reports
```

- `--kind` is `implementation`, `integration`, `research`, `design` or `review`. The first two are
  the writing kinds.
- `--mechanism` says how the work was started: `delegate_task`, `t3_thread_launch`,
  `thread_send_reuse` or `fork` for T3 Code threads, `direct` for work a thread does itself.
- `nf attempt start` prints `<attempt key>  <client request id>`.
- [`nf task deliver`](tasks.md#deliver) finishes the attempt and hands the task over to review in one
  call; `nf attempt finish` is for any other ending.
- A review that succeeded ends with its verdict: `nf attempt finish OR-001-A2 --status succeeded
  --verdict accept|changes --reviewed-head <sha>`
  ([Review gate](review-gate.md#the-review-an-integration-needs)).

## Reporting

A worker runs `nf attempt report` in the checkout where it works, with the body on stdin or in
`--file`:

```sh
nf attempt report OR-001-A1 --kind result --file result.md --check "1=cmd: npm test" --check "2=opened /health by hand"
```

### Where the work is

For an implementation or integration attempt, the report also records the worktree, the branch and the
commits from the attempt's base to `HEAD`, newest last. Commits a merge brought in are left out; the merge
itself is recorded.

- What you recorded explicitly wins: the report fills in what is missing. A commit older than one already
  recorded is not added, because the last commit counts as the attempt's head.
- While the attempt is live, a later report replaces a worktree or branch that a report recorded, if its
  `HEAD` contains the work already recorded. Amending, rebasing or renaming the recorded branch is fine.
- An integration's branch is never recorded, since there it names the target branch and holds its lock.
- Review, research and design attempts record none of this.

The [review decision](review-gate.md) and the [UI review](ui-review.md) measure what is recorded here, so
a report records nothing when the checkout may not hold the attempt's whole work:

- it is the project's registered checkout, on the default branch, and the attempt is not `direct`;
- no commit is recorded yet and `HEAD` is the attempt's base, or the attempt has no usable base and the
  checkout has uncommitted changes or no branch;
- `HEAD` is already on the default branch (a `direct` attempt and an integration may record it);
- it is on another worktree, branch or line of commits than the recorded one;
- the attempt has finished and a later implementation or integration of the task has started.

The default branch is the one the [project configuration](configuration.md#defaultbranch) names, else
`origin/HEAD`, else `main` or `master`.

The report is always stored. What could not be recorded goes to stderr as a `note:`, such as one of the
cases above, a missing base, a base that is not an ancestor of `HEAD`, or uncommitted changes.
`nf task deliver` and `nf review decide` also note the uncommitted changes of the recorded worktree.

### Proposed evidence

`--check "<item>=<evidence>"` proposes evidence for one acceptance item; repeat it for more. It never
changes the item's result: the coordinator confirms it with `nf task deliver --pass`, or records its own
with `nf task check`. `nf attempt show` and the board list the proposals among the attempt's checks as
not run. The newest proposal for an item counts, and none counts after the item is rewritten or moves to
another number.

## What can refuse a start

- A `needs` [dependency](tasks.md#dependencies) that is neither done nor integrated on the target
  branch.
- The policy's `limits`: live writers, live reviews or live attempts per route
  ([Policy](policy.md#limits)).
- An integration without `--branch`, or while another integration holds that branch.
- An integration without a review that [accepted its current head](review-gate.md#the-review-an-integration-needs)
  or a [review decision](review-gate.md) that skips it. A skip stops counting once a later attempt or commit changes the work it covered.
- No route (next section).

`--override --reason "..."` starts anyway and records an override event.

## The route an attempt records

A route is a provider and a model. Without `--provider` and `--model`, `nf attempt start` records
the route the machine policy resolves for the attempt's profile. The profile is, in order:

1. `--profile`;
2. the task's profile;
3. the policy profile named after the attempt kind.

A review attempt asks for the policy's `review` profile before the task's, because a review verifies
work that is not its own.

That route is the one `nf policy resolve <profile>` gives for the same environment: the cached
catalog of `--environment-id` (default `local`), the route blocks, `disabled` entries and the
profile's price caps, all priced from the cached [price chain](usage.md#prices), with no network. A
model without a cached price stays unpriced, exactly as in `nf policy resolve`: a price cap never
refuses it, so the start may record a route the cap would refuse once its price is cached.

The start fails as a usage error naming `--provider`, `--model` and `--profile` when there is no
policy, no such profile or no free route. A profile that needs the user's approval never resolves
this way. `--override --reason` starts the attempt without a route and records the override.

A start never records half a route: `--provider` without `--model`, or the reverse, fails naming the
missing flag, again unless `--override --reason` records the decision.

## Continuing in the same thread

A follow-up attempt on the same task can continue its previous worker's thread:

```sh
nf attempt start OR-001 --kind implementation --mechanism thread_send_reuse --context-mode reuse --source-thread <thread>
```

The new attempt records that thread as its own, its source thread and the attempt it continues. It
inherits the finished attempt's `--provider`, `--model` and `--options` unless the start names them.
If that attempt recorded an incomplete route, the half-route refusal above applies.

To repair an attempt in its own thread, name only the attempt:

```sh
nf attempt start OR-001 --repair-of OR-001-A1
```

The repair takes the attempt's kind, profile, environment and thread, and starts with
`--mechanism thread_send_reuse --context-mode reuse`. Its base is where the repaired attempt ended: its
last recorded commit, else its branch tip, else its worktree's `HEAD`, else that attempt's own base. stderr
names the thread and the base. `--base-commit`, `--reason` and the other flags still count, but any of
`--kind`, `--mechanism`, `--context-mode` or `--source-thread` turns the inheritance off.

It fails and says what to pass when the attempt is live, records no thread or is an integration that
succeeded, when the reuse is refused, when the attempt has no base commit (the review could not reach its
work; pass the commit that work started from), or when git cannot tell the base (for example, the branch
no longer contains the recorded commit).

nf refuses the reuse, and records the reason as a `reuse_refused` event so the coordinator opens a
new thread, when:

- the thread belongs to another task;
- its attempt is still live;
- the provider or model changed, including one named explicitly that differs;
- the kind is never reused: `context_transfer.never_reuse_for` in the policy, and independent
  reviews always.

## Updating a finished attempt

A finished attempt (`succeeded`, `failed`, `cancelled` or `superseded`) keeps its bookkeeping
editable: `--thread-id`, `--thread-link`, `--t3-task-id`, `--executed-model`, `--worktree`,
`--branch`, `--pr`, `--diff-location` and the `--add-*` options are accepted. `--status` is refused
with `illegal_transition`, so record a thread learned after the finish with the bookkeeping options
alone.

Such an update never moves the task nor blocks a route. The next `nf sync` attributes that thread's
usage to the attempt.

## Liveness

`nf attempt reconcile` says how every live attempt of the project is doing, without reading threads:

```sh
nf attempt reconcile
nf attempt reconcile --stall-minutes 45
nf attempt reconcile --apply
```

The first two only report, and list the changes `--apply` would make. A higher `--stall-minutes`
suits long tool runs. Human output prints the last activity time and the evidence per attempt;
`--json` returns the same as data.

It reads T3's own `statev2.sqlite` projections read-only (`NF_T3_STATE`, default
`~/.t3/userdata/statev2.sqlite`) and classifies each `dispatching`, `active` or `unknown` attempt:

| State | Meaning |
| --- | --- |
| `running` | The attempt's run is running, and its turn items, provider turns or messages moved within `--stall-minutes` (default 20) |
| `stalled` | The run is still running but nothing moved for that long |
| `waiting_input` | The run has an unresolved runtime request (a question or secret) on the thread |
| `finished_ok` | T3 ended the run without a failure |
| `finished_failed` | T3 ended the run with a failure. It carries its class (`quota`, `throttled`, `auth`, `availability`, `context_exhausted`, `cancelled`, `interrupted`, `rolled_back`, `failed`) and the host's error message |
| `missing` | T3 has no thread for the attempt, or deleted it |
| `stale_dispatch` | The attempt is live and still has no thread `recovery.dispatch_timeout_minutes` after it started (default 15), whether it is `dispatching`, `active` or `unknown`. The command that should have created its conversation never did, so nothing will ever move it |

An attempt with a thread, or younger than the dispatch timeout, is never `stale_dispatch`.

### What `--apply` records

- `missing` → the attempt becomes `unknown`.
- `finished_failed` → `failed`, with the class and detail from T3.
- `stale_dispatch` → `failed` with `failure_class: dispatch_lost` and the evidence as its detail. The
  attempt stops holding its branch's integration lock and its limit slots, so the next integration
  on that branch and new attempts under the caps can start.
- A delegated attempt's binding → its `thread_id`. A `dispatching` attempt whose thread is still
  running moves to `active`.

It never marks a success and never changes a task's status. Each change is an event on the task.

`nf attempt report` and `nf task deliver` record the binding of their own attempt the same way, so a
delegated attempt rarely needs `--thread-id`. They never take a thread another attempt records. When T3's
state cannot be read, they go on without it.

### How an attempt finds its run

- A `thread_send_reuse` attempt is judged by the run T3 created for its own `t3_thread_send`. T3
  keeps that command's client request id in the user message id it projects
  (`message:mcp:<command>:thread-send:<client request id>`), and the message names the run. Without
  such a message, only runs requested after the attempt started count.
- An attempt with no recorded `thread_id` binds to the thread behind it: the conversation its send
  landed in, else the delegated thread T3 created for it. That is the thread whose client request id
  is the attempt's, else the one whose recorded brief names the attempt key under its own coordinator
  thread. So the coordinator need not hand the thread back.
- Several sends into one conversation count once. A key named in two conversations binds neither.
- Until T3 creates the thread the attempt reads `running`; past the dispatch timeout it is
  `stale_dispatch`.

### Where liveness shows

`nf status` shows each live attempt's liveness, and the resolved `NF_HOME` and policy file. The
board puts it on the task cards: a stalled, missing or stale dispatch reads `Possibly stuck`, a
question reads `Waiting for input`, and the reason behind either sits in a tooltip. Every other
state is only a dot.

## Branch, commits and pull request

An attempt records the branch, commits and pull request it produced. `nf attempt report` fills in the
first two and `nf task deliver --pr` the last; record or correct them by hand with:

```sh
nf attempt update OR-001-A1 --branch feat/x --add-commit <sha>
nf attempt update OR-001-A1 --pr 12
nf attempt update OR-001-A1 --pr ''
```

`--pr` takes a full pull request URL, or a number together with a GitHub origin remote. An empty
value clears it. `nf attempt show` prints it as `pr:`.

From that, the board derives where the task's code is, read-only, every time it renders:

- `branch`: a branch or commits were recorded, and there is no pull request.
- `pr`: a pull request is recorded or found and not merged. Its state shows `draft`, `open` or
  `closed`.
- `merged`: the commits are contained in the default branch, or `gh` reports the pull request merged.
- With [environments configured](configuration.md#stages): the furthest environment whose branch or
  tag contains the commits, or whose branch is the merged pull request's base. The second case
  catches a squash merge that git cannot see.

The derivation reads the project's checkout with `git` (does the branch or tag that defines a stage
contain the attempt's commits?) and, when `gh` is installed, the pull request state: the one recorded
on the attempt, else the most recent one whose head is the branch.

`gh` runs as the origin's owner account when that account is signed in (`gh auth token --user
<owner>`, passed as `GH_TOKEN` for that call only), otherwise as the active one, so an unrelated
active account cannot hide the project. `nf` never switches accounts or changes gh's config.

Missing `gh`, a failed request, a missing checkout or an offline machine degrade to git only and
never fail the board. The store keeps only the branch, commits and pull request you recorded.
