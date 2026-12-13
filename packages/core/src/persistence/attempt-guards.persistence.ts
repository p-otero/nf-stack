import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";
import {
  ATTEMPT_KIND,
  ATTEMPT_LIMIT,
  ATTEMPT_STATUS,
  LIVE_ATTEMPT_STATUSES,
  TASK_STATUS,
  WRITING_KINDS,
  routeKey,
} from "@nf/contracts";
import type { AttemptKind, AttemptLimit, PolicyLimits } from "@nf/contracts";
import { REVIEW_DECISION_EVENT } from "../domain/review-gate.ts";
import { deliversTaskChange } from "../domain/task-change.ts";
import type { StoreContext } from "./store-rows.ts";

/** What one guard sees of the start it may refuse; project-wide counts are the policy's scope. */
export interface AttemptGuardRequest {
  readonly projectId: string;
  readonly taskId: string;
  readonly projectName: string;
  readonly taskKey: string;
  readonly kind: AttemptKind;
  readonly provider: string | null;
  readonly model: string | null;
  readonly branch: string | null;
  readonly limits: PolicyLimits | null;
  /** Why the policy resolved no route for the start; null when the caller named one. */
  readonly routeUnresolved: string | null;
  /** The finished attempt this start continues, whose route it was promised; null otherwise. */
  readonly reuseOf: string | null;
}

/** A refused start: the code it fails with, and the limit an override bypasses. */
export interface AttemptRefusal {
  readonly limit: AttemptLimit;
  readonly code: string;
  readonly message: string;
}

type AttemptGuard = (
  sql: StoreContext["sql"],
  request: AttemptGuardRequest,
) => Effect.Effect<AttemptRefusal | null, SqlError>;

interface LiveKey {
  key: string;
}

interface NoteRow {
  note: string | null;
}

interface DependencyRow {
  key: string;
  status: string;
}

interface DecisionRow extends NoteRow {
  id: string;
}

interface LaterWorkRow {
  key: string;
  kind: AttemptKind;
  repair_of: string | null;
  started: number;
  recorded: number;
  head: string | null;
}

