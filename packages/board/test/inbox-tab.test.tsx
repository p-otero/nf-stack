import { afterAll, afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { InboxView, QuestionView } from "@nf/contracts";
import { registerDom, unregisterDom } from "./dom";

setDefaultTimeout(15_000);

const screen = registerDom("http://127.0.0.1:4646/?project=SH&view=inbox");
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
document.documentElement.lang = "en";

const { act, createElement } = await import("react");
const { fireEvent, within } = await import("@testing-library/react");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { render, warmUp } = await import("./render");
const { InboxTab } = await import("../src/components/nf/inbox/inbox-tab");

afterAll(unregisterDom);

const CHECKOUT = "thread-checkout";
const SHIPPING = "thread-shipping";
const ASKED = "2026-03-02T09:00:00.000Z";

const question = (over: Partial<QuestionView> & Pick<QuestionView, "id" | "key">): QuestionView => ({
  project: "SH",
  thread: CHECKOUT,
  title: "Untitled",
  options: [],
  blocks: [],
  state: "waiting",
  askedAt: ASKED,
  ...over,
});

const guest = question({
  id: "q-guest",
  key: "SH-Q1",
  title: "Can people buy without an account?",
  context: "Most carts are abandoned at the sign-up step.",
  options: [
    { id: "1", label: "Yes, ask only for an email" },
    { id: "2", label: "No, keep accounts" },
  ],
  recommended: "1",
  recommendationReason: "It removes the step people leave at.",
  blocks: [{ id: "SH-004", title: "Guest checkout" }],
});

const carrier = question({
  id: "q-carrier",
  key: "SH-Q2",
  thread: SHIPPING,
  title: "Which carrier handles islands?",
});

const waitingInbox: InboxView = {
  questions: [guest, carrier],
  messages: [],
  coordinators: [
    { thread: CHECKOUT, project: "SH", title: "Checkout coordinator" },
    { thread: SHIPPING, project: "SH", title: "Shipping coordinator" },
  ],
  waiting: { SH: 2 },
};

const projects = [{ prefix: "SH", name: "Seaside Shop" }] as const;
const channel = { api: "/api/board", token: "board-token-123" };

const mounted: (() => Promise<void>)[] = [];

const tab = (inbox: InboxView, client: InstanceType<typeof QueryClient>) =>
  createElement(
    QueryClientProvider,
    { client },
    createElement(InboxTab, {
      inbox,
      project: "SH",
      projects,
      generatedAt: "2026-03-02T10:00:00.000Z",
      api: "/api/board",
      channel,
      onChanged: () => undefined,
    }),
  );

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

await warmUp(tab(waitingInbox, newClient()));

const settle = async (ready: () => boolean) => {
  for (let attempt = 0; attempt < 20 && !ready(); attempt += 1)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
};

const column = (title: string) =>
  document.querySelector<HTMLElement>(`[aria-label="Questions from ${title}"]`);

const nativeFetch = globalThis.fetch;
const posted: unknown[] = [];

const reply = (body: unknown) => {
  Object.assign(globalThis, {
    fetch: (_url: string, init: RequestInit) => {
      posted.push(typeof init.body === "string" ? JSON.parse(init.body) : null);
      return Promise.resolve(Response.json(body));
    },
  });
};

const pickGuestYes = () =>
  within(screen.getByRole("radiogroup", { name: `Answer to ${guest.title}` })).getByRole("radio", {
    name: /Yes, ask only for an email/,
  });

const sendButton = () =>
  [...document.querySelectorAll("button")].find((button) =>
    /^Send( all)?$/.test(button.textContent?.trim() ?? ""),
  );

afterEach(async () => {
  for (const unmount of mounted.splice(0)) await unmount();
  localStorage.clear();
  posted.splice(0);
  Object.assign(globalThis, { fetch: nativeFetch });
});

describe("inbox tab", () => {
  test("groups the questions by the coordinator that asked", async () => {
    mounted.push(await render(tab(waitingInbox, newClient())));
    expect(column("Checkout coordinator")?.textContent).toContain(guest.title);
    expect(column("Checkout coordinator")?.textContent).not.toContain(carrier.title);
    expect(column("Shipping coordinator")?.textContent).toContain(carrier.title);
    expect(column("Checkout coordinator")?.textContent).toContain("Recommended");
    expect(column("Checkout coordinator")?.textContent).toContain(
      "Why: It removes the step people leave at.",
    );
    expect(sendButton()).toBeUndefined();
  });

  test("an answer refused because its question was withdrawn stays readable on its card", async () => {
    const withdrawn: InboxView = {
      ...waitingInbox,
      questions: [
        { ...guest, state: "withdrawn", closeReason: "the owner decided in chat" },
        carrier,
      ],
      waiting: { SH: 1 },
    };
    Object.assign(globalThis, {
      fetch: () =>
        Promise.resolve(
          Response.json(
            {
              error: "SH-Q1 was already withdrawn",
              answers: [
                {
                  question: guest.id,
                  key: guest.key,
                  outcome: "refused",
                  reason: "SH-Q1 was already withdrawn",
                },
              ],
              messages: [],
            },
            { status: 409 },
          ),
        ),
    });
    const client = newClient();
    const container = document.createElement("div");
    document.body.append(container);
    const { createRoot } = await import("react-dom/client");
    const root = createRoot(container);
    mounted.push(async () => {
      await act(async () => root.unmount());
      container.remove();
    });
    await act(async () => root.render(tab(waitingInbox, client)));
    await act(async () => fireEvent.click(pickGuestYes()));
    await act(async () => fireEvent.click(sendButton() as HTMLElement));
    await settle(() => container.textContent?.includes("Not sent:") ?? false);
    expect(container.textContent).toContain("Not sent: SH-Q1 was already withdrawn");

    await act(async () => root.render(tab(withdrawn, client)));
    const closed = document.querySelector("[data-slot=nf-closed]")?.textContent ?? "";
    expect(closed).toContain("No longer needed: the owner decided in chat");
    expect(closed).toContain("Your answer was not sent: Yes, ask only for an email");
  });

  test("sends the ready answers of both coordinators in one press", async () => {
    reply({
        answers: [
          { question: guest.id, key: guest.key, outcome: "answered" },
          { question: carrier.id, key: carrier.key, outcome: "answered" },
        ],
        messages: [
          { id: "m-checkout", thread: CHECKOUT, state: "sent", delivery: "started", reason: null },
          { id: "m-shipping", thread: SHIPPING, state: "sent", delivery: "started", reason: null },
        ],
    });
    const client = newClient();
    mounted.push(await render(tab(waitingInbox, client)));

    await act(async () => fireEvent.click(pickGuestYes()));
    expect(column("Checkout coordinator")?.textContent).toContain(
      "Ready for Checkout coordinator",
    );
    const carrierText = column("Shipping coordinator")?.querySelector("textarea");
    if (carrierText === null || carrierText === undefined) throw new Error("no answer box");
    await act(async () =>
      fireEvent.input(carrierText, { target: { value: "The island ferry carrier" } }),
    );
    const bar = document.querySelector("[data-slot=nf-ready-bar]")?.textContent ?? "";
    expect(bar).toContain("2 answers ready");
    expect(bar).toContain("1 for Checkout coordinator");
    expect(bar).toContain("1 for Shipping coordinator");

    const send = sendButton();
    expect(send?.textContent?.trim()).toBe("Send all");
    await act(async () => fireEvent.click(send as HTMLElement));
    await settle(() => posted.length > 0);
    expect(posted).toEqual([
      {
        answers: [
          { question: guest.id, option: "1" },
          { question: carrier.id, text: "The island ferry carrier" },
        ],
      },
    ]);
  });

  test("shows each coordinator what it was sent once the board refreshes", async () => {
    reply({
      answers: [{ question: guest.id, key: guest.key, outcome: "answered" }],
      messages: [
        { id: "m-checkout", thread: CHECKOUT, state: "sent", delivery: "started", reason: null },
      ],
    });
    const client = newClient();
    const container = document.createElement("div");
    document.body.append(container);
    const { createRoot } = await import("react-dom/client");
    const root = createRoot(container);
    await act(async () => root.render(tab(waitingInbox, client)));
    mounted.push(async () => {
      await act(async () => root.unmount());
      container.remove();
    });
    await act(async () => fireEvent.click(pickGuestYes()));
    await act(async () => fireEvent.click(sendButton() as HTMLElement));
    await settle(() => posted.length > 0);

    const answered: InboxView = {
      ...waitingInbox,
      questions: [
        {
          ...guest,
          state: "answered",
          answer: { option: "1" },
          message: "m-checkout",
          closedAt: "2026-03-02T10:00:05.000Z",
        },
        carrier,
      ],
      messages: [
        {
          id: "m-checkout",
          thread: CHECKOUT,
          state: "sent",
          delivery: "started",
          reason: null,
          createdAt: "2026-03-02T10:00:05.000Z",
        },
      ],
      waiting: { SH: 1 },
    };
    await act(async () => root.render(tab(answered, client)));
    const checkout = column("Checkout coordinator")?.textContent ?? "";
    expect(checkout).toContain("1 answer sent");
    expect(checkout).toContain("Coordinator notified");
    expect(checkout).toContain("Yes, ask only for an email");
    expect(column("Shipping coordinator")?.textContent).toContain(carrier.title);
    expect(sendButton()).toBeUndefined();
  });

  test("says when nothing is waiting", async () => {
    const empty: InboxView = { questions: [], messages: [], coordinators: [], waiting: {} };
    mounted.push(await render(tab(empty, newClient())));
    expect(document.querySelector("[data-slot=nf-inbox-empty]")?.textContent).toContain(
      "Nothing is waiting for you",
    );
  });

  test("a snapshot shows the questions but cannot answer them", async () => {
    mounted.push(
      await render(
        createElement(
          QueryClientProvider,
          { client: newClient() },
          createElement(InboxTab, {
            inbox: waitingInbox,
            project: "SH",
            projects,
            generatedAt: "2026-03-02T10:00:00.000Z",
            api: undefined,
            channel: undefined,
            onChanged: () => undefined,
          }),
        ),
      ),
    );
    expect(column("Checkout coordinator")?.textContent).toContain(guest.title);
    expect(document.querySelector("[data-slot=nf-ready-bar]")).toBeNull();
    expect(column("Shipping coordinator")?.querySelector("textarea")?.readOnly).toBe(true);
  });
});
