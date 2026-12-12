import * as Effect from "effect/Effect";
import {
  ATTEMPT_STATUS,
  NfError,
  ROUTE_BLOCK_REASON,
  ROUTE_BLOCK_SOURCE,
  ROUTE_PROBE_RESULT,
  routeKey,
} from "@nf/contracts";
import type { Attempt, RouteBlock, RouteBlockReason, RouteProbe } from "@nf/contracts";
import { isQuotaFailure, parseQuotaReset } from "../domain/quota-reset.ts";
import { ulid } from "../domain/ids.ts";
import { activeBlock } from "../domain/policy.ts";
import {
  blockRoute,
  insertRouteProbe,
  listActiveRouteBlocks,
  removeRouteBlock,
  setRouteBlockProbeAfter,
} from "../persistence/policy.persistence.ts";
import { loadPolicy } from "./policy-file.ts";

export const DEFAULT_QUOTA_BLOCK_MINUTES = 60;
export const DEFAULT_QUOTA_PROBE_MINUTES = 45;

/** A policy that cannot be read must not stop the route from being blocked: use the defaults. */
const recoveryMinutes = Effect.fnUntraced(function* (home: string) {
  const policy = yield* loadPolicy(home).pipe(
    Effect.catchTags({ NfError: () => Effect.succeed(null) }),
  );
  return {
    block: policy?.recovery.quota_block_minutes ?? DEFAULT_QUOTA_BLOCK_MINUTES,
    probe: policy?.recovery.quota_probe_minutes ?? DEFAULT_QUOTA_PROBE_MINUTES,
  };
});

/** The first probe window: the policy interval, but never before a provider reset that is later. */
function probeWindow(earliestMs: number, resetAt: string | null): string {
  const resetMs = resetAt === null ? Number.NaN : Date.parse(resetAt);
  return new Date(
    Number.isFinite(resetMs) && resetMs > earliestMs ? resetMs : earliestMs,
  ).toISOString();
}

/** When a quota block's first probe window opens; another reason is never probed. */
export const quotaProbeAfter = Effect.fn("Policy.quotaProbeAfter")(function* (input: {
  home: string;
  reason: RouteBlockReason;
  blockedAt: string;
  resetAt: string | null;
}) {
  if (input.reason !== ROUTE_BLOCK_REASON.QUOTA) return null;
  const { probe } = yield* recoveryMinutes(input.home);
  return probeWindow(Date.parse(input.blockedAt) + probe * 60_000, input.resetAt);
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
  const minutes = yield* recoveryMinutes(input.home);
  const resetAt = Number.isFinite(resetMs) && resetMs > nowMs ? (parsed?.reset_at ?? null) : null;
  const endsAt = resetAt ?? new Date(nowMs + minutes.block * 60_000).toISOString();
  const block: RouteBlock = {
    provider_instance_id: provider,
    model,
    reason: ROUTE_BLOCK_REASON.QUOTA,
    source: ROUTE_BLOCK_SOURCE.AUTO,
    attempt: attempt.key,
    reset_at: parsed?.reset_at ?? null,
    ends_at: endsAt,
    probe_after: probeWindow(nowMs + minutes.probe * 60_000, resetAt),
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

export interface RouteProbeReport extends RouteProbe {
  unblocked: boolean;
  /** The block's next window; null once the probe ended it. */
  probe_after: string | null;
}

/**
 * Record a probe of a quota-blocked route without starting an attempt. `ok` ends the block; `fail`
 * opens the next window one probe interval later (`recovery.quota_probe_minutes`, default 45).
 */
export const probeRoute = Effect.fn("Policy.probeRoute")(function* (input: {
  home: string;
  machine: string;
  provider: string;
  model: string;
  result: RouteProbe["result"];
  note: string | null;
  now: Date;
}) {
  const at = input.now.toISOString();
  const route = routeKey(input.provider, input.model);
  const blocks = yield* listActiveRouteBlocks(at);
  const block = activeBlock(blocks, input.provider, input.model, input.now.getTime());
  if (block === null)
    return yield* new NfError({
      code: "no_route_block",
      message: `no active block on ${route}; only a blocked route can be probed`,
    });
  if (block.reason !== ROUTE_BLOCK_REASON.QUOTA)
    return yield* new NfError({
      code: "not_quota_block",
      message: `${route} is blocked as ${block.reason}, not quota; only a quota block can be probed`,
    });
  const unblocked = input.result === ROUTE_PROBE_RESULT.OK;
  const probeAfter = unblocked
    ? null
    : yield* quotaProbeAfter({
        home: input.home,
        reason: block.reason,
        blockedAt: at,
        resetAt: block.reset_at,
      });
  const probe: RouteProbe = {
    provider_instance_id: input.provider,
    model: input.model,
    result: input.result,
    note: input.note,
    probed_at: at,
  };
  yield* insertRouteProbe({ id: ulid(input.now.getTime()), machine: input.machine, probe });
  if (unblocked) yield* removeRouteBlock(input.provider, input.model, at);
  else yield* setRouteBlockProbeAfter(input.provider, input.model, probeAfter, at);
  return { ...probe, unblocked, probe_after: probeAfter } satisfies RouteProbeReport;
});
