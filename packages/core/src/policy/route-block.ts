import * as Effect from "effect/Effect";
import { ATTEMPT_STATUS, ROUTE_BLOCK_REASON, ROUTE_BLOCK_SOURCE } from "@nf/contracts";
import type { Attempt, RouteBlock } from "@nf/contracts";
import { isQuotaFailure, parseQuotaReset } from "../domain/quota-reset.ts";
import { ulid } from "../domain/ids.ts";
import { blockRoute } from "../persistence/policy.persistence.ts";
import { loadPolicy } from "./policy-file.ts";

export const DEFAULT_QUOTA_BLOCK_MINUTES = 60;

/** A policy that cannot be read must not stop the route from being blocked: use the default. */
const quotaBlockMinutes = Effect.fnUntraced(function* (home: string) {
  const policy = yield* loadPolicy(home).pipe(
    Effect.catchTags({ NfError: () => Effect.succeed(null) }),
  );
  return policy?.recovery.quota_block_minutes ?? DEFAULT_QUOTA_BLOCK_MINUTES;
});

/**
 * Block the route an attempt ran on when it failed on quota. A readable provider reset becomes the
 * block's end; otherwise the policy fallback (`recovery.quota_block_minutes`, default 60) does.
 */
export const autoBlockQuotaRoute = Effect.fn("Policy.autoBlockQuotaRoute")(function* (input: {
  home: string;
  machine: string;
  attempt: Attempt;
  failureClass: string | null;
  failureDetail: string | null;
  now: Date;
}) {
  const { attempt, now } = input;
  const provider = attempt.provider_instance_id;
  const model = attempt.model;
  if (attempt.status !== ATTEMPT_STATUS.FAILED || provider === null || model === null) return null;
  if (!isQuotaFailure(input.failureClass, input.failureDetail)) return null;
  const parsed = parseQuotaReset({
    providerInstanceId: provider,
    model,
    detail: input.failureDetail,
    now,
  });
  const nowMs = now.getTime();
  const resetMs = parsed === null ? Number.NaN : Date.parse(parsed.reset_at);
  const endsAt =
    Number.isFinite(resetMs) && resetMs > nowMs
      ? (parsed?.reset_at ?? null)
      : new Date(nowMs + (yield* quotaBlockMinutes(input.home)) * 60_000).toISOString();
  const block: RouteBlock = {
    provider_instance_id: provider,
    model,
    reason: ROUTE_BLOCK_REASON.QUOTA,
    source: ROUTE_BLOCK_SOURCE.AUTO,
    attempt: attempt.key,
    reset_at: parsed?.reset_at ?? null,
    ends_at: endsAt,
    evidence: input.failureDetail,
    blocked_at: now.toISOString(),
  };
  return yield* blockRoute({
    id: ulid(nowMs),
    machine: input.machine,
    block,
    attemptId: attempt.id,
    at: now.toISOString(),
  });
});
