import { useSyncExternalStore } from "react";

const subscribe = (notify: () => void): (() => void) => {
  window.addEventListener("resize", notify);
  return () => window.removeEventListener("resize", notify);
};

/**
 * The window's height in pixels. T3's preview refuses a page with any viewport-height unit in it, and
 * the Shell needs a height for its sticky sidebar, so the board measures it instead.
 */
const useViewportHeight = (): number => useSyncExternalStore(subscribe, () => window.innerHeight);

export { useViewportHeight };
