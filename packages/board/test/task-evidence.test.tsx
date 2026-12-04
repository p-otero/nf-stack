import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { TaskView } from "../src/lib/agent-task-types";
import { registerDom, unregisterDom } from "./dom";

setDefaultTimeout(15_000);

registerDom("http://127.0.0.1:4646/?project=NF");
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const { act, createElement } = await import("react");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { warmUp } = await import("./render");
const { NfTaskDetailDialog } = await import("../src/components/nf/task-detail-dialog");
const { TaskEvidence } = await import("../src/components/nf/task-evidence");
afterAll(unregisterDom);

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=";

const attempt = (id: string, startedAt: string) => ({
  id,
  kind: "implementation",
  status: "succeeded" as const,
  configured: { provider: "pi", model: "openai-codex/gpt-6.1-sol" },
  startedAt,
  endedAt: startedAt,
  liveness: "finished" as const,
});

const task: TaskView = {
  id: "NF-001",
  title: "Retry a failed payment capture",
  status: "working",
  dependsOn: [],
  acceptance: [{ text: "The retry dialog recovers", result: "pass" }],
  attempts: [
    attempt("NF-001-A1", "2026-11-19T20:00:00Z"),
    attempt("NF-001-A2", "2026-11-19T21:00:00Z"),
    attempt("NF-001-A3", "2026-11-19T21:30:00Z"),
  ],
  attachments: [
    {
      id: "first-light",
      attempt: "NF-001-A1",
      name: "retry-dialog",
      kind: "image",
      src: PNG,
      alt: "retry-dialog",
    },
    {
      id: "second-light",
      attempt: "NF-001-A2",
      name: "retry-dialog",
      kind: "image",
      src: PNG,
      alt: "retry-dialog",
    },
    {
      id: "second-empty",
      attempt: "NF-001-A2",
      name: "retry-empty",
      kind: "image",
      src: PNG,
      alt: "retry-empty",
    },
  ],
  updatedAt: "2026-11-19T21:39:00Z",
};

const dialog = createElement(
  QueryClientProvider,
  { client: new QueryClient() },
  createElement(NfTaskDetailDialog, {
    task,
    live: false,
    now: "2026-11-19T22:00:00Z",
    onClose: () => undefined,
    renderAttachments: (shown: TaskView) => createElement(TaskEvidence, { task: shown }),
  }),
);

const mount = async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(container);
  await act(async () => root.render(dialog));
  return {
    groups: () => [...document.querySelectorAll<HTMLElement>('[data-slot="nf-attachment-group"]')],
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
};

await warmUp(dialog);

describe("task dialog attachments", () => {
  test("shows the latest attempt with attachments and collapses the earlier ones", async () => {
    const view = await mount();
    const groups = view.groups();
    expect(groups.map((group) => group.dataset["attempt"])).toEqual(["NF-001-A2", "NF-001-A1"]);

    const latest = groups[0];
    expect(latest?.textContent).toContain("NF-001-A2");
    expect(latest?.querySelectorAll('[data-slot="attachment-thumb"]')).toHaveLength(2);

    const earlier = groups[1];
    const trigger = earlier?.querySelector<HTMLButtonElement>("button");
    const panel = () =>
      document.getElementById(trigger?.getAttribute("aria-controls") ?? "");
    expect(trigger?.getAttribute("aria-expanded")).toBe("false");
    expect(trigger?.textContent).toContain("NF-001-A1 · 1 attachment");
    expect(panel()).toBeNull();

    await act(async () => {
      trigger?.click();
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(trigger?.getAttribute("aria-expanded")).toBe("true");
    expect(panel()?.hidden).toBe(false);
    expect(panel()?.querySelectorAll('[data-slot="attachment-thumb"]')).toHaveLength(1);
    await view.unmount();
  });
});
