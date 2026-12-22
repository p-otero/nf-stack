import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import {
  COORDINATOR_NOTICE_STATE,
  CoordinatorNotifier,
  TASK_CHANGED,
  TaskStore,
  acceptTaskOnBoard,
  errorText,
  isNfError,
  loadProjectConfig,
  notifierLayer,
  rejectReviewOnBoard,
  t3StatePath,
  uiChangeOf,
} from "@nf/core";
import type {
  CoordinatorMessage,
  CoordinatorNotice,
  CoordinatorNoticeState,
  StoreError,
} from "@nf/core";
import type { Cli } from "../context.ts";
import { localOrigins } from "./serve-access.ts";
import type { PrivateAccess } from "./serve-access.ts";
import { sendJson } from "./serve-http.ts";

const TASK_ACTION_PATH = /^\/api\/tasks\/([A-Za-z0-9]+-[0-9]+)\/(accept|reject)$/;
const NOTICE_RETRY_PATH = /^\/api\/tasks\/([A-Za-z0-9]+-[0-9]+)\/notices\/([A-Za-z0-9]+)\/retry$/;
const TOKEN_HEADER = "x-nf-board-token";
const MAX_ACTION_BODY_BYTES = 16 * 1024;
/** The response waits this long for the first send; the sender keeps going after it. */
const INLINE_SEND_MS = 5_000;

const TaskActionBody = Schema.Struct({
  comment: Schema.optionalKey(Schema.String),
  /** What the page showed: a decision on anything else is refused. */
  shown: Schema.Struct({
    attempt: Schema.NullOr(Schema.String),
    commit: Schema.NullOr(Schema.String),
    updatedAt: Schema.String,
  }),
});
const decodeTaskActionBody = Schema.decodeUnknownOption(Schema.fromJsonString(TaskActionBody));

/** Why a served page, and no other origin, may write: its own random token and its own origin. */
interface WriteGuard {
  /** The token's digest, so the compare is constant-time whatever length it is given. */
  readonly tokenDigest: Buffer;
  /** The port the server bound, known once listening. */
  port: number;
  /** The tailnet address the page may also be opened at, once its owner was checked. */
  readonly access: PrivateAccess;
}

/** What a review action needs from the running server. */
interface TaskActionContext {
  readonly cli: Cli["Service"];
  /** One delivery attempt of a notice, with this server's store and t3 sender. */
  readonly deliverNotice: (
    notice: CoordinatorNotice,
  ) => Effect.Effect<CoordinatorNotice | null, StoreError>;
}

/** A review action's body above the small limit the page can ever need. */
class BodyTooLarge extends Error {}

const digest = (text: string): Buffer => createHash("sha256").update(text).digest();

const writeGuard = (token: string, port: number, access: PrivateAccess): WriteGuard => ({
  tokenDigest: digest(token),
  port,
  access,
});

/** The page and its API share one origin: the loopback names, or the tailnet address while on. */
const sameOrigin = (guard: WriteGuard): readonly string[] => {
  const tailnet = guard.access.origin(guard.port);
  return [...localOrigins(guard.port), ...(tailnet === null ? [] : [tailnet])];
};

const givenToken = (req: IncomingMessage): string | undefined => {
  const value = req.headers[TOKEN_HEADER];
  return typeof value === "string" ? value : undefined;
};

/** Only a page this server served writes: its own token, and the origin and host it was opened at. */
const pageMayWrite = (guard: WriteGuard, req: IncomingMessage): boolean => {
  const token = givenToken(req);
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (token === undefined || origin === undefined || host === undefined) return false;
  const origins = sameOrigin(guard);
  return (
    origins.includes(origin) &&
    origin === `http://${host.toLowerCase()}` &&
    timingSafeEqual(digest(token), guard.tokenDigest)
  );
};

