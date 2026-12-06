import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AgentRef } from "@nf/contracts";
import type { Attempt, RouteBlock } from "@nf/contracts";
import { canonicalModelId } from "../domain/usage.ts";

export interface RouteRef {
  readonly provider: string;
  readonly model: string;
}

/** One attempt's span and every route it was configured with, executed on, or fell back to. */
export interface AttemptSpan {
  readonly started_at: string;
  readonly ended_at: string | null;
  readonly routes: readonly RouteRef[];
}

export interface WallTime {
  readonly wall_ms: number | null;
  readonly blocked_on_route_ms: number | null;
  readonly wall_ms_excluding_blocks: number | null;
}

export const UNKNOWN_WALL_TIME: WallTime = {
  wall_ms: null,
  blocked_on_route_ms: null,
  wall_ms_excluding_blocks: null,
};

const Fallback = Schema.Struct({ agent: AgentRef });
const decodeFallback = Schema.decodeUnknownOption(Fallback);
const decodeFallbacks = Schema.decodeUnknownOption(Schema.Array(Schema.Unknown));

/** The routes a fallback list names; a malformed entry is left out, as the board leaves it out. */
export function fallbackRoutes(fallbacks: unknown): RouteRef[] {
  if (!Array.isArray(fallbacks)) return [];
  const routes: RouteRef[] = [];
  for (const entry of Option.getOrElse(decodeFallbacks(fallbacks), () => []))
    Option.match(decodeFallback(entry), {
      onNone: () => undefined,
      onSome: (fallback) => routes.push(fallback.agent),
    });
  return routes;
}

function distinct(routes: readonly RouteRef[]): RouteRef[] {
  const seen = new Set<string>();
  return routes.filter((route) => {
    const key = `${route.provider}\u0000${route.model}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** An attempt as wall time sees it: its span and the routes it used or resolved to. */
export function attemptWindow(attempt: Attempt): AttemptSpan {
  const routes: RouteRef[] = [...fallbackRoutes(attempt.fallbacks)];
  if (attempt.provider_instance_id !== null) {
    if (attempt.model !== null)
      routes.push({ provider: attempt.provider_instance_id, model: attempt.model });
    if (attempt.executed_model !== null)
      routes.push({ provider: attempt.provider_instance_id, model: attempt.executed_model });
  }
  return {
    started_at: attempt.started_at,
    ended_at: attempt.ended_at,
    routes: distinct(routes),
  };
}

function overlaps(intervals: readonly (readonly [number, number])[]): number {
  const sorted = intervals.toSorted((a, b) => a[0] - b[0]);
  let total = 0;
  let openFrom: number | null = null;
  let openTo = 0;
  for (const [from, to] of sorted) {
    if (openFrom === null) {
      openFrom = from;
      openTo = to;
      continue;
    }
    if (from <= openTo) {
      openTo = Math.max(openTo, to);
      continue;
    }
    total += openTo - openFrom;
    openFrom = from;
    openTo = to;
  }
  return openFrom === null ? 0 : total + (openTo - openFrom);
}

function blockedIntervals(
  window: { readonly from: number; readonly to: number },
  routes: readonly RouteRef[],
  blocks: readonly RouteBlock[],
): (readonly [number, number])[] {
  if (routes.length === 0) return [];
  const known = new Set<string>([
    ...routes.map((route) => route.model),
    ...blocks.map((block) => block.model),
  ]);
  const routeKeys = new Set(
    routes.map((route) => `${route.provider}\u0000${canonicalModelId(route.model, known)}`),
  );
  const intervals: (readonly [number, number])[] = [];
  for (const block of blocks) {
    const key = `${block.provider_instance_id}\u0000${canonicalModelId(block.model, known)}`;
    if (!routeKeys.has(key)) continue;
    const from = Date.parse(block.blocked_at);
    const to = block.ends_at === null ? window.to : Date.parse(block.ends_at);
    if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
    const overlapFrom = Math.max(window.from, from);
    const overlapTo = Math.min(window.to, to);
    if (overlapTo > overlapFrom) intervals.push([overlapFrom, overlapTo]);
  }
  return intervals;
}

/**
 * A task's wall time runs from its first attempt's start to its acceptance, or to its last end
 * (a live attempt counts to now). Blocked time is the union of matching route-block periods clipped
 * to that window; a task with an attempt on an unknown route has unknown blocked time, never zero.
 */
export function taskWallTime(input: {
  readonly attempts: readonly AttemptSpan[];
  readonly acceptedAt: string | null;
  readonly blocks: readonly RouteBlock[];
  readonly nowMs: number;
}): WallTime {
  const spans = input.attempts
    .map((attempt) => ({
      start: Date.parse(attempt.started_at),
      end: attempt.ended_at === null ? input.nowMs : Date.parse(attempt.ended_at),
      routes: attempt.routes,
    }))
    .filter((span) => Number.isFinite(span.start) && Number.isFinite(span.end));
  if (spans.length === 0) return UNKNOWN_WALL_TIME;
  const from = Math.min(...spans.map((span) => span.start));
  const accepted = input.acceptedAt === null ? Number.NaN : Date.parse(input.acceptedAt);
  const lastEnd = Math.max(...spans.map((span) => span.end));
  const to = Math.max(lastEnd, Number.isFinite(accepted) ? accepted : lastEnd);
  if (to < from) return UNKNOWN_WALL_TIME;
  if (spans.some((span) => span.routes.length === 0)) {
    return { wall_ms: to - from, blocked_on_route_ms: null, wall_ms_excluding_blocks: null };
  }
  const routes = distinct(spans.flatMap((span) => span.routes));
  const blocked = overlaps(blockedIntervals({ from, to }, routes, input.blocks));
  return {
    wall_ms: to - from,
    blocked_on_route_ms: blocked,
    wall_ms_excluding_blocks: to - from - blocked,
  };
}
