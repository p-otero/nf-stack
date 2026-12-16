import type { PrimitiveInstance } from "@ui-sdk/core"
import { useSyncExternalStore } from "react"
import { assumeType } from "@/lib/narrow"

/** A primitive handle's state, re-rendering the component that reads it on every change. */
function useInstanceState<State>({ instance }: { instance: PrimitiveInstance; state: State }): State {
  // Workaround: UI SDK types `PrimitiveInstance.get()` as `object`; the handle's `state` names what it holds.
  return assumeType<State>(useSyncExternalStore(instance.subscribe, instance.get, instance.get))
}

export { useInstanceState }
