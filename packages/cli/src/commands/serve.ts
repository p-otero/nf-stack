import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { join, resolve, sep } from "node:path";
import { homedir } from "node:os";
import * as Effect from "effect/Effect";
import {
  NfError,
  artifactMimeType,
  boardCache,
  boardData,
  errorText,
  isNfError,
  loadMachineConfig,
  locationCache,
  renderBoardSource,
  syncReportOf,
  t3StatePath,
  usageSyncScheduler,
} from "@nf/core";
import type { BoardCache, BoardPageData, LocationCache, SyncReport, SyncScheduler } from "@nf/core";
import { UsageError, parse, portValue } from "../args.ts";
import { boardTemplate } from "../board-page.ts";
import { COMMAND_SPECS } from "../command-specs.ts";
import { Cli } from "../context.ts";
import { loadCachedPrices } from "../prices.ts";
import { version } from "../version.ts";
import {
  SERVE_COMMANDS,
  afterBackgroundEnd,
  backgroundEnd,
  homeOf,
  startInBackground,
} from "./serve-background.ts";
import { admit, privateAccess } from "./serve-access.ts";
import { privateCommand } from "./serve-private.ts";
import { boardEntry } from "./serve-tailnet.ts";
import { bind, bindInBackground } from "./serve-bind.ts";
import { serveGit } from "./serve-git.ts";
import {
  DEFAULT_BOARD_PORT,
  HEALTH_API,
  HOST,
  boardUrl,
  homeMismatch,
  ownHealth,
  sameHome,
} from "./serve-health.ts";
import type { Health } from "./serve-health.ts";
import { ifNoneMatch, json, notModified, send, sendJson } from "./serve-http.ts";
import { BACKGROUND_SERVER_FLAG } from "./serve-launch.ts";
import { endStart, logLine, reportCrashes } from "./serve-state.ts";
import { SYNC_PATH, serveSync } from "./serve-sync.ts";
import {
  NOTICE_RETRY_PATH,
  TASK_ACTION_PATH,
  noticeDelivery,
  serveNoticeRetry,
  serveTaskAction,
  writeGuard,
} from "./serve-write.ts";
import type { TaskActionContext, WriteGuard } from "./serve-write.ts";
import {
  ANSWERS_PATH,
  MESSAGE_RETRY_PATH,
  QUESTIONS_PATH,
  serveAnswers,
  serveMessageRetry,
  serveQuestions,
} from "./serve-answers.ts";
import type { AnswerContext } from "./serve-answers.ts";

const BOARD_API = "/api/board";
const TASKS_API = "/api/tasks";
const ARTIFACT_BASE = "/artifacts";
const ARTIFACT_PATH = /^\/artifacts\/([A-Za-z0-9]+)$/;

interface ServeContext {
  readonly cli: Cli["Service"];
  /** Read once: after an update the manifest on disk no longer describes this process. */
  readonly health: Health;
  /** The live page: the prebuilt bundle pointed at this server's API. */
  readonly page: string;
  /** PR facts and git answers kept between polls, so only a cold board waits for them. */
  readonly locations: LocationCache;
  /** Telemetry kept between polls while the store has not changed. */
  readonly boardCache: BoardCache;
  /** The telemetry sync behind the board: its schedule, the refresh route and the tab's progress. */
  readonly scheduler: SyncScheduler;
  /** One send of a coordinator notice, through t3 on this machine. */
  readonly deliverNotice: TaskActionContext["deliverNotice"];
  /** One send of a message of answers, through t3 on this machine. */
  readonly deliverMessage: AnswerContext["deliverMessage"];
}

/**
 * What the ETag covers: the board's data. The render time is not data, so it is zeroed out: a
 * snapshot's `generatedAt`, and the range an empty telemetry view falls back to. The sync's live
 * half (a pass running, its failure or its skip) belongs to this process, not to the store, so it
 * stays out too; the last pass that wrote the store is data and stays in.
 */
