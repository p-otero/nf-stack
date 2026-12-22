import { useCallback, useState } from "react";

import type { Draft, Drafts } from "@/components/nf/inbox/inbox-model";

const STORAGE_KEY = "nf-board.inbox-drafts";

const isDraft = (value: unknown): value is Draft =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { text?: unknown }).text === "string";

/** Unsent answers kept in this browser, so a reload loses none; another device has its own. */
function readStored(): Drafts {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (typeof parsed !== "object" || parsed === null) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([, value]) => isDraft(value)));
  } catch {
    return {};
  }
}

function store(drafts: Drafts): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(drafts));
  } catch {
    // Private windows and blocked storage only lose the reload convenience.
  }
}

function useDrafts() {
  const [drafts, setDrafts] = useState<Drafts>(readStored);
  const update = useCallback((change: (current: Drafts) => Drafts) => {
    setDrafts((current) => {
      const next = change(current);
      store(next);
      return next;
    });
  }, []);
  const setDraft = useCallback(
    (question: string, draft: Draft | undefined) =>
      update((current) => {
        const { [question]: _dropped, ...rest } = current;
        return draft === undefined ? rest : { ...rest, [question]: draft };
      }),
    [update],
  );
  const clear = useCallback(
    (questions: readonly string[]) =>
      update((current) =>
        Object.fromEntries(Object.entries(current).filter(([id]) => !questions.includes(id))),
      ),
    [update],
  );
  return { drafts, setDraft, clear };
}

export { useDrafts };
