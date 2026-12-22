import * as Effect from "effect/Effect";
import { ACTOR_ROLE, NfError, QUESTION_STATE, isNfError } from "@nf/contracts";
import type { ActorRole, CoordinatorMessage, Question, QuestionOption } from "@nf/contracts";
import { optText, text } from "../domain/validate.ts";
import {
  closeQuestion,
  findQuestion,
  insertMessage,
  insertQuestion,
  linkQuestionsToMessage,
} from "../persistence/questions.persistence.ts";
import { TaskStore } from "../persistence/task-store.persistence.ts";
import { readThreadTitles } from "../sources/t3-threads.ts";

/** T3 thread ids are its own opaque ids; anything else is refused before it is stored. */
const THREAD_ID = /^[A-Za-z0-9:_-]+$/;

export interface AskOption {
  readonly label: string;
  readonly detail?: string | null | undefined;
}

export interface AskQuestionInput {
  readonly projectId: string;
  /** The T3 thread that asks; its answer goes there and nowhere else. */
  readonly threadId: string;
  /** The T3 environment of that thread, when the caller knows it. */
  readonly environmentId?: string | null | undefined;
  readonly title: string;
  readonly context?: string | null | undefined;
  readonly options?: readonly AskOption[] | undefined;
  /** The recommended option: its 1-based number or its label. */
  readonly recommended?: string | null | undefined;
  /** Why that option is recommended. */
  readonly why?: string | null | undefined;
  /** Task keys of the project the question blocks. */
  readonly blocks?: readonly string[] | undefined;
  /** T3 Code's `statev2.sqlite`, read-only, for the asking thread's title. */
  readonly t3State?: string | undefined;
}

const invalid = (message: string) => new NfError({ code: "invalid_value", message });

const optionsOf = Effect.fnUntraced(function* (options: readonly AskOption[]) {
  const out: QuestionOption[] = [];
  for (const [index, option] of options.entries()) {
    const label = yield* text("option label", option.label);
    if (out.some((known) => known.label.toLowerCase() === label.toLowerCase())) {
      return yield* invalid(`option '${label}' is given twice`);
    }
    out.push({ id: `o${index + 1}`, label, detail: optText(option.detail) });
  }
  return out;
});

const recommendedOf = Effect.fnUntraced(function* (
  options: readonly QuestionOption[],
  value: string | null,
) {
  if (value === null) return null;
  const byNumber = /^\d+$/.test(value) ? options[Number(value) - 1] : undefined;
  const found =
    byNumber ??
    options.find(
      (option) => option.id === value || option.label.toLowerCase() === value.toLowerCase(),
    );
  if (found === undefined) {
    return yield* invalid(
      options.length === 0
        ? "--recommend needs options to choose from"
        : `--recommend '${value}' is not one of the options (1-${options.length} or a label)`,
    );
  }
  return found.id;
});

const threadTitleOf = (t3State: string | undefined, thread: string) =>
  t3State === undefined
    ? Effect.succeed(null)
    : readThreadTitles(t3State, [thread]).pipe(
        Effect.map((titles) => titles.get(thread)?.title ?? null),
        Effect.orElseSucceed(() => null),
      );

/** Record a coordinator's question for the board, with the machine it was asked on. */
export const askQuestion = Effect.fn("Questions.ask")(function* (input: AskQuestionInput) {
  const store = yield* TaskStore;
  const thread = yield* text("asking thread", input.threadId);
  if (!THREAD_ID.test(thread)) return yield* invalid(`'${thread}' is not a T3 thread id`);
  const title = yield* text("question title", input.title);
  const options = yield* optionsOf(input.options ?? []);
  const recommended = yield* recommendedOf(options, optText(input.recommended));
  const why = optText(input.why);
  if (why !== null && recommended === null) {
    return yield* invalid("--why explains --recommend; give the recommended option too");
  }
  const blocks: string[] = [];
  for (const ref of input.blocks ?? []) {
    blocks.push((yield* store.getTask(input.projectId, ref)).id);
  }
  return yield* insertQuestion({
    projectId: input.projectId,
    machineId: store.machine,
    environmentId: optText(input.environmentId),
    threadId: thread,
    threadTitle: yield* threadTitleOf(input.t3State, thread),
    title,
    context: optText(input.context),
    options,
    recommended,
    recommendationReason: why,
    blocks,
  });
});

/** The asker takes a question back: the board stops showing it and nothing is sent. */
export const withdrawQuestion = Effect.fn("Questions.withdraw")(function* (
  projectId: string,
  ref: string,
  reason: string,
  actor: ActorRole = ACTOR_ROLE.COORDINATOR,
) {
  const question = yield* findQuestion(ref, projectId);
  return yield* closeQuestion(question.id, {
    state: QUESTION_STATE.WITHDRAWN,
    by: actor,
    reason: yield* text("withdraw reason", reason),
  });
});