const etagPayload = (data: BoardPageData) => ({
  ...data,
  generatedAt: "",
  sync: { ...data.sync, running: false, error: null, skipped: null },
  telemetry: {
    strategy: { ...data.telemetry.strategy, range: { from: "", to: "" } },
    model: { ...data.telemetry.model, range: { from: "", to: "" } },
    coordinator: { ...data.telemetry.coordinator, range: { from: "", to: "" } },
  },
});

const dataEtag = (data: BoardPageData): string =>
  `"${createHash("sha256")
    .update(json(etagPayload(data)))
    .digest("hex")}"`;

const asNfError = (error: unknown): NfError =>
  isNfError(error) ? error : new NfError({ code: "serve_failed", message: errorText(error) });

const methodNotAllowed = (
  req: IncomingMessage,
  res: ServerResponse,
  allow: string,
  error: string,
): void => sendJson(req, res, 405, { error }, { Allow: allow });

/** What this server's schedule last did: the tab's progress and the failure it shows inline. */
const syncReport = (scheduler: SyncScheduler): Promise<SyncReport> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const running = yield* scheduler.running;
      const last = yield* scheduler.last;
      return syncReportOf(running, last);
    }),
  );

async function serveBoard(
  context: ServeContext,
  req: IncomingMessage,
  res: ServerResponse,
  ref: string | null,
): Promise<void> {
  const { cli } = context;
  const store = await Effect.runPromise(cli.store);
  const projects = await Effect.runPromise(store.listProjects());
  const selected =
    ref === null
      ? null
      : (projects.find((project) => project.prefix === ref.toUpperCase()) ?? null);
  if (ref !== null && selected === null) {
    const known = projects.map((project) => project.prefix).join(", ") || "none";
    return sendJson(req, res, 404, {
      error: `project '${ref}' is not registered (known: ${known})`,
    });
  }
  const sync = await syncReport(context.scheduler);
  const data = await Effect.runPromise(
    cli.withStore(
      boardData({
        projectId: selected?.id ?? null,
        at: new Date().toISOString(),
        home: cli.home,
        t3State: t3StatePath(cli.env),
        artifactBase: ARTIFACT_BASE,
        prices: await Effect.runPromise(loadCachedPrices(cli.home, cli.env)),
        readPullRequest: context.locations.readPullRequest,
        gitProbe: context.locations.gitProbe,
        sync,
        cache: context.boardCache,
      }),
    ),
  );
  const etag = dataEtag(data);
  if (ifNoneMatch(req, etag)) return notModified(res, etag);
  sendJson(req, res, 200, data, {
    "Cache-Control": "no-store",
    ETag: etag,
  });
}

async function serveArtifact(
  cli: Cli["Service"],
  req: IncomingMessage,
  res: ServerResponse,
  id: string,
): Promise<void> {
  const store = await Effect.runPromise(cli.store);
  const attachment = await Effect.runPromise(store.findAttachment(id));
  if (attachment === null) {
    return sendJson(req, res, 404, { error: `attachment '${id}' is not recorded` });
  }
  const root = resolve(cli.home, "artifacts");
  const path = resolve(attachment.path);
  if (!path.startsWith(`${root}${sep}`)) {
    return sendJson(req, res, 404, { error: `attachment '${id}' is outside the artifact tree` });
  }
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch {
    return sendJson(req, res, 404, { error: `attachment '${id}' cannot be read` });
  }
  const etag = `"${attachment.sha256}"`;
  if (ifNoneMatch(req, etag)) return notModified(res, etag);
  send(res, 200, bytes, {
    "Content-Type": artifactMimeType(path) ?? "application/octet-stream",
    "Cache-Control": "private, max-age=3600",
    ETag: etag,
  });
}

