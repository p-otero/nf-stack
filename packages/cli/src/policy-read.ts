import * as Effect from "effect/Effect";
import { DEFAULT_DISPATCH_TIMEOUT_MINUTES, loadPolicy } from "@nf/core";

/** The machine policy, or null when this machine has none; a broken one still fails. */
export const machinePolicy = Effect.fn("cli.policy.machine")(function* (home: string) {
  return yield* loadPolicy(home).pipe(
    Effect.catchIf(
      (error) => error.code === "no_policy",
      () => Effect.succeed(null),
    ),
  );
});

/** `recovery.dispatch_timeout_minutes`, or the default when the policy is missing or unreadable. */
export const dispatchTimeoutMinutes = Effect.fn("cli.policy.dispatchTimeout")(function* (
  home: string,
) {
  const policy = yield* loadPolicy(home).pipe(
    Effect.catchTags({ NfError: () => Effect.succeed(null) }),
  );
  return policy?.recovery.dispatch_timeout_minutes ?? DEFAULT_DISPATCH_TIMEOUT_MINUTES;
});
