import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  ATTEMPT_LIVENESS,
  ATTEMPT_STATUS,
  LIVENESS,
  NfError,
  TASK_KIND,
  TASK_STATUS,
  TaskView,
} from "@nf/contracts";
import type {
  Attempt,
  AttemptLiveness,
  AttemptLivenessView,
  AttemptView,
  AttachmentView,
  Liveness,
  Project,
  Task,
} from "@nf/contracts";
import { attemptLiveness } from "../attempts/attempt-liveness.ts";
import { taskUiChange } from "../attempts/ui-change.ts";
import {
  attemptFallbacks,
  configuredAgent,
  executedAgent,
  threadHrefOf,
} from "./attempt-presentation.ts";
import { attachmentBudget, attemptAttachmentViews } from "./attachment-view.ts";
import { codeEvidence, locationContext, probeReads } from "./code-location.ts";
import type { CodeEvidence, GitProbe } from "./code-location.ts";
import type { BoardCache } from "./board-cache.ts";
import { projectRecords } from "./project-records.ts";
import type { ProjectRecords, RecordedUsage } from "./project-records.ts";
import type { PullRequestSource } from "./pull-request-source.ts";
import { DEFAULT_PROJECT_CONFIG, loadProjectConfig } from "../system/project-config.ts";
import { GitTextReads } from "../git/git-read.ts";
import { isLiveAttemptStatus } from "../domain/transitions.ts";
import { TaskStore } from "../persistence/task-store.persistence.ts";

const RUNNING_WINDOW_MS = 10 * 60 * 1000;
const IDLE_WINDOW_MS = 6 * 60 * 60 * 1000;

/**
 * Tasks whose location is derived at once: enough to hide one process per question, few enough to
 * keep a large project from spawning a hundred git processes together.
 */
const LOCATION_CONCURRENCY = 8;

const decodeTaskViews = Schema.decodeEffect(Schema.Array(TaskView));

/**
 * The store keeps no heartbeat: liveness follows the status and the newest usage event — dispatching
 * is running, usage within 10 minutes is running, within 6 hours idle, and older suspect_dead.
 */
function attemptLivenessHeuristic(
  attempt: Attempt,
  lastActivityAt: string | undefined,
  nowMs: number,
): Liveness {
  if (!isLiveAttemptStatus(attempt.status)) return LIVENESS.FINISHED;
  if (attempt.status === ATTEMPT_STATUS.UNKNOWN) return LIVENESS.SUSPECT_DEAD;
  if (attempt.status === ATTEMPT_STATUS.DISPATCHING) return LIVENESS.RUNNING;
  const activity = Date.parse(lastActivityAt ?? attempt.started_at);
  if (Number.isNaN(activity)) return LIVENESS.SUSPECT_DEAD;
  const age = nowMs - activity;
  if (age <= RUNNING_WINDOW_MS) return LIVENESS.RUNNING;
  return age <= IDLE_WINDOW_MS ? LIVENESS.IDLE : LIVENESS.SUSPECT_DEAD;
}

/** T3's classes map onto the board's five; a gone thread needs a person, so it is suspect_dead. */
const BOARD_LIVENESS = {
  [ATTEMPT_LIVENESS.RUNNING]: LIVENESS.RUNNING,
  [ATTEMPT_LIVENESS.STALLED]: LIVENESS.SUSPECT_DEAD,
  [ATTEMPT_LIVENESS.WAITING_INPUT]: LIVENESS.WAITING_INPUT,
  [ATTEMPT_LIVENESS.FINISHED_OK]: LIVENESS.FINISHED,
  [ATTEMPT_LIVENESS.FINISHED_FAILED]: LIVENESS.FINISHED,
  [ATTEMPT_LIVENESS.MISSING]: LIVENESS.SUSPECT_DEAD,
  [ATTEMPT_LIVENESS.STALE_DISPATCH]: LIVENESS.SUSPECT_DEAD,
} satisfies Record<AttemptLiveness, Liveness>;

/** Liveness from T3's projections when they were read; the recorded heuristic otherwise. */
function attemptLivenessOf(
  attempt: Attempt,
  verdict: AttemptLivenessView | undefined,
  lastActivityAt: string | undefined,
  nowMs: number,
): Liveness {
  if (!isLiveAttemptStatus(attempt.status)) return LIVENESS.FINISHED;
  return verdict === undefined || verdict.liveness === null
    ? attemptLivenessHeuristic(attempt, lastActivityAt, nowMs)
    : BOARD_LIVENESS[verdict.liveness];
}

function attemptBlocker(attempt: Attempt): AttemptView["blocker"] {
  const summary = attempt.failure_detail ?? attempt.outcome;
  if (attempt.status !== ATTEMPT_STATUS.FAILED || !summary) return undefined;
  return {
    kind: attempt.failure_class ?? ATTEMPT_STATUS.FAILED,
    summary,
    ...(attempt.retry_at === null ? {} : { retryAt: attempt.retry_at }),
  };
}

