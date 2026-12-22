import { afterAll, afterEach, describe, expect, mock, setDefaultTimeout, spyOn, test } from "bun:test";
import type { TaskView } from "@/lib/agent-task-types";
import { registerDom, unregisterDom } from "./dom";

setDefaultTimeout(15_000);

const screen = registerDom("http://127.0.0.1:4646/?project=SS");
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const { Fragment, act, createElement } = await import("react");
const { fireEvent } = await import("@testing-library/react");
const { render, warmUp } = await import("./render");
const { ReviewActions } = await import("../src/components/nf/review-actions");
const { useReviewDesk } = await import("../src/components/nf/use-review-desk");

const fetched = spyOn(globalThis, "fetch");

afterEach(() => {
  fetched.mockReset();
  onDecided.mockReset();
  onOpenTask.mockReset();
  localStorage.clear();
});
afterAll(async () => {
  fetched.mockRestore();
  await unregisterDom();
});

const onDecided = mock();
const onOpenTask = mock();
const live = { channel: { actions: "/api/tasks", token: "board-token-123" }, onDecided };

const task: TaskView = {
  id: "SS-001",
  title: "The totals row",
  status: "review",
  dependsOn: [],
  acceptance: [],
  attempts: [
    { id: "SS-001-A1", kind: "implementation", status: "succeeded", commits: ["c1", "c2"] },
    { id: "SS-001-A2", kind: "review", status: "succeeded" },
  ].map((attempt) =>
    Object.assign(attempt, {
      configured: { provider: "pi", model: "gpt-x" },
      contextMode: "fresh",
      startedAt: "2026-11-19T21:00:00Z",
      liveness: "finished",
    }),
  ) as TaskView["attempts"],
  updatedAt: "2026-11-19T21:39:00Z",
};
const shown = { attempt: "SS-001-A2", commit: "c2", updatedAt: task.updatedAt };

function Desk() {
  const { desk, dialogs } = useReviewDesk(live, onOpenTask);
  return createElement(
    Fragment,
    null,
    createElement(ReviewActions, { task, live: desk }),
    dialogs,
  );
}

const element = createElement(Desk);

const changedAnswer = () =>
  fetched.mockResolvedValue(
    Response.json({ error: "SS-001 changed", code: "task_changed" }, { status: 409 }),
  );

const sentBody = (): unknown => {
  const body = fetched.mock.calls[0]?.[1]?.body;
  return typeof body === "string" ? JSON.parse(body) : null;
};

await warmUp(element);

const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

const write = (comment: HTMLElement, value: string) =>
  act(async () => {
    fireEvent.change(comment, { target: { value } });
  });

const open = async () => {
  const unmount = await render(element);
  await press("Reject SS-001");
  return { unmount, comment: screen.getByRole("textbox", { name: "Comment" }) };
};

const describedBy = (control: HTMLElement) =>
  (control.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");

const send = () => press("Send back to working");

describe("reject dialog", () => {
  test("says that the comment is missing, and stops saying it once there is one", async () => {
    const { unmount, comment } = await open();
    expect(screen.queryByRole("alert")).toBeNull();

    await send();
    expect(screen.getByRole("alert").textContent).toContain("A comment is required");
    expect(comment.getAttribute("aria-invalid")).toBe("true");
    expect(describedBy(comment)).toContain("A comment is required");
    expect(fetched).not.toHaveBeenCalled();

    await write(comment, "The total is cut off");
    expect(screen.queryByRole("alert")).toBeNull();
    await unmount();
  });

  test("shows why the server refused, and keeps the comment", async () => {
    fetched.mockResolvedValue(
      Response.json({ error: "SS-001 is no longer in review" }, { status: 409 }),
    );
    const { unmount, comment } = await open();
    await write(comment, "The total is cut off");
    await send();

    expect(screen.getByRole("alert").textContent).toBe("SS-001 is no longer in review");
    expect(describedBy(comment)).toContain("SS-001 is no longer in review");
    expect(comment).toHaveProperty("value", "The total is cut off");
    await unmount();
  });

  test("a task that changed keeps the comment, says so and refetches the board", async () => {
    changedAnswer();
    const { unmount, comment } = await open();
    await write(comment, "The total is cut off");
    await send();

    expect(sentBody()).toEqual({ shown, comment: "The total is cut off" });
    const dialog = screen.getByRole("dialog", { name: "SS-001 changed" });
    expect(dialog.textContent).toContain("nothing was rejected");
    expect(dialog.textContent).toContain("The total is cut off");
    expect(onDecided).toHaveBeenCalledTimes(1);

    await press("Open SS-001");
    expect(onOpenTask).toHaveBeenCalledWith("SS-001");
    await unmount();

    const again = await open();
    expect(again.comment).toHaveProperty("value", "The total is cut off");
    await press("Cancel");
    await again.unmount();
    const cancelled = await open();
    expect(cancelled.comment).toHaveProperty("value", "");
    await cancelled.unmount();
  });

  test("an approval of a task that changed says that nothing was approved", async () => {
    changedAnswer();
    const unmount = await render(element);
    await press("Approve SS-001");
    expect(sentBody()).toEqual({ shown });
    const dialog = screen.getByRole("dialog", { name: "SS-001 changed" });
    expect(dialog.textContent).toContain("nothing was approved");
    expect(onDecided).toHaveBeenCalledTimes(1);
    await unmount();
  });

  test("closes but does not offer to fill the window", async () => {
    const { unmount } = await open();
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Maximize" })).toBeNull();
    await unmount();
  });
});
