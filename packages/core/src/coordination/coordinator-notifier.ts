import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { COORDINATOR_NOTICE_STATE, NOTICE_DELIVERY, NOTICE_ERROR_KIND } from "@nf/contracts";
import type {
  CoordinatorMessage,
  CoordinatorNotice,
  NoticeDelivery,
  NoticeErrorKind,
} from "@nf/contracts";
import { T3_THREAD_ID } from "../domain/validate.ts";
import type { NoticeResult } from "../persistence/coordinator-notices.persistence.ts";
import { selectCoordinatorThreadsIn } from "../persistence/coordinators.persistence.ts";
import { claimMessage, markMessageResult } from "../persistence/questions.persistence.ts";
import { TaskStore } from "../persistence/task-store.persistence.ts";
import type { StoreError } from "../persistence/store-rows.ts";
import { findLandedMessage } from "../sources/t3-messages.ts";

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_STDOUT_BYTES = 64 * 1024;
const MAX_STDERR_CHARS = 4096;

const SendResult = Schema.Struct({
  threadId: Schema.String,
  messageId: Schema.String,
  runId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  delivery: Schema.optionalKey(Schema.String),
});
const decodeSendResult = Schema.decodeUnknownOption(Schema.fromJsonString(SendResult));

/**
 * The lines `t3 thread send` prints on stderr, as its bundled CLI and server word them, and the kind
 * each one decides. Only a definite refusal of this message or thread is `rejected`: anything else,
 * "Connection refused" included, may pass and is retried as `unreachable`.
 */
const FAILURE_KINDS: readonly (readonly [RegExp, NoticeErrorKind])[] = [
  [/^No running T3 Code server uses /m, NOTICE_ERROR_KIND.SERVER_NOT_RUNNING],
  [/^Could not reach the T3 Code server /m, NOTICE_ERROR_KIND.UNREACHABLE],
  [/^Thread \S+ (?:was not found|is deleted)\b/im, NOTICE_ERROR_KIND.THREAD_NOT_FOUND],
  [
    /^(?:The message is empty\.|'[^']*' is not a thread id\.|Thread \S+ is archived\b|Thread \S+ is waiting on |The server refused the (?:arguments|request): |This T3 Code server has no \S+ tool\.)/m,
    NOTICE_ERROR_KIND.REJECTED,
  ],
];

export interface CoordinatorNotifierOptions {
  /** Where `$NF_T3_CLI` and `$T3CODE_CLI_PATH` are read; the process environment by default. */
  readonly env?: Record<string, string | undefined> | undefined;
  /** T3 Code's `statev2.sqlite`, read-only: where an uncertain send is confirmed. */
  readonly t3State: string;
  readonly timeoutMs?: number | undefined;
  readonly platform?: NodeJS.Platform | undefined;
}

interface T3Launcher {
  readonly path: string;
  /** A Windows batch launcher runs only through `cmd.exe`. */
  readonly batch: boolean;
}

interface Invocation {
  readonly file: string;
  readonly args: readonly string[];
  readonly verbatim: boolean;
}

type SendOutcome =
  | { readonly kind: "missing"; readonly path: string }
  | {
      readonly kind: "ran";
      readonly exitCode: number | null;
      readonly timedOut: boolean;
      readonly stdout: string;
      readonly stderr: string;
    };

const configuredCommand = (env: Record<string, string | undefined>): string | null => {
  for (const name of ["NF_T3_CLI", "T3CODE_CLI_PATH"]) {
    const value = env[name];
    if (value !== undefined && value.length > 0) return value;
  }
  return null;
};

const launcherOf = (
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform,
): T3Launcher => {
  const path =
    configuredCommand(env) ?? join(homedir(), ".t3", "bin", platform === "win32" ? "t3.cmd" : "t3");
  return { path, batch: platform === "win32" && /\.(cmd|bat)$/i.test(path) };
};

const invocationOf = (launcher: T3Launcher, argv: readonly string[]): Invocation => {
  if (!launcher.batch) return { file: launcher.path, args: argv, verbatim: false };
  return {
    file: process.env["ComSpec"] ?? "cmd.exe",
    args: ["/d", "/s", "/c", `""${launcher.path}" ${argv.join(" ")}"`],
    verbatim: true,
  };
};