async function answer(
  context: ServeContext,
  guard: WriteGuard,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const admission = await admit(guard.access, guard.port, req);
  if (!admission.admitted) return sendJson(req, res, admission.status, { error: admission.error });
  const url = new URL(req.url ?? "/", `http://${HOST}`);
  if (url.pathname === SYNC_PATH) {
    if (req.method !== "POST") {
      return methodNotAllowed(req, res, "POST", "the telemetry sync answers POST only");
    }
    return serveSync(context, guard, req, res);
  }
  const taskAction = TASK_ACTION_PATH.exec(url.pathname);
  if (taskAction !== null) {
    const taskRef = taskAction[1];
    const action = taskAction[2];
    if (req.method !== "POST") {
      return methodNotAllowed(req, res, "POST", "review actions answer POST only");
    }
    if (taskRef === undefined || (action !== "accept" && action !== "reject")) {
      return sendJson(req, res, 404, { error: `'${url.pathname}' is not an nf serve route` });
    }
    return serveTaskAction(context, guard, req, res, taskRef, action);
  }
  if (url.pathname === ANSWERS_PATH) {
    if (req.method !== "POST") {
      return sendJson(req, res, 405, { error: "answers are sent with POST" }, { Allow: "POST" });
    }
    return serveAnswers(context, guard, req, res);
  }
  const messageRetry = MESSAGE_RETRY_PATH.exec(url.pathname);
  if (messageRetry !== null) {
    const messageId = messageRetry[1];
    if (req.method !== "POST") {
      return methodNotAllowed(req, res, "POST", "message retries answer POST only");
    }
    if (messageId === undefined) {
      return sendJson(req, res, 404, { error: `'${url.pathname}' is not an nf serve route` });
    }
    return serveMessageRetry(context, guard, req, res, messageId);
  }
  const noticeRetry = NOTICE_RETRY_PATH.exec(url.pathname);
  if (noticeRetry !== null) {
    const taskRef = noticeRetry[1];
    const noticeId = noticeRetry[2];
    if (req.method !== "POST") {
      return methodNotAllowed(req, res, "POST", "notice retries answer POST only");
    }
    if (taskRef === undefined || noticeId === undefined) {
      return sendJson(req, res, 404, { error: `'${url.pathname}' is not an nf serve route` });
    }
    return serveNoticeRetry(context, guard, req, res, taskRef, noticeId);
  }
  if (req.method !== "GET") {
    return methodNotAllowed(req, res, "GET", "nf serve answers GET only");
  }
  if (url.pathname === "/") {
    return send(res, 200, context.page, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    });
  }
  if (url.pathname === HEALTH_API) return sendJson(req, res, 200, context.health);
  if (url.pathname === BOARD_API) {
    return serveBoard(context, req, res, url.searchParams.get("project"));
  }
  if (url.pathname === QUESTIONS_PATH) return serveQuestions(context.cli, req, res, url);
  if (
    await serveGit(
      { cli: context.cli, readPullRequest: context.locations.readPullRequest },
      req,
      res,
      url,
    )
  ) {
    return;
  }
  const artifact = ARTIFACT_PATH.exec(url.pathname);
  if (artifact !== null) {
    const id = artifact[1];
    if (id !== undefined) return serveArtifact(context.cli, req, res, id);
  }
  return sendJson(req, res, 404, { error: `'${url.pathname}' is not an nf serve route` });
}

const failResponse = (req: IncomingMessage, res: ServerResponse, error: unknown): void => {
  if (res.headersSent) res.end();
  else sendJson(req, res, 500, { error: errorText(error) });
};

/** Read the next PR facts and git answers after a response, so no poll waits for them. */
function refreshLocations(locations: LocationCache): void {
  void Effect.runPromise(locations.refresh).catch(() => undefined);
}

const waitForSignal = Effect.callback<"signal">((resume) => {
  const stop = () => resume(Effect.succeed("signal"));
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  return Effect.sync(() => {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  });
});

const close = (server: Server) =>
  Effect.callback<void>((resume) => {
    server.closeAllConnections();
    server.close(() => resume(Effect.void));
  });

