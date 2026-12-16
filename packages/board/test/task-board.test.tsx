import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { TaskNoticeView } from "@nf/contracts";
import { registerDom, unregisterDom } from "./dom";

setDefaultTimeout(15_000);

const screen = registerDom("http://127.0.0.1:4646/?project=SS");
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const { act, createElement } = await import("react");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { fireEvent, within } = await import("@testing-library/react");
const { render, warmUp } = await import("./render");
const { TaskBoard } = await import("../src/components/nf/task-board");

afterAll(unregisterDom);

const notice: TaskNoticeView = {
  id: "notice-1",
  state: "failed",
  delivery: null,
  reason: "the coordinator's thread is archived",
};

const task = {
  id: "SS-001",
  title: "Back off webhook retries exponentially",
  status: "working" as const,
  dependsOn: [],
  acceptance: [],
  attempts: [],
  updatedAt: "2026-11-19T21:39:00Z",
  notice,
};

const board = createElement(
  QueryClientProvider,
  { client: new QueryClient() },
  createElement(TaskBoard, {
    tasks: [task],
    stages: [],
    view: "board",
    filters: {},
    onViewChange: () => {},
    onFiltersChange: () => {},
    generatedAt: "2026-11-19T22:00:00Z",
    timeZone: "UTC",
    live: false,
  }),
);

const NOT_NOTIFIED = "Not notified: the coordinator's thread is archived";

await warmUp(board);

describe("task board", () => {
  test("a card shows its notice, and pressing it opens the task with the same notice", async () => {
    const unmount = await render(board);
    expect(screen.getByText(NOT_NOTIFIED)).toBeTruthy();
    expect(document.querySelector('[data-task-detail="dialog"]')).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Back off webhook retries/ }));
    });
    const dialog = document.querySelector<HTMLElement>('[data-task-detail="dialog"]');
    if (dialog === null) throw new Error("the press opened no dialog");
    expect(within(dialog).getByText(NOT_NOTIFIED)).toBeTruthy();
    await unmount();
  });
});
