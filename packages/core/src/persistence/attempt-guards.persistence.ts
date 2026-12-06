import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";
import {
  ATTEMPT_KIND,
  ATTEMPT_LIMIT,
  LIVE_ATTEMPT_STATUSES,
  WRITING_KINDS,
  routeKey,
} from "@nf/contracts";
import type { AttemptKind, AttemptLimit, PolicyLimits } from "@nf/contracts";
import type { StoreContext } from "./store-rows.ts";

/** What one guard sees of the start it may refuse; project-wide counts are the policy's scope. */
export interface AttemptGuardRequest {
  readonly projectId: string;
  readonly projectName: string;
  readonly taskKey: string;
  readonly kind: AttemptKind;
  readonly provider: string | null;
  readonly model: string | null;
  readonly branch: string | null;
  readonly limits: PolicyLimits | null;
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

const OVERRIDE_HINT = "use --override --reason <text> to bypass";

const listed = (rows: readonly LiveKey[]) => rows.map((row) => row.key).join(", ");

const counted = (rows: readonly LiveKey[], noun: string) =>
  `${rows.length} live ${noun}${rows.length === 1 ? "" : "s"}`;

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

/** Every guard an attempt start runs, in order; a new guard is one more entry here. */
export const ATTEMPT_GUARDS: readonly AttemptGuard[] = [
  writerLimit,
  reviewLimit,
  routeLimit,
  integrationBranch,
  integrationLock,
];