export const serve = Effect.fn("cli.serve")(function* (argv: string[]) {
  const cli = yield* Cli;
  const [first = "", ...rest] = argv;
  if (first === "status" || first === "stop") return yield* SERVE_COMMANDS[first](rest);
  const a = yield* parse(argv, COMMAND_SPECS.serve, 0);
  const privateMode = a.str("private");
  if (privateMode !== undefined) {
    if (a.has("port") || a.bool("background")) {
      return yield* new UsageError({
        message: "--private takes no --port or --background: it follows the board's port",
      });
    }
    return yield* privateCommand(privateMode);
  }
  const port = yield* portValue(a.str("port"), DEFAULT_BOARD_PORT, 0);
  if (a.bool("background")) {
    return yield* startInBackground(a.has("port") ? port : null, a.bool("unless-stopped"));
  }
  const loaded = a.str(BACKGROUND_SERVER_FLAG);
  const background = loaded !== undefined;
  if (background) reportCrashes(cli.home);
  const health = ownHealth({ version: version(), nfHome: cli.home, background });
  const token = randomBytes(32).toString("base64url");
  const page = renderBoardSource(yield* boardTemplate, {
    kind: "live",
    api: BOARD_API,
    actions: TASKS_API,
    token,
  });
  const machine = yield* loadMachineConfig(cli.home);
  const notices = noticeDelivery(cli);
  const scheduler = yield* usageSyncScheduler({
    t3State: t3StatePath(cli.env),
    piSessions: cli.env["NF_PI_SESSIONS"] ?? join(homedir(), ".pi", "agent", "sessions"),
    prices: loadCachedPrices(cli.home, cli.env),
    intervalMs: machine.syncIntervalMs,
    tick: notices.drain,
    provideStore: cli.withStore,
  });
  const context: ServeContext = {
    cli,
    health,
    page,
    locations: locationCache(),
    boardCache: boardCache(),
    scheduler,
    deliverNotice: notices.deliverNotice,
    deliverMessage: notices.deliverMessage,
  };
  const home = homeOf(cli);
  const tailscale = { env: cli.env };
  const guard = writeGuard(token, port, privateAccess(home, tailscale));
  const server = createServer((req, res) => {
    void answer(context, guard, req, res)
      .catch((error: unknown) => failResponse(req, res, error))
      .then(() => refreshLocations(context.locations));
  });
  server.on("listening", () => {
    const address = server.address();
    if (typeof address === "object" && address !== null) guard.port = address.port;
  });
  const bound = yield* Effect.tryPromise({
    try: () => (background ? bindInBackground(server, port, health) : bind(server, port)),
    catch: asNfError,
  });
  if (background) endStart(cli.home);
  guard.port = bound.port;
  const url = boardUrl(bound.port);
  if (bound.running !== null) {
    if (!sameHome(bound.running.nfHome, cli.home)) {
      return yield* homeMismatch(bound.port, bound.running.nfHome);
    }
    yield* cli.emit(
      { url, port: bound.port, reused: true },
      () => `nf serve: already running at ${url}`,
    );
    return yield* Effect.void;
  }
  yield* cli.emit(
    { url, port: bound.port, reused: false },
    () => `nf serve: ${url} (live board with review actions and telemetry sync, ${HOST} only)`,
  );
  const entry = boardEntry(home, tailscale, background, (line) =>
    background ? logLine(home, line) : cli.io.err(`note: ${line}\n`),
  );
  entry.claim(bound.port);
  const ended = yield* Effect.scoped(
    Effect.gen(function* () {
      yield* scheduler.start;
      const reason = yield* background
        ? Effect.raceFirst(waitForSignal, backgroundEnd(cli.home, loaded))
        : waitForSignal;
      yield* Effect.promise(entry.release);
      yield* close(server);
      return reason;
    }),
  );
  if (background) yield* afterBackgroundEnd(ended, bound.port);
  return yield* Effect.void;
});
