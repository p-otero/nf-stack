import * as Effect from "effect/Effect";
import {
  QUESTION_STATE,
  QUESTION_STATES,
  askQuestion,
  listQuestions,
  oneOf,
  recordChatAnswer,
  t3StatePath,
  withdrawQuestion,
} from "@nf/core";
import type { Question } from "@nf/core";
import { UsageError, parse } from "../args.ts";
import { COMMAND_SPECS } from "../command-specs.ts";
import { Cli, groupCommand } from "../context.ts";

/** `--option "Label"` or `--option "Label :: what choosing it means"`. */
const OPTION_DETAIL = " :: ";

const optionOf = (value: string) => {
  const at = value.indexOf(OPTION_DETAIL);
  return at < 0
    ? { label: value }
    : { label: value.slice(0, at), detail: value.slice(at + OPTION_DETAIL.length) };
};

const listOf = (values: readonly string[]): string[] =>
  values
    .flatMap((value) => value.split(","))
    .map((value) => value.trim())
    .filter(Boolean);

const CLOSED_AS: Record<Question["state"], string> = {
  waiting: "waiting",
  answered: "answered on the board",
  answered_in_chat: "answered in chat",
  withdrawn: "withdrawn",
};

const answerOf = (question: Question): string | null => {
  const option = question.options.find((candidate) => candidate.id === question.answer_option);
  if (option === undefined) return question.answer_text;
  return question.answer_text === null ? option.label : `${option.label} (${question.answer_text})`;
};

function questionLine(question: Question): string {
  const blocks = question.blocks.length === 0 ? "" : `  blocks ${question.blocks.join(",")}`;
  const head = `${question.key}  ${CLOSED_AS[question.state]}  ${question.title}${blocks}`;
  const answer = answerOf(question);
  const reason = question.close_reason;
  if (answer !== null) return `${head}\n  answer: ${answer}`;
  return reason === null ? head : `${head}\n  reason: ${reason}`;
}

/** The context from `--context`, or from stdin with `--context -`. */
const contextOf = Effect.fnUntraced(function* (value: string | undefined) {
  if (value !== "-") return value;
  const cli = yield* Cli;
  const stdin = yield* Effect.promise(() => cli.io.readStdin());
  if (stdin === null) {
    return yield* new UsageError({ message: "--context - reads the context from stdin; pipe it" });
  }
  return stdin;
});

const ask = Effect.fn("cli.question.ask")(function* (argv: string[]) {
  const cli = yield* Cli;
  const a = yield* parse(argv, COMMAND_SPECS["question ask"], 0);
  const project = yield* cli.project;
  const thread = a.str("thread") ?? cli.env["T3CODE_THREAD_ID"];
  if (thread === undefined || thread.length === 0) {
    return yield* new UsageError({
      message:
        "nf question ask needs --thread <id> (the asking T3 thread; $T3CODE_THREAD_ID is unset)",
    });
  }
  const question = yield* cli.withStore(
    askQuestion({
      projectId: project.id,
      threadId: thread,
      environmentId: a.str("environment-id"),
      title: yield* a.need("title"),
      context: yield* contextOf(a.str("context")),
      options: a.strs("option").map(optionOf),
      recommended: a.str("recommend"),
      why: a.str("why"),
      blocks: listOf(a.strs("blocks")),
      t3State: t3StatePath(cli.env),
    }),
  );
  return yield* cli.emit(question, () => `asked ${question.key} for ${question.thread_id}`);
});

const list = Effect.fn("cli.question.list")(function* (argv: string[]) {
  const cli = yield* Cli;
  const a = yield* parse(argv, COMMAND_SPECS["question list"], 0);
  const project = a.bool("all-projects") ? null : yield* cli.project;
  const state = a.str("state");
  if (a.bool("all") && state !== undefined) {
    return yield* new UsageError({ message: "--all lists every state; drop --state or --all" });
  }
  const states = a.bool("all")
    ? undefined
    : [
        state === undefined
          ? QUESTION_STATE.WAITING
          : yield* oneOf("state", state, QUESTION_STATES),
      ];
  const thread = a.str("thread");
  const questions = (yield* cli.withStore(
    listQuestions({ projectId: project?.id ?? null, states, search: a.str("search") }),
  )).filter((question) => thread === undefined || question.thread_id === thread);
  return yield* cli.emit(questions, () =>
    questions.length === 0 ? "no questions" : questions.map(questionLine).join("\n"),
  );
});

const withdraw = Effect.fn("cli.question.withdraw")(function* (argv: string[]) {
  const cli = yield* Cli;
  const a = yield* parse(argv, COMMAND_SPECS["question withdraw"]);
  const project = yield* cli.project;
  const question = yield* cli.withStore(
    withdrawQuestion(
      project.id,
      yield* a.pos(0, "question"),
      yield* a.need("reason"),
      yield* a.actor("coordinator"),
      { thread: cli.env["T3CODE_THREAD_ID"], force: a.str("force") },
    ),
  );
  return yield* cli.emit(question, () => `withdrew ${question.key}`);
});

const answered = Effect.fn("cli.question.answered")(function* (argv: string[]) {
  const cli = yield* Cli;
  const a = yield* parse(argv, COMMAND_SPECS["question answered"]);
  const project = yield* cli.project;
  const question = yield* cli.withStore(
    recordChatAnswer(
      project.id,
      yield* a.pos(0, "question"),
      { text: a.str("text"), option: a.str("option") ?? null },
      yield* a.actor("coordinator"),
      { thread: cli.env["T3CODE_THREAD_ID"], force: a.str("force") },
    ),
  );
  return yield* cli.emit(question, () => `recorded ${question.key} as answered in chat`);
});

export const QUESTION_COMMANDS = { ask, list, withdraw, answered };

export const question = groupCommand("question", QUESTION_COMMANDS);
