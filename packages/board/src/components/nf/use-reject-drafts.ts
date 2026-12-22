import { useCallback, useState } from "react";

const STORAGE_KEY = "nf-board.reject-drafts";

type RejectDrafts = Readonly<Record<string, string>>;

function readStored(): RejectDrafts {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (typeof parsed !== "object" || parsed === null) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => {
        const [, comment] = entry;
        return typeof comment === "string";
      }),
    );
  } catch {
    return {};
  }
}

function store(drafts: RejectDrafts): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(drafts));
  } catch {
    // Private windows and blocked storage only lose the reload convenience.
  }
}

/** Rejection comments not sent yet, by task and kept in this browser until sent or cancelled. */
function useRejectDrafts() {
  const [drafts, setDrafts] = useState<RejectDrafts>(readStored);
  const setDraft = useCallback((taskId: string, comment: string) => {
    setDrafts((current) => {
      const { [taskId]: _dropped, ...rest } = current;
      const next = comment.length === 0 ? rest : { ...rest, [taskId]: comment };
      store(next);
      return next;
    });
  }, []);
  return { drafts, setDraft };
}

export { useRejectDrafts };