function toAttemptView(
  attempt: Attempt,
  taskProfile: string | null,
  recorded: RecordedUsage | undefined,
  verdict: AttemptLivenessView | undefined,
  nowMs: number,
  threadHref: string | undefined,
): AttemptView {
  const configured = configuredAgent(attempt);
  const executed = executedAgent(attempt, configured);
  const fallbackRoutes = attemptFallbacks(attempt);
  const activity = verdict?.last_activity_at ?? recorded?.lastActivityAt;
  const profile = attempt.profile ?? taskProfile;
  const blocker = attemptBlocker(attempt);
  const usage = recorded?.usage;
  return {
    id: attempt.key,
    kind: attempt.kind,
    status: attempt.status,
    ...(profile === null ? {} : { profile }),
    configured,
    ...(executed === undefined ? {} : { executed }),
    ...(fallbackRoutes.length === 0 ? {} : { fallbacks: fallbackRoutes }),
    contextMode: attempt.context_mode,
    ...(attempt.source_thread_id === null
      ? {}
      : { sourceThread: { id: attempt.source_thread_id } }),
    ...(attempt.reason === null ? {} : { reason: attempt.reason }),
    ...(attempt.repair_of === null ? {} : { repairOf: attempt.repair_of }),
    ...(attempt.thread_id === null
      ? {}
      : {
          thread: {
            id: attempt.thread_id,
            ...(threadHref === undefined ? {} : { href: threadHref }),
          },
        }),
    startedAt: attempt.started_at,
    ...(attempt.ended_at === null ? {} : { endedAt: attempt.ended_at }),
    liveness: attemptLivenessOf(attempt, verdict, activity, nowMs),
    ...(verdict === undefined ? {} : { livenessEvidence: verdict.reason }),
    ...(activity === undefined ? {} : { lastActivityAt: activity }),
    ...(usage === undefined ? {} : { usage }),
    ...(attempt.checks.length === 0
      ? {}
      : {
          checks: attempt.checks.map((check) => ({
            name: check.command,
            result: check.result,
            ...(check.detail === null ? {} : { note: check.detail }),
          })),
        }),
    ...(attempt.commits.length === 0 ? {} : { commits: attempt.commits }),
    ...(blocker === undefined ? {} : { blocker }),
  };
}

function toTaskView(input: {
  task: Task;
  project: Project;
  attempts: readonly Attempt[];
  attachments: readonly AttachmentView[];
  tasksByKey: ReadonlyMap<string, Task>;
  readyKeys: ReadonlySet<string>;
  recorded: ProjectRecords;
  verdicts: ReadonlyMap<string, AttemptLivenessView>;
  nowMs: number;
  evidence: CodeEvidence;
  deepLinks: boolean;
  uiChange: string | null;
}): TaskView {
  const {
    task,
    project,
    attempts,
    attachments,
    tasksByKey,
    readyKeys,
    recorded,
    verdicts,
    nowMs,
    evidence,
    deepLinks,
    uiChange,
  } = input;
  const live = attempts.findLast((attempt) => isLiveAttemptStatus(attempt.status));
  const usage = recorded.taskUsage.get(task.id);
  const design = task.kind === TASK_KIND.DESIGN;
  const labels = [...(task.ui ? ["UI"] : []), ...(design ? ["Design"] : [])];
  const awaitingApproval = task.status === TASK_STATUS.REVIEW && (task.ui || design);
  return {
    id: task.key,
    title: task.title,
    goal: task.goal,
    project: project.name,
    status: task.status,
    ...(task.status === TASK_STATUS.TODO ? { ready: readyKeys.has(task.key) } : {}),
    ...(task.profile === null ? {} : { profile: task.profile }),
    ...(task.analysis_mode === null ? {} : { analysisMode: task.analysis_mode }),
    dependsOn: task.depends_on.flatMap((key) => {
      const dependency = tasksByKey.get(key);
      return dependency === undefined
        ? []
        : [{ id: dependency.key, title: dependency.title, status: dependency.status }];
    }),
    acceptance: task.acceptance.map((item) => ({
      text: item.text,
      result: item.result,
      ...(item.evidence === null ? {} : { evidence: item.evidence }),
      ...(item.attempt === undefined ? {} : { attempt: item.attempt }),
      ...(item.commit === undefined ? {} : { commit: item.commit }),
      ...(item.checked_at === undefined ? {} : { checkedAt: item.checked_at }),
      ...(item.stale_since === undefined ? {} : { staleSince: item.stale_since }),
    })),
    attempts: attempts.map((attempt) =>
      toAttemptView(
        attempt,
        task.profile,
        recorded.attemptUsage.get(attempt.id),
        verdicts.get(attempt.key),
        nowMs,
        threadHrefOf(attempt, project, deepLinks),
      ),
    ),
    ...(live === undefined ? {} : { activeAttemptId: live.key }),
    ...(task.decision_needed === null ? {} : { decisionNeeded: task.decision_needed }),
    ...(uiChange === null ? {} : { uiChange }),
    ...(awaitingApproval ? { awaitingApproval: true } : {}),
    ...(usage === undefined ? {} : { usage }),
    counts: {
      attempts: attempts.length,
      repairs: attempts.filter((attempt) => attempt.repair_of !== null).length,
      reviews: attempts.filter((attempt) => attempt.kind === "review").length,
      humanInterventions: task.human_interventions,
    },
    ...(task.accepted_first_pass === null ? {} : { acceptedFirstPass: task.accepted_first_pass }),
    ...(labels.length === 0 ? {} : { labels }),
    ...(attachments.length === 0 ? {} : { attachments }),
    ...(evidence.links.length === 0 ? {} : { links: [...evidence.links] }),
    ...(evidence.location === null ? {} : { location: evidence.location }),
    updatedAt: task.updated_at,
  };
}

