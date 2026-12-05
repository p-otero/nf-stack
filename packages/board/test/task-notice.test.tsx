import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { TaskNotice } from "../src/lib/agent-task-types";
import { registerDom, unregisterDom } from "./dom";

setDefaultTimeout(15_000);

const screen = registerDom("http://127.0.0.1:4646/?project=NF");
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TaskNotice: TaskNoticeView } = await import("../src/components/nf/task-notice");
afterAll(unregisterDom);

const notice = (over: Partial<TaskNotice>): TaskNotice => ({
  id: "notice-1",
  state: "sent",
  delivery: "started",
  reason: null,
  ...over,
});

const channel = {
  channel: { actions: "/api/tasks", token: "board-token-123" },
  onDecided: () => {},
};

async function mount(shown: TaskNotice, live: typeof channel | null = channel) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = (next: TaskNotice) =>
    act(async () =>
      root.render(
        createElement(TaskNoticeView, {
          taskId: "NF-001",
          notice: next,
          live: live ?? undefined,
          variant: "line" as const,
        }),
      ),
    );
  await render(shown);
  const line = () => container.querySelector("[data-slot=nf-task-notice] p")?.textContent ?? "";
  const text = () => container.textContent ?? "";
  const button = () =>
    [...container.querySelectorAll("button")].find((element) =>
      (element.textContent ?? "").includes("Notify again"),
    );
  return {
    line,
    text,
    button,
    render,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

describe("the task's notice state", () => {
  test("a delivered notice reads how T3 took it", async () => {
    const started = await mount(notice({ state: "sent", delivery: "started" }));
    expect(started.text()).toBe("Coordinator notified");
    expect(started.button()).toBeUndefined();
    await started.unmount();

    const queued = await mount(notice({ state: "sent", delivery: "queued" }));
    expect(queued.text()).toBe("Coordinator notified (queued after its current turn)");
    await queued.unmount();
  });

  test("a notice on its way reads as notifying", async () => {
    for (const state of ["pending", "sending"] as const) {
      const view = await mount(notice({ state, delivery: null }));
      expect(view.text()).toBe("Notifying coordinator…");
      expect(view.button()).toBeUndefined();
      await view.unmount();
    }
  });

  test("a notice that did not arrive carries its reason and can be sent again", async () => {
    const failed = await mount(
      notice({ state: "failed", delivery: null, reason: "T3 Code is not running" }),
    );
    expect(failed.line()).toBe("Not notified: T3 Code is not running");
    expect(failed.button()).toBeTruthy();
    await failed.unmount();

    const expired = await mount(notice({ state: "expired", delivery: null }));
    expect(expired.line()).toBe("Not notified: it was not delivered within 24 hours");
    expect(expired.button()).toBeTruthy();
    await expired.unmount();
  });

  test("no coordinator names the command that registers one", async () => {
    const view = await mount(notice({ state: "no_coordinator", delivery: null }));
    expect(view.line()).toBe("Not notified: no coordinator registered — run `nf coordinator register`");
    expect(view.button()).toBeUndefined();
    await view.unmount();
  });

  test("a snapshot shows the state without a button that could write", async () => {
    const view = await mount(
      notice({ state: "failed", delivery: null, reason: "thread not found" }),
      null,
    );
    expect(view.line()).toBe("Not notified: thread not found");
    expect(view.button()).toBeUndefined();
    await view.unmount();
  });

  test("Notify again posts to the retry route and waits as notifying", async () => {
    const requests: { url: string; init: RequestInit | undefined }[] = [];
    let answer: (() => void) | undefined;
    const fetch = globalThis.fetch;
    globalThis.fetch = ((url: string, init: RequestInit) => {
      requests.push({ url, init });
      return new Promise((resolve) => {
        answer = () => resolve({ ok: true, status: 200, json: async () => ({}) } as Response);
      });
    }) as typeof globalThis.fetch;
    try {
      const view = await mount(
        notice({ state: "failed", delivery: null, reason: "T3 Code is not running" }),
      );
      await act(async () => view.button()?.click());
      expect(requests).toHaveLength(1);
      expect(requests[0]?.url).toBe("/api/tasks/NF-001/notices/notice-1/retry");
      expect(requests[0]?.init?.method).toBe("POST");
      expect(requests[0]?.init?.headers).toEqual({
        "Content-Type": "application/json",
        "X-NF-Board-Token": "board-token-123",
      });
      expect(view.line()).toBe("Notifying coordinator…");
      expect(view.button()?.getAttribute("aria-busy")).toBe("true");
      await act(async () => answer?.());
      await view.unmount();
    } finally {
      globalThis.fetch = fetch;
    }
  });

  test("a refused retry shows the server's message", async () => {
    const fetch = globalThis.fetch;
    globalThis.fetch = (async () => ({
      ok: false,
      status: 409,
      json: async () => ({
        error: "notice notice-1 is sent; only a failed or expired notice is sent again",
      }),
    })) as unknown as typeof globalThis.fetch;
    try {
      const view = await mount(
        notice({ state: "failed", delivery: null, reason: "T3 Code is not running" }),
      );
      await act(async () => view.button()?.click());
      expect(screen.getByRole("alert").textContent).toBe(
        "notice notice-1 is sent; only a failed or expired notice is sent again",
      );
      expect(view.text()).toContain("Not notified: T3 Code is not running");
      await view.unmount();
    } finally {
      globalThis.fetch = fetch;
    }
  });
});
