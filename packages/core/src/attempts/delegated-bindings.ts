import { MECHANISM } from "@nf/contracts";
import type { Attempt } from "@nf/contracts";
import type { DelegatedThread } from "../sources/t3-liveness.ts";

export interface Dispatch {
  attempt: string;
  client_request_id: string;
  coordinator_thread_id: string | null;
}

/** A `delegate_task` attempt without a thread whose dispatch T3 may have projected. */
export function dispatchOf(attempt: Attempt): Dispatch | null {
  return attempt.thread_id === null &&
    attempt.mechanism === MECHANISM.DELEGATE_TASK &&
    attempt.client_request_id !== null
    ? {
        attempt: attempt.key,
        client_request_id: attempt.client_request_id,
        coordinator_thread_id: attempt.coordinator_thread_id,
      }
    : null;
}

/** The attempt key a brief names as a whole token, e.g. `NF-056-A1` but not `NF-056-A10`. */
function namesAttempt(prompt: string, attemptKey: string): boolean {
  const boundary = /[A-Za-z0-9]/;
  for (let at = prompt.indexOf(attemptKey); at >= 0; at = prompt.indexOf(attemptKey, at + 1)) {
    const before = prompt[at - 1] ?? "";
    const after = prompt[at + attemptKey.length] ?? "";
    if (!boundary.test(before) && !boundary.test(after)) return true;
  }
  return false;
}

/**
 * The thread T3 created for each dispatch: an exact client request id wins, else the one
 * conversation under the attempt's own coordinator whose brief names the attempt key. Anything
 * else stays unbound rather than binding the wrong thread; the caller reports it in flight.
 */
export function delegatedBindings(
  dispatches: readonly Dispatch[],
  exact: ReadonlyMap<string, string>,
  delegations: readonly DelegatedThread[],
  claimed: ReadonlySet<string>,
): Map<string, string> {
  const bindings = new Map<string, string>();
  const taken = new Set(claimed);
  const unresolved: Dispatch[] = [];
  for (const dispatch of dispatches) {
    const threadId = exact.get(dispatch.client_request_id);
    if (threadId !== undefined && !taken.has(threadId)) {
      bindings.set(dispatch.attempt, threadId);
      taken.add(threadId);
    } else {
      unresolved.push(dispatch);
    }
  }
  if (unresolved.length === 0) return bindings;
  const namedByConversation = new Map<string, Set<string>>();
  for (const delegation of delegations) {
    const keys = unresolved.flatMap((dispatch) =>
      dispatch.coordinator_thread_id !== null &&
      delegation.parent_thread_id === dispatch.coordinator_thread_id &&
      namesAttempt(delegation.prompt, dispatch.attempt)
        ? [dispatch.attempt]
        : [],
    );
    if (keys.length === 0) continue;
    const named = namedByConversation.get(delegation.thread_id) ?? new Set<string>();
    for (const key of keys) named.add(key);
    namedByConversation.set(delegation.thread_id, named);
  }
  for (const dispatch of unresolved) {
    const candidates = [...namedByConversation]
      .filter(
        ([threadId, keys]) => keys.size === 1 && keys.has(dispatch.attempt) && !taken.has(threadId),
      )
      .map(([threadId]) => threadId);
    const [only] = candidates;
    if (candidates.length === 1 && only !== undefined) {
      bindings.set(dispatch.attempt, only);
      taken.add(only);
    }
  }
  return bindings;
}