const ReviewGateNote = Schema.Struct({
  review: Schema.Boolean,
  head: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
const decodeReviewGateNote = Schema.decodeUnknownOption(Schema.fromJsonString(ReviewGateNote));

const OVERRIDE_HINT = "use --override --reason <text> to bypass";

const listed = (rows: readonly LiveKey[]) => rows.map((row) => row.key).join(", ");

const listedDependencies = (rows: readonly DependencyRow[]) =>
  rows.map((row) => `${row.key} (${row.status})`).join(", ");

const counted = (rows: readonly LiveKey[], noun: string) =>
  `${rows.length} live ${noun}${rows.length === 1 ? "" : "s"}`;

const routeRequired: AttemptGuard = (_sql, request) => {
  if (request.routeUnresolved === null) return Effect.succeed(null);
  return Effect.succeed({
    limit: ATTEMPT_LIMIT.ROUTE_UNRESOLVED,
    code: "route_required",
    message: `no route for this attempt (${request.routeUnresolved}): pass --provider and --model, or --profile with a free policy route; ${OVERRIDE_HINT}`,
  });
};

/** A start records a whole route or none; half of one, inherited or named, is a usage mistake. */
const partialRoute: AttemptGuard = (_sql, request) => {
  if (request.routeUnresolved !== null) return Effect.succeed(null);
  const missing = [
    request.provider === null ? "--provider" : null,
    request.model === null ? "--model" : null,
  ].filter((flag): flag is string => flag !== null);
  if (missing.length === 0) return Effect.succeed(null);
  // A start that names no route leaves it to the dispatch; a reuse promised the source's route.
  if (missing.length === 2 && request.reuseOf === null) return Effect.succeed(null);
  const inherited = request.reuseOf === null ? "" : ` (${request.reuseOf} ran none)`;
  return Effect.succeed({
    limit: ATTEMPT_LIMIT.ROUTE_UNRESOLVED,
    code: "route_required",
    message: `this attempt records no complete route${inherited}: pass ${missing.join(" and ")}; ${OVERRIDE_HINT}`,
  });
};

const writerLimit: AttemptGuard = (sql, request) => {
  const cap = request.limits?.max_writers;
  if (cap === undefined || !WRITING_KINDS.includes(request.kind)) return Effect.succeed(null);
  const live = sql<LiveKey>`SELECT a.key FROM attempts a
    JOIN tasks t ON t.id = a.task_id
    WHERE t.project_id = ${request.projectId} AND a.status IN ${sql.in(LIVE_ATTEMPT_STATUSES)}
      AND a.kind IN ${sql.in(WRITING_KINDS)}
    ORDER BY a.key`;
  return Effect.map(live, (rows): AttemptRefusal | null =>
    rows.length < cap
      ? null
      : {
          limit: ATTEMPT_LIMIT.WRITERS,
          code: "writer_limit",
          message: `max_writers ${cap}: ${request.projectName} already runs ${counted(rows, "writer")} (${listed(rows)}); ${OVERRIDE_HINT}`,
        },
  );
};

const reviewLimit: AttemptGuard = (sql, request) => {
  const cap = request.limits?.max_reviews;
  if (cap === undefined || request.kind !== ATTEMPT_KIND.REVIEW) return Effect.succeed(null);
  const live = sql<LiveKey>`SELECT a.key FROM attempts a
    JOIN tasks t ON t.id = a.task_id
    WHERE t.project_id = ${request.projectId} AND a.status IN ${sql.in(LIVE_ATTEMPT_STATUSES)}
      AND a.kind = ${ATTEMPT_KIND.REVIEW}
    ORDER BY a.key`;
  return Effect.map(live, (rows): AttemptRefusal | null =>
    rows.length < cap
      ? null
      : {
          limit: ATTEMPT_LIMIT.REVIEWS,
          code: "review_limit",
          message: `max_reviews ${cap}: ${request.projectName} already runs ${counted(rows, "review")} (${listed(rows)}); ${OVERRIDE_HINT}`,
        },
  );
};

const routeLimit: AttemptGuard = (sql, request) => {
  const { provider, model, limits } = request;
  if (provider === null || model === null) return Effect.succeed(null);
  const route = routeKey(provider, model);
  const cap = limits?.per_route?.[route];
  if (cap === undefined) return Effect.succeed(null);
  const live = sql<LiveKey>`SELECT a.key FROM attempts a
    JOIN tasks t ON t.id = a.task_id
    WHERE t.project_id = ${request.projectId} AND a.status IN ${sql.in(LIVE_ATTEMPT_STATUSES)}
      AND a.provider_instance_id = ${provider} AND a.model = ${model}
    ORDER BY a.key`;
  return Effect.map(live, (rows): AttemptRefusal | null =>
    rows.length < cap
      ? null
      : {
          limit: ATTEMPT_LIMIT.ROUTE,
          code: "route_limit",
          message: `per_route ${route} ${cap}: taken by ${counted(rows, "attempt")} (${listed(rows)}); ${OVERRIDE_HINT}`,
        },
  );
};

const integrationBranch: AttemptGuard = (_sql, request) => {
  if (request.kind !== ATTEMPT_KIND.INTEGRATION || request.branch !== null)
    return Effect.succeed(null);
  return Effect.succeed({
    limit: ATTEMPT_LIMIT.BRANCH,
    code: "branch_required",
    message: `an integration needs --branch: the target branch one live integration holds; ${OVERRIDE_HINT}`,
  });
};

const integrationLock: AttemptGuard = (sql, request) => {
  const { branch } = request;
  if (request.kind !== ATTEMPT_KIND.INTEGRATION || branch === null) return Effect.succeed(null);
  const live = sql<LiveKey>`SELECT a.key FROM attempts a
    JOIN tasks t ON t.id = a.task_id
    WHERE t.project_id = ${request.projectId} AND a.kind = ${ATTEMPT_KIND.INTEGRATION}
      AND a.branch = ${branch} AND a.status IN ${sql.in(LIVE_ATTEMPT_STATUSES)}
    ORDER BY a.key`;
  return Effect.map(live, (rows): AttemptRefusal | null =>
    rows.length === 0
      ? null
      : {
          limit: ATTEMPT_LIMIT.INTEGRATION,
          code: "integration_locked",
          message: `${branch} already has a live integration (${listed(rows)}); finish it first, or ${OVERRIDE_HINT}`,
        },
  );
};

/** The same commit, which either side may have recorded abbreviated. */
const sameCommit = (a: string, b: string): boolean => a.startsWith(b) || b.startsWith(a);

/** The first attempt that started, or recorded a commit other than the decided head, after the
 * decision: the skip did not cover that work. */
const workAfter = (
  sql: StoreContext["sql"],
  taskId: string,
  decision: { readonly id: string; readonly head: string | null },
): Effect.Effect<string | null, SqlError> =>
  Effect.map(
    sql<LaterWorkRow>`SELECT a.key, a.kind, a.repair_of,
        SUM(CASE WHEN e.kind = 'attempt_started' THEN 1 ELSE 0 END) AS started,
        SUM(CASE WHEN e.kind = 'attempt_updated' AND e.note LIKE '%: %commit%'
          THEN 1 ELSE 0 END) AS recorded,
        (SELECT c.sha FROM attempt_commits c WHERE c.attempt_id = a.id
          ORDER BY c.position DESC LIMIT 1) AS head
      FROM attempts a JOIN task_events e ON e.attempt_id = a.id
      WHERE a.task_id = ${taskId} AND e.id > ${decision.id}
      GROUP BY a.id ORDER BY a.seq`,
    (rows) => {
      for (const row of rows) {
        if (!deliversTaskChange(row)) continue;
        if (row.started > 0) return `${row.key} started`;
        const covered =
          row.head !== null && decision.head !== null && sameCommit(row.head, decision.head);
        if (row.recorded > 0 && !covered) return `${row.key} recorded a commit`;
      }
      return null;
    },
  );

/** Why the task's newest review_decision does not let an integration start; null when it does. */
const unskippedReview = Effect.fnUntraced(function* (
  sql: StoreContext["sql"],
  request: AttemptGuardRequest,
) {
  const missing = `${request.taskKey} has no succeeded review attempt and no review_decision that skips one; review it first`;
  const rows = yield* sql<DecisionRow>`SELECT id, note FROM task_events
    WHERE task_id = ${request.taskId} AND kind = ${REVIEW_DECISION_EVENT}
    ORDER BY id DESC LIMIT 1`;
  const row = rows[0];
  if (row === undefined || row.note === null) return missing;
  const decision = decodeReviewGateNote(row.note);
  if (Option.isNone(decision) || decision.value.review) return missing;
  const later = yield* workAfter(sql, request.taskId, {
    id: row.id,
    head: decision.value.head ?? null,
  });
  return later === null
    ? null
    : `${request.taskKey} changed after the review_decision that skips its review (${later}); run 'nf review decide ${request.taskKey}' again`;
});

const reviewRequired: AttemptGuard = (sql, request) => {
  if (request.kind !== ATTEMPT_KIND.INTEGRATION) return Effect.succeed(null);
  const succeeded = sql<LiveKey>`SELECT a.key FROM attempts a
    WHERE a.task_id = ${request.taskId} AND a.kind = ${ATTEMPT_KIND.REVIEW}
      AND a.status = ${ATTEMPT_STATUS.SUCCEEDED}
    LIMIT 1`;
  return Effect.flatMap(succeeded, (rows): Effect.Effect<AttemptRefusal | null, SqlError> => {
    if (rows.length > 0) return Effect.succeed(null);
    return Effect.map(unskippedReview(sql, request), (why) =>
      why === null
        ? null
        : {
            limit: ATTEMPT_LIMIT.REVIEW,
            code: "review_required",
            message: `${why}, or ${OVERRIDE_HINT}`,
          },
    );
  });
};

const dependencyNotDone: AttemptGuard = (sql, request) => {
  const pending = sql<DependencyRow>`SELECT t.key, t.status FROM task_deps d
    JOIN tasks t ON t.id = d.depends_on_task_id
    WHERE d.task_id = ${request.taskId} AND d.kind = 'needs'
      AND t.status <> ${TASK_STATUS.DONE}
      AND NOT EXISTS (
        SELECT 1 FROM attempts a WHERE a.task_id = t.id
          AND a.kind = ${ATTEMPT_KIND.INTEGRATION} AND a.status = ${ATTEMPT_STATUS.SUCCEEDED}
          AND (${request.branch ?? null} IS NULL OR a.branch = ${request.branch ?? null})
      )
    ORDER BY t.seq`;
  return Effect.map(pending, (rows): AttemptRefusal | null =>
    rows.length === 0
      ? null
      : {
          limit: ATTEMPT_LIMIT.DEPENDENCIES,
          code: "dependency_not_done",
          message: `${request.taskKey} waits on ${listedDependencies(rows)}; every explicit dependency must be done, or ${OVERRIDE_HINT}`,
        },
  );
};

/** Every guard an attempt start runs, in order; a new guard is one more entry here. */
export const ATTEMPT_GUARDS: readonly AttemptGuard[] = [
  routeRequired,
  partialRoute,
  writerLimit,
  reviewLimit,
  routeLimit,
  integrationBranch,
  integrationLock,
  reviewRequired,
  dependencyNotDone,
];
