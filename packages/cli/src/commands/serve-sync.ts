import type { IncomingMessage, ServerResponse } from "node:http";
import * as Effect from "effect/Effect";
import type { CoordinatorOutbox, SyncScheduler } from "@nf/core";
import { sendJson } from "./serve-http.ts";
import { pageMayWrite } from "./serve-write.ts";
import type { Cli } from "../context.ts";
import type { WriteGuard } from "./serve-write.ts";

const SYNC_PATH = "/api/sync";

export interface SyncActionContext {
  readonly cli: Cli["Service"];
  readonly scheduler: SyncScheduler;
  readonly outbox: CoordinatorOutbox;
}

/**
 * One telemetry sync on the served page's request. It joins a pass the schedule is already
 * running, answers a skip as a normal result and a failure with its message, so the tab can show
 * the reason instead of nothing having happened. Undelivered messages are tried again beside it,
 * without holding the answer: the board shows what became of them.
 */
async function serveSync(
  context: SyncActionContext,
  guard: WriteGuard,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (!pageMayWrite(guard, req)) {
    return sendJson(req, res, 403, { error: "the sync comes from this board's own page" });
  }
  void Effect.runPromise(context.outbox.retryNow);
  const outcome = await Effect.runPromise(context.scheduler.request);
  if (outcome.kind === "failed") return sendJson(req, res, 500, { error: outcome.message });
  sendJson(req, res, 200, outcome);
}

export { SYNC_PATH, serveSync };
