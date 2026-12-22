import type {
  InboxView,
  QuestionView,
  TaskStage,
  TelemetryView,
  SyncView,
  TaskView,
} from "@nf/contracts";
import type { Writable } from "@/contract";

/** One project the page can switch to, as `nf serve` lists them. */
export type BoardProject = { prefix: string; name: string };

/** What `nf board` embeds: the validated views, the project's stages, the machine's zone and the snapshot time. */
export type BoardData = {
  tasks: Writable<TaskView>[];
  stages: Writable<TaskStage>[];
  telemetry: {
    strategy: Writable<TelemetryView>;
    model: Writable<TelemetryView>;
    coordinator: Writable<TelemetryView>;
  };
  /** The project the views belong to; `null` when they span every project in the store. */
  project: string | null;
  /** When the telemetry last synced, and what the server's schedule is doing. */
  sync: Writable<SyncView>;
  /** The coordinators' questions and the messages that carried their answers. */
  inbox: Writable<InboxView>;
  /** Every project in the store, for the selector. */
  projects: BoardProject[];
  generatedAt: string;
  timeZone: string;
};

/** What `nf serve` embeds instead of a snapshot: where the page reads its data per request. */
export type BoardSource = {
  kind: "live";
  api: string;
  /** Where a review decision is posted, `/api/tasks/<key>/<accept|reject>`. */
  actions: string;
  /** This server's own token; only the page it served writes. */
  token: string;
};

/** A page's data either came with it, or it polls the live API for it. */
export type BoardSession =
  | { kind: "snapshot"; snapshot: BoardData }
  | { kind: "live"; api: string; actions: string; token: string; project: string | null };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isTask = (value: unknown): boolean => isRecord(value) && typeof value["id"] === "string";

const isStage = (value: unknown): boolean =>
  isRecord(value) && typeof value["id"] === "string" && typeof value["label"] === "string";

const isProject = (value: unknown): boolean =>
  isRecord(value) && typeof value["prefix"] === "string" && typeof value["name"] === "string";

const isTelemetryView = (value: unknown): boolean =>
  isRecord(value) && Array.isArray(value["rows"]) && isRecord(value["totals"]);

const isInboxView = (value: unknown): boolean =>
  isRecord(value) &&
  Array.isArray(value["questions"]) &&
  Array.isArray(value["messages"]) &&
  Array.isArray(value["coordinators"]) &&
  isRecord(value["waiting"]);

const isSyncView = (value: unknown): boolean =>
  isRecord(value) &&
  (value["lastRunAt"] === null || typeof value["lastRunAt"] === "string") &&
  typeof value["running"] === "boolean";

/**
 * Only the page envelope is checked: `nf` decoded every view against `@nf/contracts` before
 * writing it, so the browser needs to know the payload is complete, not to re-validate it.
 */
const isBoardData = (value: unknown): value is BoardData =>
  isRecord(value) &&
  Array.isArray(value["tasks"]) &&
  value["tasks"].every(isTask) &&
  Array.isArray(value["stages"]) &&
  value["stages"].every(isStage) &&
  isRecord(value["telemetry"]) &&
  isTelemetryView(value["telemetry"]["strategy"]) &&
  isTelemetryView(value["telemetry"]["model"]) &&
  isTelemetryView(value["telemetry"]["coordinator"]) &&
  isSyncView(value["sync"]) &&
  isInboxView(value["inbox"]) &&
  (value["project"] === null || typeof value["project"] === "string") &&
  Array.isArray(value["projects"]) &&
  value["projects"].every(isProject) &&
  typeof value["generatedAt"] === "string" &&
  typeof value["timeZone"] === "string";

const parseJson = (text: string | undefined): unknown => {
  try {
    return JSON.parse(text ?? "null");
  } catch {
    return null;
  }
};

/** Decode the snapshot `nf` wrote into the page; `null` when it is missing or malformed. */
export const parseBoardData = (text: string | undefined): BoardData | null => {
  const parsed = parseJson(text);
  return isBoardData(parsed) ? parsed : null;
};

/** Decode the live marker `nf serve` wrote into the page; `null` when there is none. */
export const parseBoardSource = (text: string | undefined): BoardSource | null => {
  const parsed = parseJson(text);
  return isRecord(parsed) &&
    parsed["kind"] === "live" &&
    typeof parsed["api"] === "string" &&
    typeof parsed["actions"] === "string" &&
    typeof parsed["token"] === "string"
    ? {
        kind: "live",
        api: parsed["api"],
        actions: parsed["actions"],
        token: parsed["token"],
      }
    : null;
};