/** The user already answered in the conversation: record it so the board does not ask again. */
export const recordChatAnswer = Effect.fn("Questions.recordChatAnswer")(function* (
  projectId: string,
  ref: string,
  answer: { readonly text?: string | null | undefined; readonly option?: string | null },
  actor: ActorRole = ACTOR_ROLE.COORDINATOR,
) {
  const question = yield* findQuestion(ref, projectId);
  const option = yield* recommendedOf(question.options, optText(answer.option)).pipe(
    Effect.mapError((error) => invalid(error.message.replace("--recommend", "--option"))),
  );
  const answerText = optText(answer.text);
  if (option === null && answerText === null) {
    return yield* invalid("an answer given in chat needs --text or --option");
  }
  return yield* closeQuestion(question.id, {
    state: QUESTION_STATE.ANSWERED_IN_CHAT,
    by: actor,
    answerOption: option,
    answerText,
  });
});

/** One answer from the board: an option, text, or an option with a note. */
export interface BoardAnswer {
  readonly question: string;
  readonly option?: string | null | undefined;
  readonly text?: string | null | undefined;
}

export type BoardAnswerOutcome =
  | { readonly question: string; readonly key: string; readonly outcome: "answered" }
  | {
      readonly question: string;
      readonly key: string | null;
      readonly outcome: "refused";
      readonly reason: string;
    };

const answerLine = (question: Question): string => {
  const option = question.options.find((candidate) => candidate.id === question.answer_option);
  const head = `${question.title} (${question.key}) → `;
  if (option === undefined) return `${head}${question.answer_text ?? ""}`;
  return question.answer_text === null
    ? `${head}${option.label}`
    : `${head}${option.label}\nNote: ${question.answer_text}`;
};

const indent = (body: string): string => body.split("\n").join("\n   ");

/**
 * The one message a thread gets for the answers of one send, numbered in the order they were
 * asked. A note or a long answer continues under its line.
 */
export function answersMessage(questions: readonly Question[]): string {
  const count = questions.length === 1 ? "1 answer" : `${questions.length} answers`;
  const lines = questions.map((question, index) => `${index + 1}. ${indent(answerLine(question))}`);
  return [`${count} from the board.`, ...lines].join("\n");
}

const refusal = (question: string, error: NfError): BoardAnswerOutcome => ({
  question,
  key: null,
  outcome: "refused",
  reason: error.message,
});

const closeFromBoard = Effect.fnUntraced(function* (answer: BoardAnswer) {
  const question = yield* findQuestion(answer.question, null);
  const option = optText(answer.option);
  const note = optText(answer.text);
  if (option === null && note === null) {
    return yield* invalid(`${question.key}: pick an option or write an answer`);
  }
  if (option !== null && !question.options.some((candidate) => candidate.id === option)) {
    return yield* invalid(`${question.key}: '${option}' is not one of its options`);
  }
  return yield* closeQuestion(question.id, {
    state: QUESTION_STATE.ANSWERED,
    by: ACTOR_ROLE.USER,
    answerOption: option,
    answerText: note,
  });
});

/**
 * Record the board's answers and queue one message per asking thread, in one transaction. Each
 * answer stands on its own: one withdrawn a moment ago is refused with its reason, and the rest go.
 */
export const answerOnBoard = Effect.fn("Questions.answerOnBoard")(function* (
  answers: readonly BoardAnswer[],
) {
  const store = yield* TaskStore;
  return yield* store.transaction(
    Effect.gen(function* () {
      const outcomes: BoardAnswerOutcome[] = [];
      const closed: Question[] = [];
      for (const answer of answers) {
        const result = yield* closeFromBoard(answer).pipe(
          Effect.map((question) => ({ ok: true as const, question })),
          Effect.catchIf(isNfError, (error) => Effect.succeed({ ok: false as const, error })),
        );
        if (result.ok) {
          closed.push(result.question);
          outcomes.push({
            question: result.question.id,
            key: result.question.key,
            outcome: "answered",
          });
        } else {
          outcomes.push(refusal(answer.question, result.error));
        }
      }
      const byThread = new Map<string, Question[]>();
      for (const question of closed) {
        const group = `${question.project_id}\u0000${question.thread_id}`;
        byThread.set(group, [...(byThread.get(group) ?? []), question]);
      }
      const messages: CoordinatorMessage[] = [];
      for (const group of byThread.values()) {
        const ordered = group.toSorted((a, b) => a.seq - b.seq);
        const first = ordered[0];
        if (first === undefined) continue;
        const message = yield* insertMessage({
          projectId: first.project_id,
          machineId: store.machine,
          threadId: first.thread_id,
          text: answersMessage(ordered),
        });
        yield* linkQuestionsToMessage(
          message.id,
          ordered.map((question) => question.id),
        );
        messages.push(message);
      }
      return { outcomes, messages };
    }),
  );
});
