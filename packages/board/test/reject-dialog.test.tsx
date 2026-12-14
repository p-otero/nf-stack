import { afterAll, afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { registerDom, unregisterDom } from "./dom";

setDefaultTimeout(15_000);

const screen = registerDom("http://127.0.0.1:4646/?project=SS");
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const { act, createElement } = await import("react");
const { fireEvent } = await import("@testing-library/react");
const { render, warmUp } = await import("./render");
const { RejectDialog } = await import("../src/components/nf/reject-dialog");

const fetched = spyOn(globalThis, "fetch");

afterEach(() => fetched.mockReset());
afterAll(async () => {
  fetched.mockRestore();
  await unregisterDom();
});

const element = createElement(RejectDialog, {
  taskId: "SS-001",
  live: {
    channel: { actions: "/api/tasks", token: "board-token-123" },
    onDecided: () => {},
  },
});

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

  test("closes but does not offer to fill the window", async () => {
    const { unmount } = await open();
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Maximize" })).toBeNull();
    await unmount();
  });
});