/** The project the page was opened for, from its own URL (a query string). */
export const projectOf = (search: string): string | null => {
  const project = new URLSearchParams(search).get("project");
  return project === null || project === "" ? null : project;
};

/** The page's session: the embedded snapshot, or the live API and the project it starts on. */
export const boardSession = (
  snapshot: BoardData | null,
  source: BoardSource | null,
  search: string,
): BoardSession | null => {
  if (source !== null) {
    return {
      kind: "live",
      api: source.api,
      actions: source.actions,
      token: source.token,
      project: projectOf(search),
    };
  }
  return snapshot === null ? null : { kind: "snapshot", snapshot };
};

const apiHref = (api: string, project: string | null): string =>
  project === null ? api : `${api}?project=${encodeURIComponent(project)}`;

const errorMessage = (body: unknown): string | null =>
  isRecord(body) && typeof body["error"] === "string" ? body["error"] : null;

/**
 * One board payload from `nf serve`. A failed request throws with the server's message so the
 * page can show it as it is; a malformed one names what was expected.
 */
export const readBoard = async (api: string, project: string | null): Promise<BoardData> => {
  const response = await fetch(apiHref(api, project), { headers: { Accept: "application/json" } });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(errorMessage(body) ?? `the board API answered ${response.status}`);
  }
  if (!isBoardData(body)) throw new Error("the board API answered with an unexpected shape");
  return body;
};

/** The page's own address for a project, so the selector's choice survives a reload or a share. */
export const boardHref = (href: string, project: string | null): string => {
  const url = new URL(href);
  if (project === null) url.searchParams.delete("project");
  else url.searchParams.set("project", project);
  return `${url.pathname}${url.search}`;
};

/** A review task's decision, with the comment a rejection requires. */
export type ReviewDecision = "accept" | "reject";

/** What `nf serve` gives the page to post a decision: its task API and this server's token. */
export interface ReviewChannel {
  readonly actions: string;
  readonly token: string;
}

/** What the page showed of a task, sent with a decision so the server can tell if it moved on. */
export interface TaskRevision {
  readonly attempt: string | null;
  readonly commit: string | null;
  readonly updatedAt: string;
}

export const revisionOf = (
  task: Pick<Writable<TaskView>, "attempts" | "updatedAt">,
): TaskRevision => ({
  attempt: task.attempts.at(-1)?.id ?? null,
  commit:
    task.attempts.findLast((attempt) => (attempt.commits ?? []).length > 0)?.commits?.at(-1) ??
    null,
  updatedAt: task.updatedAt,
});

/** The server refused a decision because the task is no longer what the page showed. */
export class TaskChangedError extends Error {
  override name = "TaskChangedError";
}

/**
 * Posts one review decision on what the page showed. The server refuses anything but its own page
 * and answers a gate rejection with its message, which becomes this request's error.
 */