const firstLine = (value: string): string => value.trim().split("\n")[0]?.trim() ?? "";

function deliveryOf(value: string | undefined): NoticeDelivery {
  return value === NOTICE_DELIVERY.QUEUED ? NOTICE_DELIVERY.QUEUED : NOTICE_DELIVERY.STARTED;
}

function resultOf(outcome: SendOutcome, timeoutMs: number): NoticeResult {
  if (outcome.kind === "missing") {
    return {
      outcome: "failed",
      errorKind: NOTICE_ERROR_KIND.T3_MISSING,
      reason: `${outcome.path} was not found`,
    };
  }
  if (outcome.timedOut) {
    return {
      outcome: "failed",
      errorKind: NOTICE_ERROR_KIND.UNREACHABLE,
      reason: `t3 did not answer within ${timeoutMs} ms`,
    };
  }
  const decoded = decodeSendResult(outcome.stdout.trim());
  if (outcome.exitCode === 0) {
    return Option.isNone(decoded)
      ? {
          outcome: "failed",
          errorKind: NOTICE_ERROR_KIND.REJECTED,
          reason: firstLine(outcome.stdout) || "t3 printed no JSON result",
        }
      : {
          outcome: "sent",
          delivery: deliveryOf(decoded.value.delivery),
          messageId: decoded.value.messageId,
          runId: decoded.value.runId ?? null,
        };
  }
  const detail = firstLine(outcome.stderr);
  return {
    outcome: "failed",
    errorKind:
      FAILURE_KINDS.find(([pattern]) => pattern.test(outcome.stderr))?.[1] ??
      NOTICE_ERROR_KIND.UNREACHABLE,
    reason: detail.length > 0 ? detail : `t3 exited with ${outcome.exitCode ?? "no status"}`,
  };
}

const runT3 = (
  invocation: Invocation,
  text: string,
  timeoutMs: number,
): Effect.Effect<SendOutcome> =>
  Effect.callback<SendOutcome>((resume) => {
    const child = spawn(invocation.file, [...invocation.args], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      windowsVerbatimArguments: invocation.verbatim,
    });
    const stdout: Buffer[] = [];
    let stdoutBytes = 0;
    let stderr = "";
    let timedOut = false;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = (outcome: SendOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resume(Effect.succeed(outcome));
    };
    timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    child.stdin.on("error", () => {});
    child.stdin.end(text, "utf8");
    child.stdout.on("data", (chunk: Buffer) => {
      if (stdoutBytes >= MAX_STDOUT_BYTES) return;
      stdout.push(chunk);
      stdoutBytes += chunk.byteLength;
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < MAX_STDERR_CHARS) stderr += chunk.toString("utf8");
    });
    child.on("error", () => settle({ kind: "missing", path: invocation.file }));
    child.on("close", (code) =>
      settle({
        kind: "ran",
        exitCode: code,
        timedOut,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr,
      }),
    );
    return Effect.sync(() => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
    });
  });

/** One `t3 thread send --json <thread> -`, with the notice's text on stdin. */
const send = (
  launcher: T3Launcher,
  argv: readonly string[],
  text: string,
  timeoutMs: number,
): Effect.Effect<SendOutcome> =>
  existsSync(launcher.path)
    ? runT3(invocationOf(launcher, argv), text, timeoutMs)
    : Effect.succeed({ kind: "missing", path: launcher.path });

/** What the landed check needs of a notice or a message. */
interface Outbound {
  readonly state: string;
  readonly tries: number;
  readonly error_kind: NoticeErrorKind | null;
  readonly thread_id: string | null;
  readonly text: string;
  readonly created_at: string;
}

/** Sends the notices of board decisions and the board's answers into T3 Code, through its CLI. */
export class CoordinatorNotifier extends Context.Service<
  CoordinatorNotifier,
  {
    /**
     * Confirm an earlier uncertain try did not land, claim `notice`, send it with `t3`, and
     * record the outcome. Null means another sender holds the row.
     */
    readonly deliver: (
      notice: CoordinatorNotice,
    ) => Effect.Effect<CoordinatorNotice | null, StoreError>;
    /**
     * The same for a message of answers, to the thread that asked and no other. Null means
     * another sender holds the row, or the message belongs to another machine.
     */
    readonly deliverMessage: (
      message: CoordinatorMessage,
    ) => Effect.Effect<CoordinatorMessage | null, StoreError>;
  }