export interface BoardOptions {
  /** T3 Code's `statev2.sqlite`; reading it gives live attempts T3's own liveness. */
  t3State?: string | undefined;
  /** `$NF_HOME` for the project config; without it the defaults apply and nothing is read. */
  home?: string | undefined;
  /** Reads PRs' GitHub state; default shells out to `gh` and degrades to git only. */
  readPullRequest?: PullRequestSource | undefined;
  /** Git answers from an earlier derivation; a live board passes it back instead of re-probing. */
  gitProbe?: GitProbe | undefined;
  /** URL prefix (`/artifacts`) the page reads attachments from; without it images are inlined. */
  artifactBase?: string | undefined;
  /** What a polling caller keeps between builds while the store is unchanged. */
  cache?: BoardCache | undefined;
}

/** Live attempts' liveness from T3's projections by key; an unreadable source leaves it empty. */
const livenessVerdicts = Effect.fnUntraced(function* (
  projectId: string,
  t3State: string | undefined,
  nowMs: number,
) {
  if (t3State === undefined) return new Map<string, AttemptLivenessView>();
  const report = yield* attemptLiveness(projectId, {
    t3State,
    now: new Date(nowMs),
    bestEffort: true,
  });
  return new Map(report.attempts.map((view) => [view.attempt, view]));
});

/**
 * The board views of one project: tasks with attempts, dependencies and usage for the Eskais UI
 * AgentTaskBoard. `at` is the snapshot's "now", dating the liveness heuristic and shown as
 * `generatedAt`; with `t3State`, live attempts get T3's own liveness, else the recorded heuristic.
 */
export const boardViews = Effect.fn("Board.boardViews")(function* (
  projectId: string,
  at: string,
  options: BoardOptions = {},
) {
  const nowMs = Date.parse(at);
  if (Number.isNaN(nowMs)) {
    return yield* new NfError({ code: "invalid_value", message: `invalid snapshot time '${at}'` });
  }
  const store = yield* TaskStore;
  const project = yield* store.getProject(projectId);
  const config =
    options.home === undefined
      ? DEFAULT_PROJECT_CONFIG
      : yield* loadProjectConfig(options.home, project.prefix);
  const code = yield* locationContext({
    root: project.root_path,
    remoteUrl: project.remote_url,
    config,
    ...(options.readPullRequest === undefined ? {} : { pullRequest: options.readPullRequest }),
    ...(options.gitProbe === undefined ? {} : { probe: options.gitProbe }),
  });
  const records = yield* projectRecords(projectId, options.cache);
  const { tasks, readyKeys } = records;
  const attempts = tasks.map((task) => records.attempts.get(task.id) ?? []);
  const attachmentRows = attempts.map((taskAttempts) =>
    taskAttempts.map((attempt) => records.attachments.get(attempt.id) ?? []),
  );
  const budget = attachmentBudget();
  const [evidence, verdicts, uiChanges] = yield* Effect.all(
    [
      Effect.forEach(
        tasks,
        (task, index) =>
          codeEvidence(
            (attempts[index] ?? []).map((attempt) => ({
              branch: attempt.branch,
              commits: attempt.commits,
              pr_url: attempt.pr_url ?? null,
            })),
            code,
          ),
        { concurrency: LOCATION_CONCURRENCY },
      ),
      livenessVerdicts(projectId, options.t3State, nowMs),
      Effect.forEach(
        tasks,
        (task, index) =>
          task.ui
            ? taskUiChange({
                root: project.root_path,
                attempts: attempts[index] ?? [],
                review: config.uiReview,
                events: records.uiEvents.get(task.id) ?? [],
              }).pipe(Effect.provideService(GitTextReads, probeReads(code.probe)))
            : Effect.succeed(null),
        { concurrency: LOCATION_CONCURRENCY },
      ),
    ] as const,
    { concurrency: 5 },
  );
  const tasksByKey = new Map(tasks.map((task) => [task.key, task]));
  const views = yield* Effect.forEach(tasks, (task, index) =>
    Effect.gen(function* () {
      const attachments = yield* attemptAttachmentViews(
        attempts[index] ?? [],
        attachmentRows[index] ?? [],
        { budget, base: options.artifactBase },
      );
      return toTaskView({
        task,
        project,
        attempts: attempts[index] ?? [],
        evidence: evidence[index] ?? { location: null, links: [] },
        attachments,
        tasksByKey,
        readyKeys,
        recorded: records,
        verdicts,
        nowMs,
        deepLinks: config.t3DeepLinks,
        uiChange: uiChanges[index] ?? null,
      });
    }),
  );
  return yield* decodeTaskViews(views);
});
