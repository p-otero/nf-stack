export const HELP = `nf - task and attempt state for NF-Stack (SQLite store in $NF_HOME, default ~/.nf)

usage: nf <command> [options]      add --json for machine output

  init                         register the current Git repo as a project
           [--name] [--prefix e.g. NF]  the prefix of its task keys (derived from the name,
                                        unique per store; must be unique)
  project set [--prefix XYZ]   change the project's key prefix (re-keys its tasks/attempts)
  coordinator register [--thread <id>] [--project]
                               record one more coordinator thread of this project (idempotent);
                               its own turns count as coordination in stats; task and attempt
                               changes never need a registered coordinator
  status                       counts, live attempts with their liveness (stale_dispatch:
                               no thread after recovery.dispatch_timeout_minutes), ready
                               tasks, proposals, and the NF_HOME and policy file this nf reads
  task add --title --goal --acceptance (repeatable) [--depends-on NF-001] [--parent NF-001] [--profile]
           [--analysis-mode review|autonomous] [--strategy direct|plan|cheap|review|auto]
           [--status proposed|todo] [--ui|--no-ui] [--kind implementation|design]
  task list [--status s] [--all-projects]      task show NF-001 [--events]      task next
  task set NF-001 [--status s] [--reason] [--override] [--reopen] [--blocker JSON] [--evidence]
                [--strategy direct|plan|cheap|review|auto] [--ui|--no-ui]
                [--kind implementation|design] ...
                [--title] [--goal] [--acceptance (repeatable, replaces)]
                [--add-acceptance (repeatable)] [--remove-acceptance N]
                                a new or rewritten acceptance item returns to unverified;
                                an unchanged one keeps its result; a done or cancelled task
                                needs --reopen in the same call; review needs every acceptance
                                item checked (pass or fail), else it names the unverified ones
                                and --override --reason records the bypass; --status done runs
                                the accept checks (children, design, UI evidence): a design
                                task, and a ui change the user must approve, close with
                                'nf task accept --approved-by-user'; --override --reason
                                bypasses open children and records it; --kind or --ui/--no-ui in
                                the same call does not skip those checks, and neither does
                                dropping an acceptance item that does not pass, so change it
                                in a separate call
  task approve NF-001           task accept NF-001 [--approved-by-user] [--override --reason]
                                (a task with dependents — a parent — closes from todo or
                                working once all of them are done; a cancelled child counts as
                                closed once one child is done; review checks parent children
                                only; a refusal names the loop when tasks wait on each other;
                                --override --reason accepts anyway and records an override
                                event; a UI task needs one screenshot per project theme on its
                                accepted attempt; a large UI change also needs the user's
                                approval, a small one does not — see ui.review; a design task is
                                accepted only with a person's approval)
  task reject NF-001 --comment  send a review back to working with the comment as its repair note
  task intervene NF-001 --note
  task check NF-001 --item N --result pass|fail|unverified [--evidence]
  task depend NF-001 --on NF-002 [--kind needs|parent] [--parent]
                                add an edge, or change the kind of an existing one (recorded
                                as a task event); --parent is --kind parent; without --kind or
                                --parent a new edge is needs and an existing one keeps its kind;
                                an edge that leaves tasks waiting on each other is refused
                                naming them (a parent waits on its children)
  task deliver NF-001 [--pr N|URL] [--pass 1,2|all] [--attempt NF-001-A1]
                                hand the work over in one transaction: finish the live
                                implementation attempt succeeded (or take the latest succeeded
                                one), record its pull request, mark the --pass items (all: the
                                unverified ones) with the evidence its reports proposed and
                                move the task to review, then decide like 'nf review decide'
                                and print the next command; an item without proposed evidence
                                refuses the call and changes nothing; unverified items are
                                listed and keep the task in working; when the decision cannot
                                be computed the delivery stands and the 'nf review decide' to
                                run is printed
  attempt start NF-001 --kind --mechanism [--provider --model --options JSON --profile
           --strategy direct|plan|cheap|review|auto (default: the task's)
           --coordinator-model (default: the model of the coordinator's closest turn)
           --reason --context-mode fresh|fork|reuse|compact --source-thread <previous attempt's thread>
           --repair-of <attempt key, e.g. NF-001-A1>
           --client-request-id --base-commit --branch --environment-id --override]
                               prints the attempt key and its client request id; without
                               --provider and --model it records the route 'nf policy resolve'
                               gives for --profile (else the task's profile, else the profile
                               named after the attempt kind; a review attempt asks for the
                               policy's review profile before the task's), reading the cached
                               prices and the --environment-id catalog (default local) as that
                               command does; when no route resolves it fails naming --provider,
                               --model and --profile, and --provider without --model or the
                               reverse fails naming the missing one; a reuse start inherits
                               the route of the attempt it continues; reuse binds the
                               new attempt to that finished attempt's thread and records why it
                               refuses a different task, a live attempt, a changed route or a
                               kind the policy never reuses; the policy's limits cap live
                               writers, reviews and routes per project; an integration needs
                               --branch, holds it alone and waits for a succeeded review
                               attempt or a review_decision that skips one, which stops
                               counting once a later attempt starts or another commit is
                               recorded; any attempt waits
                               while a blocking dependency is neither done nor integrated on its target branch; parent edges never block; --override --reason
                               bypasses a refusal and records an override event;
                               --repair-of without --kind, --mechanism, --context-mode or
                               --source-thread continues the repaired attempt's thread with its
                               kind and route, from the commit it ended at (or --base-commit),
                               and says what to pass when it cannot
  attempt update NF-001-A1 [--status --thread-id --thread-link --t3-task-id --executed-model
           --worktree --branch --pr --diff-location --add-fallback JSON --add-commit sha
           --add-check JSON]
                               a finished attempt (succeeded, failed, cancelled, superseded)
                               keeps its bookkeeping editable: every field above is accepted
                               after the finish, --status moves only a live attempt and is
                               refused with illegal_transition once it finished; an update
                               never moves the task, blocks a route or touches acceptance,
                               and a thread id recorded after the finish attributes that
                               thread's usage on the next nf sync
  attempt finish NF-001-A1 --status succeeded|failed|cancelled|superseded [--outcome
           --failure-class --failure-detail --retry-at --last-verified --remaining]
                                a succeeded writing attempt moves the task to review unless
                                acceptance items are unverified: it then stays in working and
                                the note names them; --override --reason moves it anyway
                                a failed attempt on quota (or with the provider's 429 body in
                                --failure-detail) blocks its route automatically until the
                                provider reset, or recovery.quota_block_minutes (default 60)
  attempt report NF-001-A1 --kind checkpoint|result [--file f] [--check "1=cmd: bun test" ...]
                               (body on stdin; workers use this) from the project's checkout it
                               also records a writing attempt's worktree, branch (never an
                               integration's) and commits since its base; explicit values win;
                               from a checkout that may not hold all its work it records
                               nothing, and stderr notes why; --check proposes
                               evidence for an acceptance item and never changes its result
  attempt reconcile [--apply] [--stall-minutes N]
                               judge every live attempt from T3's state: running, stalled,
                               waiting_input, finished_ok, finished_failed, missing or
                               stale_dispatch (live with no thread after
                               recovery.dispatch_timeout_minutes, default 15)
                               (read-only unless --apply); --apply finishes a stale dispatch
                               failed with failure_class dispatch_lost, which releases its
                               integration lock and limit slots, and binds an attempt with no
                               thread to the delegated thread T3 created for it
  attempt show NF-001-A1 [--reports] [--attachments]
  attempt attach NF-001-A1 --file path [--kind screenshot|recording|file]
           [--theme light|dark] [--name screen]
                               copy the file into $NF_HOME/artifacts and record it on the attempt
                               (one screenshot per project theme; --theme must be declared
                               in $NF_HOME/projects/<prefix>.yaml)
  attempt detach NF-001-A1 <attachment id|name> [--delete-file]
                               remove an attachment from the attempt and the board; a name
                               removes every theme of that screen; the file stays in
                               $NF_HOME/artifacts unless --delete-file is passed
  brief lint --source <definer brief file> <worker brief file> [--attempt NF-001-A1]
                               list the prohibition lines (never, do not, must not, forbidden...)
                               the worker brief added and the definer's brief does not quote;
                               exits 4 when it finds any, and --attempt records a brief_lint
                               event on that attempt's task
  import [path]                import .nf/tasks.json (schema v1 or v2), idempotent
  sync [--source t3|pi|all] [--dry-run] [--coordinator-thread id]
                               ingest per-turn token usage from T3 Code and Pi (read-only)
  stats [--by task|attempt|model|profile|month|strategy|context|coordinator|review]
        [--profile-breakdown] [--all-projects]
        stats task NF-001       token usage, API-equivalent cost, wall time (with the part blocked
                                on an unavailable route) and per-attempt cost to acceptance
                               (--by strategy: tasks, cost to acceptance and first-pass rate;
                                --by context: the same per context transfer;
                                --by coordinator: the same per coordinating model, with its own
                                turns and --profile-breakdown sub-rows;
                                --by review: one row per review_gate rule with its decisions,
                                reviews, skips, repairs and first-pass rate)
  policy show [--profile p] [--json]
                               validate the machine policy $NF_HOME/policy.yaml (copy the template
                               there when missing), print NF_HOME and the policy file, and its
                               profiles; limits {max_writers, max_reviews, per_route
                               {provider:model: n}} cap the live attempts nf attempt start may add
  policy check [--file f] [--env id] [--json]
                               merge a T3 orchestrator_capabilities JSON result (stdin or --file)
                               into that environment's cached catalog; report policy models that
                               are missing or only cached elsewhere
  policy status                one line; exits 3 when the local catalog is stale or never checked
  policy propose [--file f] [--env id] [--reorder] [--init] [--json]
                               diff the policy against a T3 orchestrator_capabilities result (stdin
                               or --file), caching the catalog too; writes the proposal to
                               $NF_HOME/policy.proposal.json (--init writes a missing policy)
  policy apply [--file proposal.json] [--json]
                               write the proposal: timestamped backup, comments and unknown keys
                               kept, pinned candidates untouched, stale proposals refused
  policy resolve <profile> [--env id] [--exclude provider:model] [--approved] [--json]
                               first eligible candidate plus its delegate_task target (--approved
                               is required for a profile that needs the user's approval)
  review decide NF-001 [--base <sha>] [--head <sha>]
                               apply the policy's review_gate to the task, its acceptance
                               evidence and its diff (base: the latest succeeded implementation
                               or repair attempt's base, inherited from the attempt it continues
                               since the last succeeded integration and walked back over the
                               earlier attempts whose work it contains;
                               head: that attempt's last recorded commit, its branch tip or its
                               worktree's HEAD, else the branch or worktree of the attempt it
                               continues when the base does not contain it, and a recorded
                               commit behind the branch tip or another commit it recorded
                               fails asking for --head), print
                               {review, rule, reason, diff_lines, base, head,
                               module_collisions, touched_note_paths} and record a
                               review_decision task event; always_when.lockfile_changed fires
                               for a lockfile that existed at the base, created_too for one the
                               change creates, always_when.manifest_changed: any for every
                               package.json change, non_registry only beyond registry-only
                               dependency edits (a package.json git cannot read counts as
                               changed), and always_when.module_collision for a specifier two
                               files answer
  route block --provider --model --reason quota|auth|availability|other [--reset-at ISO]
              [--evidence text]    stop routing to a route until reset (or until unblocked);
                               a manual block wins over an automatic one, and a quota block
                               becomes probeable after recovery.quota_probe_minutes (default 45)
  route probe-result --provider --model ok|fail [--note text]
                               record a probe of a quota-blocked route without starting an
                               attempt: ok unblocks it, fail opens the next window
  route unblock --provider --model | --all      route list shows each block's source, whether
                               its probe is due and the attempt of an automatic one
  board [--out path] [--json-only]
                               write a self-contained HTML snapshot of this project's tasks
                               (default $NF_HOME/boards/<project>-<UTC timestamp>.html)
  serve [--port 4646]          serve the live board of every project on 127.0.0.1 (read-only;
                               reuses an nf serve already on that port, same NF_HOME only)
  t3 init [--port 4646]        add the Board script (nf serve + its preview URL) to this project's
                               t3.json so T3 Code can import it; idempotent
  backup                       snapshot to $NF_HOME/backups/ (keeps the newest NF_BACKUP_KEEP,
                               default 10)
  skills link [--dry-run] [--force]   link skills/nf-* into ~/.agents and ~/.claude
  setup                        check Node and git, link the packaged skills/nf-* and prove that
                               nf --version, status, policy status and a temporary serve answer;
                               idempotent, and everything 'bun run setup' proves after its build
  --version, help

global options: --project <name|id|path>  --actor coordinator|worker|reviewer|user|system`;

/**
 * Command paths `nf help` documents. The skills test checks every `nf <command> [subcommand]`
 * mention against this list, and this list against HELP, so a skill cannot cite a command the CLI
 * does not ship.
 */
export const HELP_COMMANDS: readonly string[] = [
  "init",
  "project set",
  "coordinator register",
  "status",
  "task add",
  "task list",
  "task show",
  "task next",
  "task set",
  "task approve",
  "task accept",
  "task reject",
  "task intervene",
  "task check",
  "task depend",
  "task deliver",
  "attempt start",
  "attempt update",
  "attempt finish",
  "attempt report",
  "attempt reconcile",
  "attempt show",
  "attempt attach",
  "attempt detach",
  "brief lint",
  "import",
  "sync",
  "stats",
  "stats task",
  "policy show",
  "policy check",
  "policy status",
  "policy propose",
  "policy apply",
  "policy resolve",
  "review decide",
  "route block",
  "route probe-result",
  "route unblock",
  "route list",
  "board",
  "serve",
  "t3 init",
  "backup",
  "skills link",
  "setup",
];
