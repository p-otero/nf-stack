import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { within } from "@testing-library/dom";

const TIMERS = [
  "queueMicrotask",
  "setTimeout",
  "clearTimeout",
  "setInterval",
  "clearInterval",
] as const;

// react-dom keeps the timers it finds when it is first imported, and bun shares that module across
// test files, so it must keep the runtime's own: a happy-dom window's stop when it is unregistered.
export const registerDom = (
  url: string,
  size: { width: number; height: number } = { width: 1440, height: 1000 },
): ReturnType<typeof within> => {
  const native = TIMERS.map((name) => [name, globalThis[name]] as const);
  GlobalRegistrator.register({ url, ...size });
  for (const [name, timer] of native) Object.assign(globalThis, { [name]: timer });
  // @testing-library's `screen` binds to the body of the window that is current when it is first
  // imported and keeps it after that window is unregistered, so each file queries its own body.
  return within(document.body);
};

export const unregisterDom = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  await GlobalRegistrator.unregister();
};
