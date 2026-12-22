import type { IncomingMessage, ServerResponse } from "node:http";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  COORDINATOR_MESSAGE_STATE,
  QUESTION_STATE,
  answerOnBoard,
  findMessage,
  listQuestions,
  questionView,
  TaskStore,
  requeueMessage,
} from "@nf/core";
import type { CoordinatorMessage, StoreError } from "@nf/core";
import type { Cli } from "../context.ts";
import { sendJson } from "./serve-http.ts";
import {
  BodyTooLarge,
  INLINE_SEND_MS,
  actionFailure,
  pageMayWrite,
  readActionBody,
} from "./serve-write.ts";
import type { WriteGuard } from "./serve-write.ts";

const ANSWERS_PATH = "/api/answers";
const QUESTIONS_PATH = "/api/questions";
const MESSAGE_RETRY_PATH = /^\/api\/messages\/([A-Za-z0-9]+)\/retry$/;
/** A send carries several answers, each possibly a paragraph. */
const MAX_ANSWERS_BODY_BYTES = 64 * 1024;
const HISTORY_PAGE = 50;

const AnswersBody = Schema.Struct({
  answers: Schema.Array(
    Schema.Struct({
      question: Schema.String,
      option: Schema.optionalKey(Schema.NullOr(Schema.String)),
      text: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
  ),
});
const decodeAnswersBody = Schema.decodeUnknownOption(Schema.fromJsonString(AnswersBody));

/** What the answer routes need from the running server. */
interface AnswerContext {
  readonly cli: Cli["Service"];
  readonly deliverMessage: (
    message: CoordinatorMessage,
  ) => Effect.Effect<CoordinatorMessage | null, StoreError>;
}

/** A message as a response reports it; a send still in flight reads as `pending`. */
const messageState = (message: CoordinatorMessage) => ({
  id: message.id,
  thread: message.thread_id,
  state:
    message.state === COORDINATOR_MESSAGE_STATE.SENDING
      ? COORDINATOR_MESSAGE_STATE.PENDING
      : message.state,
  delivery: message.delivery,
  reason: message.state === COORDINATOR_MESSAGE_STATE.FAILED ? message.reason : null,
});

/** Every message after waiting `INLINE_SEND_MS` for its first try, sent side by side. */
async function afterInlineSend(
  context: AnswerContext,
  messages: readonly CoordinatorMessage[],
): Promise<CoordinatorMessage[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>((resume) => {
    timer = setTimeout(resume, INLINE_SEND_MS);
  });
  const sends = Promise.all(
    messages.map((message) =>
      Effect.runPromise(context.deliverMessage(message)).then(
        () => undefined,
        () => undefined,
      ),
    ),
  );
  await Promise.race([sends, deadline]);
  clearTimeout(timer);
  return Promise.all(
    messages.map(
      async (message) =>
        (await Effect.runPromise(context.cli.withStore(findMessage(message.id)))) ?? message,
    ),
  );
}

/** The body of a write, or the response already sent when the request may not write. */
async function writeBody(
  guard: WriteGuard,
  req: IncomingMessage,
  res: ServerResponse,
  what: string,
  limit: number,
): Promise<string | null> {
  if (!pageMayWrite(guard, req)) {
    sendJson(req, res, 403, { error: `${what} come from this board's own page` });
    return null;
  }
  if (!/^application\/json\s*(;|$)/i.test(req.headers["content-type"] ?? "")) {
    sendJson(req, res, 415, { error: `${what} take an application/json body` });
    return null;
  }
  const body = await readActionBody(req, limit).catch((error: unknown) => {
    if (error instanceof BodyTooLarge) return null;
    throw error;
  });
  if (body === null) sendJson(req, res, 413, { error: `the body is larger than ${limit} bytes` });
  return body;
}

/**
 * Close the answered questions and write one message per asking thread in one transaction, then
 * try each message once. Every answer is answered on its own: a refused one names why, and a send
 * that recorded none of them is a 409.
 */
async function serveAnswers(
  context: AnswerContext,
  guard: WriteGuard,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await writeBody(guard, req, res, "answers", MAX_ANSWERS_BODY_BYTES);
  if (body === null) return;
  const decoded = decodeAnswersBody(body);
  if (Option.isNone(decoded) || decoded.value.answers.length === 0) {
    return sendJson(req, res, 400, {
      error: 'the body must be JSON like {"answers": [{"question": "...", "option": "o1"}]}',
    });
  }
  try {
    const result = await Effect.runPromise(
      context.cli.withStore(answerOnBoard(decoded.value.answers)),
    );
    const refused = result.outcomes.flatMap((answer) =>
      answer.outcome === "refused" ? [answer.reason] : [],
    );
    if (refused.length === result.outcomes.length) {
      return sendJson(req, res, 409, {
        error: refused.join("\n"),
        answers: result.outcomes,
        messages: [],
      });
    }
    const messages = await afterInlineSend(context, result.messages);
    sendJson(req, res, 200, { answers: result.outcomes, messages: messages.map(messageState) });
  } catch (error) {
    actionFailure(req, res, error);
  }
}

/** Send a message that did not arrive again, on the page's request. */
async function serveMessageRetry(
  context: AnswerContext,
  guard: WriteGuard,
  req: IncomingMessage,
  res: ServerResponse,
  messageId: string,
): Promise<void> {
  const body = await writeBody(guard, req, res, "message retries", MAX_ANSWERS_BODY_BYTES);
  if (body === null) return;
  try {
    const requeued = await Effect.runPromise(
      context.cli.withStore(
        Effect.gen(function* () {
          const store = yield* TaskStore;
          return yield* requeueMessage(messageId, store.machine);
        }),
      ),
    );
    const [sent] = await afterInlineSend(context, [requeued]);
    sendJson(req, res, 200, { message: messageState(sent ?? requeued) });
  } catch (error) {
    actionFailure(req, res, error);
  }
}

/** History: closed questions, newest first, with words to find and a page boundary. */
async function serveQuestions(
  cli: Cli["Service"],
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<void> {
  const store = await Effect.runPromise(cli.store);
  const ref = url.searchParams.get("project");
  const projects = await Effect.runPromise(store.listProjects());
  const project =
    ref === null || ref === ""
      ? null
      : (projects.find((candidate) => candidate.prefix === ref.toUpperCase()) ?? null);
  if (ref !== null && ref !== "" && project === null) {
    return sendJson(req, res, 404, { error: `project '${ref}' is not registered` });
  }
  const state = url.searchParams.get("state") ?? "closed";
  if (state !== "closed" && state !== QUESTION_STATE.WAITING) {
    return sendJson(req, res, 400, { error: "state is closed or waiting" });
  }
  try {
    const questions = await Effect.runPromise(
      cli.withStore(
        listQuestions({
          projectId: project?.id ?? null,
          states:
            state === "closed"
              ? [QUESTION_STATE.ANSWERED, QUESTION_STATE.ANSWERED_IN_CHAT, QUESTION_STATE.WITHDRAWN]
              : [QUESTION_STATE.WAITING],
          search: url.searchParams.get("search"),
          before: url.searchParams.get("before"),
          limit: HISTORY_PAGE,
          newestFirst: true,
        }),
      ),
    );
    const prefixes = new Map(projects.map((candidate) => [candidate.id, candidate.prefix]));
    sendJson(req, res, 200, {
      questions: questions.map((question) =>
        questionView(question, prefixes.get(question.project_id) ?? "", new Map()),
      ),
    });
  } catch (error) {
    actionFailure(req, res, error);
  }
}

export {
  ANSWERS_PATH,
  MESSAGE_RETRY_PATH,
  QUESTIONS_PATH,
  serveAnswers,
  serveMessageRetry,
  serveQuestions,
};
export type { AnswerContext };
