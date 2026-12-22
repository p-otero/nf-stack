import * as Effect from "effect/Effect";
import { COORDINATOR_MESSAGE_STATE, NOTICE_ERROR_KIND, QUESTION_STATE } from "@nf/contracts";
import type {
  CoordinatorMessage,
  CoordinatorView,
  InboxView,
  MessageView,
  Project,
  Question,
  QuestionView,
} from "@nf/contracts";
import {
  countWaitingQuestions,
  listQuestions,
  listRecentMessages,
} from "../persistence/questions.persistence.ts";
import { readThreadTitles } from "../sources/t3-threads.ts";
import type { T3ThreadTitle } from "../sources/t3-threads.ts";

/** How long answered questions and delivered messages stay on the board's payload. */
const RECENT_MS = 24 * 60 * 60 * 1000;

const CLOSED_STATES = [
  QUESTION_STATE.ANSWERED,
  QUESTION_STATE.ANSWERED_IN_CHAT,
  QUESTION_STATE.WITHDRAWN,
] as const;

export interface InboxViewOptions {
  /** The project shown, or null for every project. */
  readonly projectId: string | null;
  readonly projects: readonly Project[];
  readonly at: string;
  readonly timeZone: string;
  /** T3 Code's `statev2.sqlite`, read-only, for the asking threads' titles. */
  readonly t3State?: string | undefined;
  /** Task titles by key, for the tasks a question blocks. */
  readonly taskTitles: ReadonlyMap<string, string>;
  /** Projects whose config turned T3 deep links off. */
  readonly noDeepLinks?: ReadonlySet<string> | undefined;
}

/** A stored question as the board shows it, under its project's prefix. */
export const questionView = (
  question: Question,
  prefix: string,
  taskTitles: ReadonlyMap<string, string>,
): QuestionView => {
  const answered = question.answer_option !== null || question.answer_text !== null;
  return {
    id: question.id,
    key: question.key,
    project: prefix,
    thread: question.thread_id,
    title: question.title,
    ...(question.context === null ? {} : { context: question.context }),
    options: question.options.map((option) => ({
      id: option.id,
      label: option.label,
      ...(option.detail === null ? {} : { detail: option.detail }),
    })),
    ...(question.recommended === null ? {} : { recommended: question.recommended }),
    ...(question.recommendation_reason === null
      ? {}
      : { recommendationReason: question.recommendation_reason }),
    blocks: question.blocks.map((key) => {
      const title = taskTitles.get(key);
      return title === undefined ? { id: key } : { id: key, title };
    }),
    state: question.state,
    ...(answered
      ? {
          answer: {
            ...(question.answer_option === null ? {} : { option: question.answer_option }),
            ...(question.answer_text === null ? {} : { text: question.answer_text }),
          },
        }
      : {}),
    ...(question.close_reason === null ? {} : { closeReason: question.close_reason }),
    ...(question.message_id === null ? {} : { message: question.message_id }),
    askedAt: question.asked_at,
    ...(question.closed_at === null ? {} : { closedAt: question.closed_at }),
  };
};

const messageView = (message: CoordinatorMessage): MessageView => ({
  id: message.id,
  thread: message.thread_id,
  state: message.state,
  delivery: message.delivery,
  reason: message.reason,
  createdAt: message.created_at,
});

const dayOf = (iso: string, timeZone: string): string =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone }).format(
    new Date(iso),
  );

/** The thread's name: T3's title now, else the one kept when it asked, else when it opened. */
function coordinatorTitle(
  thread: string,
  live: T3ThreadTitle | undefined,
  asked: readonly Question[],
  timeZone: string,
): string {
  if (live?.title != null) return live.title;
  const kept = asked.findLast((question) => question.thread_title !== null)?.thread_title;
  if (kept != null) return kept;
  if (live?.created_at != null) return `Coordinator, opened ${dayOf(live.created_at, timeZone)}`;
  const first = asked[0]?.asked_at;
  return first === undefined
    ? `Coordinator ${thread}`
    : `Coordinator, asked ${dayOf(first, timeZone)}`;
}

const hrefOf = (thread: string, environment: string | null): string | undefined =>
  environment === null
    ? undefined
    : `t3code://threads/${environment}/${encodeURIComponent(thread)}`;

const titlesOf = (t3State: string | undefined, threads: readonly string[]) =>
  t3State === undefined || threads.length === 0
    ? Effect.succeed(new Map<string, T3ThreadTitle>())
    : readThreadTitles(t3State, threads).pipe(
        Effect.orElseSucceed(() => new Map<string, T3ThreadTitle>()),
      );

/**
 * What the Inbox tab shows: the questions that wait and those closed in the last day, the
 * messages that carried answers, each asking thread named as T3 names it, and what waits per
 * project across the store.
 */
export const inboxView = Effect.fn("Board.inboxView")(function* (options: InboxViewOptions) {
  const since = new Date(Date.parse(options.at) - RECENT_MS).toISOString();
  const waiting = yield* listQuestions({
    projectId: options.projectId,
    states: [QUESTION_STATE.WAITING],
  });
  const recent = yield* listQuestions({
    projectId: options.projectId,
    states: CLOSED_STATES,
    closedSince: since,
  });
  const messages = yield* listRecentMessages(options.projectId, since);
  const prefixes = new Map(options.projects.map((project) => [project.id, project]));
  const questions = [...waiting, ...recent];
  const threads = [
    ...new Set([...questions.map((q) => q.thread_id), ...messages.map((m) => m.thread_id)]),
  ];
  const titles = yield* titlesOf(options.t3State, threads);
  const coordinators: CoordinatorView[] = [];
  const seen = new Set<string>();
  for (const owner of [...questions, ...messages]) {
    const key = `${owner.project_id}\u0000${owner.thread_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const project = prefixes.get(owner.project_id);
    if (project === undefined) continue;
    const asked = questions.filter(
      (q) => q.project_id === owner.project_id && q.thread_id === owner.thread_id,
    );
    const environment =
      asked.find((q) => q.environment_id !== null)?.environment_id ??
      project.coordinator_environment_id;
    const href = options.noDeepLinks?.has(project.id)
      ? undefined
      : hrefOf(owner.thread_id, environment);
    coordinators.push({
      thread: owner.thread_id,
      project: project.prefix,
      title: coordinatorTitle(
        owner.thread_id,
        titles.get(owner.thread_id),
        asked,
        options.timeZone,
      ),
      ...(href === undefined ? {} : { href }),
    });
  }
  const counts = yield* countWaitingQuestions();
  const undelivered = yield* listRecentMessages(null, options.at);
  const perProject: Record<string, number> = {};
  for (const project of options.projects) {
    const failed = undelivered.filter(
      (message) =>
        message.project_id === project.id &&
        message.state === COORDINATOR_MESSAGE_STATE.FAILED &&
        message.error_kind !== NOTICE_ERROR_KIND.THREAD_NOT_FOUND,
    ).length;
    const total = (counts.get(project.id) ?? 0) + failed;
    if (total > 0) perProject[project.prefix] = total;
  }
  const view: InboxView = {
    questions: questions.flatMap((question) => {
      const project = prefixes.get(question.project_id);
      return project === undefined
        ? []
        : [questionView(question, project.prefix, options.taskTitles)];
    }),
    messages: messages.map(messageView),
    coordinators,
    waiting: perProject,
  };
  return view;
});