/** Reads at most `limit` bytes: the body is text the page itself wrote. */
function readActionBody(
  req: IncomingMessage,
  limit: number = MAX_ACTION_BODY_BYTES,
): Promise<string> {
  return new Promise((resume, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      req.pause();
      reject(error);
    };
    req.on("data", (chunk: Buffer) => {
      if (settled) return;
      size += chunk.byteLength;
      if (size > limit) return fail(new BodyTooLarge());
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      resume(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", fail);
  });
}

const actionFailure = (req: IncomingMessage, res: ServerResponse, error: unknown): void => {
  if (!isNfError(error)) return sendJson(req, res, 500, { error: errorText(error) });
  const status = error.code === "not_found" ? 404 : error.code === "invalid_value" ? 400 : 409;
  sendJson(req, res, status, {
    error: error.message,
    ...(error.code === TASK_CHANGED ? { code: TASK_CHANGED } : {}),
  });
};

/** The notice as a response reports it; a send still in flight reads as `pending`. */
interface NoticeState {
  readonly state: CoordinatorNoticeState;
  readonly reason?: string;
}

const NOT_NOTIFIED = new Set<CoordinatorNoticeState>([
  COORDINATOR_NOTICE_STATE.FAILED,
  COORDINATOR_NOTICE_STATE.NO_COORDINATOR,
  COORDINATOR_NOTICE_STATE.EXPIRED,
]);

const noticeState = (notice: CoordinatorNotice): NoticeState => {
  const state =
    notice.state === COORDINATOR_NOTICE_STATE.SENDING
      ? COORDINATOR_NOTICE_STATE.PENDING
      : notice.state;
  return notice.reason !== null && NOT_NOTIFIED.has(state)
    ? { state, reason: notice.reason }
    : { state };
};

/** The store's row after waiting `INLINE_SEND_MS` for the first try. */
async function noticeAfterInlineSend(
  context: TaskActionContext,
  notice: CoordinatorNotice,
): Promise<CoordinatorNotice> {
  const store = await Effect.runPromise(context.cli.store);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>((resume) => {
    timer = setTimeout(resume, INLINE_SEND_MS);
  });
  const attempt = Effect.runPromise(context.deliverNotice(notice)).then(
    () => undefined,
    () => undefined,
  );
  await Promise.race([attempt, deadline]);
  clearTimeout(timer);
  return (await Effect.runPromise(store.findNotice(notice.id))) ?? notice;
}

/** Accept or reject one review task on the board, then try once to wake its coordinator. */
async function serveTaskAction(
  context: TaskActionContext,
  guard: WriteGuard,
  req: IncomingMessage,
  res: ServerResponse,
  taskRef: string,
  action: "accept" | "reject",
): Promise<void> {
  if (!pageMayWrite(guard, req)) {
    return sendJson(req, res, 403, { error: "review actions come from this board's own page" });
  }
  if (!/^application\/json\s*(;|$)/i.test(req.headers["content-type"] ?? "")) {
    return sendJson(req, res, 415, { error: "review actions take an application/json body" });
  }
  const body = await readActionBody(req).catch((error: unknown) => {
    if (error instanceof BodyTooLarge) return null;
    throw error;
  });
  if (body === null) {
    return sendJson(req, res, 413, {
      error: `the body is larger than ${MAX_ACTION_BODY_BYTES} bytes`,
    });
  }
  const decoded = decodeTaskActionBody(body);
  if (Option.isNone(decoded)) {
    return sendJson(req, res, 400, {
      error:
        'the body must be JSON like {"shown": {"attempt", "commit", "updatedAt"}, "comment": "..."}',
    });
  }
  const comment = decoded.value.comment ?? null;
  const shown = decoded.value.shown;
  const store = await Effect.runPromise(context.cli.store);
  const task = await Effect.runPromise(store.findTaskByKey(taskRef));
  if (task === null) return sendJson(req, res, 404, { error: `task '${taskRef}' is not recorded` });
  try {
    const decided = await Effect.runPromise(
      context.cli.withStore(
        Effect.gen(function* () {
          if (action === "reject") {
            return yield* rejectReviewOnBoard(task.project_id, task.key, comment ?? "", { shown });
          }
          const live = yield* TaskStore;
          const project = yield* live.getProject(task.project_id);
          const config = yield* loadProjectConfig(context.cli.home, project.prefix);
          const uiChange = task.ui
            ? yield* uiChangeOf({
                root: project.root_path,
                attempts: yield* live.listAttempts(task.project_id, task.key),
                review: config.uiReview,
                events: yield* live.listEvents(task.project_id, task.key),
              })
            : null;
          return yield* acceptTaskOnBoard(task.project_id, task.key, {
            approvedByUser: true,
            reason: comment,
            shown,
            themes: config.themes,
            uiChange,
          });
        }),
      ),
    );
    const notice = await noticeAfterInlineSend(context, decided.notice);
    sendJson(req, res, 200, {
      key: decided.task.key,
      action,
      status: decided.task.status,
      notice: noticeState(notice),
    });
  } catch (error) {
    actionFailure(req, res, error);
  }
}

/** Send one notice again on the page's request, even one that had already expired. */
async function serveNoticeRetry(
  context: TaskActionContext,
  guard: WriteGuard,
  req: IncomingMessage,
  res: ServerResponse,
  taskRef: string,
  noticeId: string,
): Promise<void> {
  if (!pageMayWrite(guard, req)) {
    return sendJson(req, res, 403, { error: "notice retries come from this board's own page" });
  }
  if (!/^application\/json\s*(;|$)/i.test(req.headers["content-type"] ?? "")) {
    return sendJson(req, res, 415, { error: "notice retries take an application/json body" });
  }
  const body = await readActionBody(req).catch((error: unknown) => {
    if (error instanceof BodyTooLarge) return null;
    throw error;
  });
  if (body === null) {
    return sendJson(req, res, 413, {
      error: `the body is larger than ${MAX_ACTION_BODY_BYTES} bytes`,
    });
  }
  const store = await Effect.runPromise(context.cli.store);
  const notice = await Effect.runPromise(store.findNotice(noticeId));
  if (notice === null) {
    return sendJson(req, res, 404, { error: `notice '${noticeId}' is not recorded` });
  }
  if (notice.task_key !== taskRef) {
    return sendJson(req, res, 404, {
      error: `notice '${noticeId}' belongs to ${notice.task_key}, not ${taskRef}`,
    });
  }
  try {
    const requeued = await Effect.runPromise(store.requeueNotice(noticeId));
    const sent = await noticeAfterInlineSend(context, requeued);
    sendJson(req, res, 200, { key: notice.task_key, notice: noticeState(sent) });
  } catch (error) {
    actionFailure(req, res, error);
  }
}

/** The t3 sender this server uses: one delivery attempt, and what its outbox runs with. */
export const noticeDelivery = (cli: Cli["Service"]) => {
  const withNotifier = <A, E>(
    effect: Effect.Effect<A, E, CoordinatorNotifier | TaskStore | SqlClient.SqlClient>,
  ) =>
    cli.withStore(
      // The notifier only exists inside the store scope the CLI opens.
      // oxlint-disable-next-line effecttsgo/strict-effect-provide
      effect.pipe(Effect.provide(notifierLayer({ env: cli.env, t3State: t3StatePath(cli.env) }))),
    );
  return {
    withNotifier,
    deliverNotice: (
      notice: CoordinatorNotice,
    ): Effect.Effect<CoordinatorNotice | null, StoreError> =>
      withNotifier(
        Effect.gen(function* () {
          const sender = yield* CoordinatorNotifier;
          return yield* sender.deliver(notice);
        }),
      ),
    deliverMessage: (
      message: CoordinatorMessage,
    ): Effect.Effect<CoordinatorMessage | null, StoreError> =>
      withNotifier(
        Effect.gen(function* () {
          const sender = yield* CoordinatorNotifier;
          return yield* sender.deliverMessage(message);
        }),
      ),
  };
};

export {
  BodyTooLarge,
  INLINE_SEND_MS,
  NOTICE_RETRY_PATH,
  actionFailure,
  readActionBody,
  TASK_ACTION_PATH,
  pageMayWrite,
  serveNoticeRetry,
  serveTaskAction,
  writeGuard,
};
export type { NoticeState, TaskActionContext, WriteGuard };