export const reviewTask = async (
  channel: ReviewChannel,
  taskId: string,
  decision: ReviewDecision,
  shown: TaskRevision,
  comment: string | null,
): Promise<void> => {
  const response = await fetch(`${channel.actions}/${encodeURIComponent(taskId)}/${decision}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-NF-Board-Token": channel.token,
    },
    body: JSON.stringify(comment === null ? { shown } : { shown, comment }),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = errorMessage(body) ?? `the review action answered ${response.status}`;
    throw isRecord(body) && body["code"] === "task_changed"
      ? new TaskChangedError(message)
      : new Error(message);
  }
};

/** Asks the server to send one notice again, behind the same guard as a decision. */
export const retryNotice = async (
  channel: ReviewChannel,
  taskId: string,
  noticeId: string,
): Promise<void> => {
  const path = `${channel.actions}/${encodeURIComponent(taskId)}/notices/${encodeURIComponent(noticeId)}/retry`;
  const response = await fetch(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-NF-Board-Token": channel.token,
    },
    body: "{}",
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(errorMessage(body) ?? `the notice retry answered ${response.status}`);
  }
};

/** What `nf serve` gives the page to run a sync: its board API and this server's token. */
export interface SyncChannel {
  readonly api: string;
  readonly token: string;
}

const syncHref = (api: string): string =>
  api.endsWith("/api/board") ? `${api.slice(0, -"/api/board".length)}/api/sync` : "/api/sync";

/** Runs one telemetry sync and waits for it; a failed pass answers the server's message. */
export const refreshTelemetry = async (channel: SyncChannel): Promise<void> => {
  const response = await fetch(syncHref(channel.api), {
    method: "POST",
    headers: { "X-NF-Board-Token": channel.token },
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(errorMessage(body) ?? `the sync API answered ${response.status}`);
  }
};

/** A route beside the board API, so a page served under a prefix still finds it. */
const besideBoard = (api: string, path: string): string =>
  api.endsWith("/api/board") ? `${api.slice(0, -"/api/board".length)}${path}` : path;

/** One answer the page sends: an option of the question, text, or both. */
export interface AnswerDraft {
  readonly question: string;
  readonly option?: string;
  readonly text?: string;
}

/** What became of one answer: answered, or refused with why. */
export type AnswerOutcome =
  | { readonly question: string; readonly key: string; readonly outcome: "answered" }
  | { readonly question: string; readonly outcome: "refused"; readonly reason: string };

/** The answer route's channel: the board API it sits beside and this server's token. */
export interface AnswerChannel {
  readonly api: string;
  readonly token: string;
}

const postJson = async (
  channel: AnswerChannel,
  path: string,
  body: unknown,
  what: string,
  isAnswer: (status: number, answer: unknown) => boolean = () => false,
): Promise<unknown> => {
  const response = await fetch(besideBoard(channel.api, path), {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-NF-Board-Token": channel.token },
    body: JSON.stringify(body),
  });
  const answer: unknown = await response.json().catch(() => null);
  if (!response.ok && !isAnswer(response.status, answer))
    throw new Error(errorMessage(answer) ?? `${what} answered ${response.status}`);
  return answer;
};

const isOutcome = (value: unknown): value is AnswerOutcome =>
  isRecord(value) &&
  typeof value["question"] === "string" &&
  (value["outcome"] === "answered" || value["outcome"] === "refused");

/**
 * Sends every ready answer in one request. The server closes them, writes one message per asking
 * thread and answers each answer on its own; a 409 says that it recorded none of them, and why.
 */
export const sendAnswers = async (
  channel: AnswerChannel,
  answers: readonly AnswerDraft[],
): Promise<{ answers: AnswerOutcome[]; messages: string[] }> => {
  const body = await postJson(
    channel,
    "/api/answers",
    { answers },
    "the answers route",
    (status, answer) => status === 409 && isRecord(answer) && Array.isArray(answer["answers"]),
  );
  const outcomes = isRecord(body) && Array.isArray(body["answers"]) ? body["answers"] : [];
  const messages = isRecord(body) && Array.isArray(body["messages"]) ? body["messages"] : [];
  return {
    answers: outcomes.filter(isOutcome),
    messages: messages.flatMap((message) =>
      isRecord(message) && typeof message["id"] === "string" ? [message["id"]] : [],
    ),
  };
};

/** Asks the server to send a message of answers again. */
export const retryMessage = async (channel: AnswerChannel, messageId: string): Promise<void> => {
  await postJson(
    channel,
    `/api/messages/${encodeURIComponent(messageId)}/retry`,
    {},
    "the message retry",
  );
};

const isQuestionView = (value: unknown): value is Writable<QuestionView> =>
  isRecord(value) &&
  typeof value["id"] === "string" &&
  typeof value["title"] === "string" &&
  Array.isArray(value["options"]) &&
  Array.isArray(value["blocks"]);

/** Closed questions, newest first, for the History view. */
export const readHistory = async (
  api: string,
  project: string | null,
  search: string,
): Promise<Writable<QuestionView>[]> => {
  const params = new URLSearchParams({ state: "closed" });
  if (project !== null) params.set("project", project);
  if (search.trim().length > 0) params.set("search", search.trim());
  const response = await fetch(`${besideBoard(api, "/api/questions")}?${params.toString()}`, {
    headers: { Accept: "application/json" },
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(errorMessage(body) ?? `the history answered ${response.status}`);
  }
  if (!isRecord(body) || !Array.isArray(body["questions"])) {
    throw new Error("the history answered with an unexpected shape");
  }
  return body["questions"].filter(isQuestionView);
};