>()("nf/coordination/CoordinatorNotifier") {}

const make = Effect.fn("CoordinatorNotifier.make")(function* (options: CoordinatorNotifierOptions) {
  const store = yield* TaskStore;
  const sql = yield* SqlClient.SqlClient;
  const env = options.env ?? process.env;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const platform = options.platform ?? process.platform;

  /**
   * Any earlier try may have reached T3, even one whose last failure says it never could: a try
   * that timed out can land after a later one found T3 stopped. So every row tried before, or
   * left `sending`, looks for its message before another send; the check only reads.
   */
  const landed = Effect.fnUntraced(function* (row: Outbound) {
    const uncertain =
      row.state === COORDINATOR_NOTICE_STATE.SENDING ||
      row.error_kind === NOTICE_ERROR_KIND.UNREACHABLE ||
      row.tries > 0;
    if (!uncertain || row.thread_id === null) return null;
    const query = { threadId: row.thread_id, text: row.text, since: row.created_at };
    return yield* findLandedMessage(options.t3State, query).pipe(
      Effect.catchTags({ NfError: () => Effect.succeed(null) }),
    );
  });

  /** The notice's recipient, only while it is still a registered coordinator thread. */
  const recipientOf = Effect.fnUntraced(function* (notice: CoordinatorNotice) {
    const thread = notice.thread_id;
    if (thread === null || !T3_THREAD_ID.test(thread)) return null;
    const threads = yield* selectCoordinatorThreadsIn(sql, notice.project_id);
    return threads.includes(thread) ? thread : null;
  });

  const sendTo = Effect.fnUntraced(function* (thread: string, text: string) {
    const outcome = yield* send(
      launcherOf(env, platform),
      ["thread", "send", "--json", thread, "-"],
      text,
      timeoutMs,
    );
    return resultOf(outcome, timeoutMs);
  });

  const deliver = Effect.fn("CoordinatorNotifier.deliver")(function* (notice: CoordinatorNotice) {
    const found = yield* landed(notice);
    if (found !== null) {
      return yield* store.markNoticeResult(notice.id, {
        outcome: "sent",
        delivery: NOTICE_DELIVERY.STARTED,
        messageId: found.message_id,
        runId: found.run_id,
      });
    }
    if (!(yield* store.claimNotice(notice.id))) return null;
    const thread = yield* recipientOf(notice);
    if (thread === null) {
      return yield* store.markNoticeResult(notice.id, {
        outcome: "failed",
        errorKind: NOTICE_ERROR_KIND.THREAD_NOT_FOUND,
        reason: `'${notice.thread_id ?? ""}' is not a coordinator thread of the project`,
      });
    }
    return yield* store.markNoticeResult(notice.id, yield* sendTo(thread, notice.text));
  });

  const deliverMessage = Effect.fn("CoordinatorNotifier.deliverMessage")(function* (
    message: CoordinatorMessage,
  ) {
    if (message.machine_id !== store.machine) return null;
    const found = yield* landed(message);
    if (found !== null) {
      return yield* markMessageResult(message.id, {
        outcome: "sent",
        delivery: NOTICE_DELIVERY.STARTED,
        messageId: found.message_id,
        runId: found.run_id,
      });
    }
    if (!(yield* claimMessage(message.id))) return null;
    if (!T3_THREAD_ID.test(message.thread_id)) {
      return yield* markMessageResult(message.id, {
        outcome: "failed",
        errorKind: NOTICE_ERROR_KIND.THREAD_NOT_FOUND,
        reason: `'${message.thread_id}' is not a T3 thread id`,
      });
    }
    return yield* markMessageResult(message.id, yield* sendTo(message.thread_id, message.text));
  });

  return CoordinatorNotifier.of({
    deliver,
    deliverMessage: (message) =>
      deliverMessage(message).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
  });
});

export const notifierLayer = (options: CoordinatorNotifierOptions) =>
  Layer.effect(CoordinatorNotifier, make(options));
