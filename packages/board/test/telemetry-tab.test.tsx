import { afterAll, afterEach, describe, expect, mock, setDefaultTimeout, test } from "bun:test";
import { registerDom, unregisterDom } from "./dom";

import type { SyncView, TelemetryView } from "@nf/contracts";

setDefaultTimeout(15_000);

const screen = registerDom("http://127.0.0.1:4646/?project=SS");
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
// The page's own language decides the relative time's words; the suite reads them in English.
document.documentElement.lang = "en";

const { act, createElement } = await import("react");
const { fireEvent } = await import("@testing-library/react");
const { render } = await import("./render");
const { TelemetryTab } = await import("../src/components/nf/telemetry-tab");
const { refreshTelemetry } = await import("../src/board-data");

afterAll(unregisterDom);

const mounted: (() => Promise<void>)[] = [];

const mount = async (element: ReturnType<typeof createElement>) => {
  mounted.push(await render(element));
};

const settle = async (ready: () => boolean) => {
  for (let attempt = 0; attempt < 20 && !ready(); attempt += 1)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
};

afterEach(async () => {
  for (const unmount of mounted.splice(0)) await unmount();
  mock.restore();
});

const view = (groupBy: TelemetryView["groupBy"]): TelemetryView =>
  ({
    groupBy,
    range: { from: "2026-01-01T00:00:00Z", to: "2026-01-01T00:00:00Z" },
    rows: [],
    totals: { tasks: 0 },
  }) as unknown as TelemetryView;

const telemetry = {
  strategy: view("strategy"),
  model: view("model"),
  coordinator: view("coordinator"),
};

const syncView = (over: Partial<SyncView> = {}): SyncView => ({
  lastRunAt: null,
  running: false,
  error: null,
  skipped: null,
  ...over,
});

const tab = (props: {
  sync: SyncView;
  onRefresh?: (() => Promise<void>) | undefined;
}) => createElement(TelemetryTab, { telemetry, ...props });

const refreshButton = () => screen.getByRole("button", { name: "Refresh telemetry" });

describe("Telemetry tab sync", () => {
  test("shows when it last synced and offers a refresh", async () => {
    await mount(
      tab({
        sync: syncView({ lastRunAt: new Date(Date.now() - 120_000).toISOString() }),
        onRefresh: () => Promise.resolve(),
      }),
    );

    expect(screen.getByText(/Last synced/).textContent).toContain("Last synced");
    expect(screen.getByText("2 minutes ago")).toBeDefined();
    expect(refreshButton()).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("says it is syncing while the pass runs and settles once it ends", async () => {
    let finish: (() => void) | undefined;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    await mount(
      tab({ sync: syncView({ lastRunAt: new Date().toISOString() }), onRefresh: () => pending }),
    );

    await act(async () => {
      fireEvent.click(refreshButton());
    });
    expect(screen.getByText(/Syncing…/)).toBeDefined();
    expect(refreshButton().getAttribute("aria-busy")).toBe("true");

    await act(async () => {
      finish?.();
    });
    await settle(() => screen.queryByText(/Syncing…/) === null);
    expect(screen.queryByText(/Syncing…/)).toBeNull();
    expect(screen.getByText(/Last synced/)).toBeDefined();
  });

  test("reports a failed refresh inline with the server's message", async () => {
    await mount(
      tab({
        sync: syncView({ lastRunAt: new Date().toISOString() }),
        onRefresh: () => Promise.reject(new Error("source database not found: demo.sqlite")),
      }),
    );

    await act(async () => {
      fireEvent.click(refreshButton());
    });
    await settle(() => screen.queryByRole("alert") !== null);

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("The telemetry sync failed");
    expect(alert.textContent).toContain("source database not found: demo.sqlite");
    expect(refreshButton().getAttribute("aria-busy")).toBeNull();
  });

  test("shows the schedule's own failure, and a quiet note when it skipped", async () => {
    await mount(tab({ sync: syncView({ error: "the store refused the write" }) }));
    expect(screen.getByRole("alert").textContent).toContain("the store refused the write");
    await mounted.pop()?.();

    await mount(
      tab({
        sync: syncView({ skipped: "no T3 or Pi usage source is readable" }),
        onRefresh: () => Promise.resolve(),
      }),
    );
    expect(screen.getByText("no T3 or Pi usage source is readable")).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("a snapshot shows the last sync and no refresh button", async () => {
    await mount(tab({ sync: syncView({ lastRunAt: new Date().toISOString() }) }));
    expect(screen.getByText(/Last synced/)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Refresh telemetry" })).toBeNull();
  });

  test("a sync nobody ran yet reads as not synced", async () => {
    await mount(tab({ sync: syncView(), onRefresh: () => Promise.resolve() }));
    expect(screen.getByText("Not synced yet")).toBeDefined();
  });
});

describe("refreshTelemetry", () => {
  test("posts to the sync route with the server's token and reports its refusal", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const reply = (status: number, body: unknown) => {
      Object.assign(globalThis, {
        fetch: (url: string, init: RequestInit) => {
          calls.push({ url, init });
          return Promise.resolve(new Response(JSON.stringify(body), { status }));
        },
      });
    };

    reply(200, { kind: "ok" });
    await refreshTelemetry({ api: "/api/board", token: "token-1" });
    expect(calls[0]?.url).toBe("/api/sync");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(calls[0]?.init?.headers).toEqual({ "X-NF-Board-Token": "token-1" });

    reply(500, { error: "source database not found: demo.sqlite" });
    await expect(refreshTelemetry({ api: "/api/board", token: "token-1" })).rejects.toThrow(
      "source database not found: demo.sqlite",
    );
  });
});
