import { resolve } from "node:path";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  CONTEXT_MODE,
  LOCAL_ENVIRONMENT,
  NfError,
  attachArtifact,
  attemptLiveness,
  autoBlockQuotaRoute,
  detachArtifact,
  isNfError,
  loadProjectConfig,
  repairStart,
  resolveAttemptRoute,
  t3StatePath,
} from "@nf/core";
import type { AttemptAttachment, AttemptPatch } from "@nf/core";
import { UsageError, parse } from "../args.ts";
import { Cli } from "../context.ts";
import { attachmentLine, attemptDetail, livenessText, uiEvidenceHint } from "../format.ts";
import { dispatchTimeoutMinutes, machinePolicy } from "../policy-read.ts";
import { loadCachedPrices } from "../prices.ts";
import { pullRequestUrl } from "../pull-request.ts";
import { report } from "./attempt-report.ts";

/** `--add-check` JSON: command and result are required text. */
const CheckInput = Schema.Struct({
  command: Schema.String,
  result: Schema.String,
  detail: Schema.optional(Schema.NullOr(Schema.String)),
});
const decodeCheck = Schema.decodeUnknownOption(CheckInput);

const REPAIR_OF_HINT = "--repair-of needs an attempt key such as NF-001-A1";

const repairOfValue = (value: string | undefined) => {
  if (value === undefined) return Effect.undefined;
  const key = value.trim();
  return key === ""
    ? Effect.fail(new UsageError({ message: REPAIR_OF_HINT }))
    : Effect.succeed(key);
};

/** Naming any of these says how to run the repair; without them it continues the repaired attempt. */
const REPAIR_CHOICES = ["kind", "mechanism", "context-mode", "source-thread"] as const;

const start = Effect.fn("cli.attempt.start")(function* (argv: string[]) {
  const cli = yield* Cli;
  const a = yield* parse(argv, {
    kind: { type: "string" },
    mechanism: { type: "string" },
    provider: { type: "string" },
    model: { type: "string" },
    options: { type: "string" },
    profile: { type: "string" },
    strategy: { type: "string" },
    "coordinator-model": { type: "string" },
    reason: { type: "string" },
    "context-mode": { type: "string" },
    "source-thread": { type: "string" },
    "repair-of": { type: "string" },
    branch: { type: "string" },
    override: { type: "boolean" },
    "client-request-id": { type: "string" },
    "base-commit": { type: "string" },
    "environment-id": { type: "string" },
  }).pipe(
    // node's parseArgs names the option in its own wording; only that prefix is this option's
    // error, so a misspelled `--repair-off` stays an unknown option.
    Effect.catchIf(
      (err) => err.message.startsWith("Option '--repair-of"),
      () => Effect.fail(new UsageError({ message: REPAIR_OF_HINT })),
    ),
  );
  const store = yield* cli.store;
  const project = yield* cli.project;
  const taskRef = yield* a.pos(0, "task");
  const task = yield* store.getTask(project.id, taskRef);
  const repairOf = yield* repairOfValue(a.str("repair-of"));
  const policy = yield* machinePolicy(cli.home);
  const repair =
    repairOf === undefined || REPAIR_CHOICES.some((flag) => a.has(flag))
      ? null
      : yield* cli.withStore(
          repairStart({
            task,
            repairOf,
            root: project.root_path,
            baseCommit: a.str("base-commit"),
            actor: yield* a.actor("coordinator"),
          }),
        );
  const contextMode = repair?.contextMode ?? a.str("context-mode");
  const kind = repair?.kind ?? (yield* a.need("kind"));
  // A reuse start continues the route the finished attempt ran, which the store inherits.
  const resolvesRoute =
    contextMode !== CONTEXT_MODE.REUSE &&
    a.str("provider") === undefined &&
    a.str("model") === undefined;
  const route = resolvesRoute
    ? yield* cli.withStore(
        Effect.flatMap(loadCachedPrices(cli.home, cli.env), (prices) =>
          resolveAttemptRoute({
            policy,
            explicitProfile: a.str("profile") ?? null,
            taskProfile: task.profile,
            kind,
            environment: a.str("environment-id") ?? LOCAL_ENVIRONMENT,
            prices,
            now: new Date(),
          }),
        ),
      )
    : null;
  const resolved = route?.route ?? null;
  const neverReuseFor =
    contextMode === CONTEXT_MODE.REUSE
      ? (policy?.context_transfer.never_reuse_for ?? [])
      : undefined;
  const evidenceThemes = task.ui
    ? (yield* loadProjectConfig(cli.home, project.prefix)).themes
    : null;
  const created = yield* store
    .startAttempt(project.id, taskRef, {
      kind,
      mechanism: repair?.mechanism ?? (yield* a.need("mechanism")),
      provider: a.str("provider") ?? resolved?.provider,
      model: a.str("model") ?? resolved?.model,
      options: a.has("options") ? yield* a.json("options") : (resolved?.options ?? undefined),
      profile: route?.profile ?? a.str("profile") ?? repair?.profile,
      strategy: a.str("strategy"),
      coordinatorModel: a.str("coordinator-model"),
      reason: a.str("reason"),
      contextMode,
      sourceThread: repair?.sourceThread ?? a.str("source-thread"),
      neverReuseFor,
      repairOf,
      branch: a.str("branch") ?? repair?.branch,
      limits: policy?.limits ?? null,
      routeUnresolved: route?.reason ?? null,
      override: a.bool("override"),
      clientRequestId: a.str("client-request-id"),
      baseCommit: a.str("base-commit") ?? repair?.baseCommit,
      environmentId: a.str("environment-id") ?? repair?.environmentId,
      actor: yield* a.actor("coordinator"),
    })
    .pipe(
      Effect.catchIf(
        (err) => isNfError(err) && err.code === "route_required",
        (err) => Effect.fail(new UsageError({ message: err.message })),
      ),
      Effect.catchIf(
        (err) => isNfError(err) && err.code === "reuse_refused" && repair?.refusalHint != null,
        (err) =>
          Effect.fail(
            new NfError({
              code: "reuse_refused",
              message: `${err.message}; ${repair?.refusalHint ?? ""}`,
            }),
          ),
      ),
    );
  // human output is the key and the client request id the coordinator may pass on dispatch
  yield* cli.emit(created, () => `${created.key}  ${created.client_request_id ?? "—"}`);
  if (repair !== null) {
    cli.io.err(
      `note: ${created.key} continues ${repair.source} in thread ${repair.sourceThread}, from base ${created.base_commit ?? "—"}\n`,
    );
  }
  if (evidenceThemes !== null) {
    yield* Effect.sync(() => cli.io.err(uiEvidenceHint(created.key, evidenceThemes)));
  }
});

const update = Effect.fn("cli.attempt.update")(function* (argv: string[]) {
  const cli = yield* Cli;
  const a = yield* parse(argv, {
    status: { type: "string" },
    "thread-id": { type: "string" },
    "thread-link": { type: "string" },
    "t3-task-id": { type: "string" },
    "environment-id": { type: "string" },
    "executed-model": { type: "string" },
    worktree: { type: "string" },
    branch: { type: "string" },
    pr: { type: "string" },
    "diff-location": { type: "string" },
    "add-fallback": { type: "string", multiple: true },
    "add-commit": { type: "string", multiple: true },
    "add-check": { type: "string", multiple: true },
  });
  const patch: AttemptPatch = { actor: yield* a.actor("coordinator") };
  const project = yield* cli.project;
  if (a.has("status")) patch.status = a.str("status");
  const map = [
    ["thread-id", "thread_id"],
    ["thread-link", "thread_link"],
    ["t3-task-id", "t3_task_id"],
    ["environment-id", "environment_id"],
    ["executed-model", "executed_model"],
    ["worktree", "worktree"],
    ["branch", "branch"],
    ["diff-location", "diff_location"],
  ] as const;
  for (const [flag, col] of map) if (a.has(flag)) patch[col] = a.str(flag);
  if (a.has("pr")) {
    const raw = a.str("pr") ?? "";
    patch.pr_url = raw.trim().length === 0 ? null : yield* pullRequestUrl(raw, project);
  }
  patch.addFallback = yield* a.jsons("add-fallback");
  patch.addCommits = a.strs("add-commit");
  patch.addChecks = yield* Effect.forEach(yield* a.jsons("add-check"), (c) =>
    Option.match(decodeCheck(c), {
      onNone: () =>
        Effect.fail(
          new UsageError({
            message: '--add-check needs JSON like {"command":"bun test","result":"pass"}',
          }),
        ),
      onSome: (o) =>
        Effect.succeed({ command: o.command, result: o.result, detail: o.detail ?? null }),
    }),
  );
  const store = yield* cli.store;
  const updated = yield* store.updateAttempt(project.id, yield* a.pos(0, "attempt"), patch);
  return yield* cli.emit(updated, () => `${updated.key}  ${updated.status}`);
});

const finish = Effect.fn("cli.attempt.finish")(function* (argv: string[]) {
  const cli = yield* Cli;
  const a = yield* parse(argv, {
    status: { type: "string" },
    outcome: { type: "string" },
    "failure-class": { type: "string" },
    "failure-detail": { type: "string" },
    "retry-at": { type: "string" },
    "last-verified": { type: "string" },
    remaining: { type: "string" },
    override: { type: "boolean" },
    reason: { type: "string" },
  });
  const store = yield* cli.store;
  const project = yield* cli.project;
  const override = yield* a.overrideReason();
  const done = yield* store.finishAttempt(project.id, yield* a.pos(0, "attempt"), {
    status: yield* a.need("status"),
    outcome: a.str("outcome"),
    failure_class: a.str("failure-class"),
    failure_detail: a.str("failure-detail"),
    retry_at: a.str("retry-at"),
    last_verified: a.str("last-verified"),
    remaining: a.str("remaining"),
    actor: yield* a.actor("coordinator"),
    ...(override === undefined ? {} : { override: true, reason: override }),
  });
  if (done.reviewBlock !== null) cli.io.err(`note: ${done.reviewBlock}\n`);
  yield* cli.withStore(
    autoBlockQuotaRoute({
      home: cli.home,
      machine: store.machine,
      attempt: done.attempt,
      failureClass: done.attempt.failure_class,
      failureDetail: done.attempt.failure_detail,
      now: new Date(),
    }),
  );
  yield* cli.emit(done.attempt, () => `${done.attempt.key}  ${done.attempt.status}`);
});

/**
 * Judge the project's live attempts from T3's projections. Read-only by default; `--apply` only
 * records a gone thread as `unknown`, a finished failure as `failed`, and a dispatch that never got
 * a thread within the dispatch timeout as `failed` with `dispatch_lost`.
 */
const reconcile = Effect.fn("cli.attempt.reconcile")(function* (argv: string[]) {
  const cli = yield* Cli;
  const a = yield* parse(
    argv,
    { "stall-minutes": { type: "string" }, apply: { type: "boolean" } },
    0,
  );
  const stallMinutes = yield* a.int("stall-minutes");
  if (stallMinutes === 0) {
    return yield* new UsageError({ message: "--stall-minutes must be positive" });
  }
  const project = yield* cli.project;
  const judged = yield* cli.withStore(
    attemptLiveness(project.id, {
      t3State: t3StatePath(cli.env),
      stallMinutes,
      dispatchTimeoutMinutes: yield* dispatchTimeoutMinutes(cli.home),
      apply: a.bool("apply"),
    }),
  );
  return yield* cli.emit(judged, () => livenessText(project, judged));
});

const show = Effect.fn("cli.attempt.show")(function* (argv: string[]) {
  const cli = yield* Cli;
  const a = yield* parse(argv, { reports: { type: "boolean" }, attachments: { type: "boolean" } });
  const key = yield* a.pos(0, "attempt");
  const store = yield* cli.store;
  const project = yield* cli.project;
  const at = yield* store.getAttempt(project.id, key);
  const reports = yield* store.listReports(project.id, key);
  const attachments = a.bool("attachments")
    ? yield* store.listAttachments(project.id, key)
    : undefined;
  yield* cli.emit(
    { ...at, reports, ...(attachments === undefined ? {} : { attachments }) },
    () =>
      attemptDetail(at, a.bool("reports") ? reports : null) +
      (attachments === undefined
        ? ""
        : `\nattachments:\n${attachments.map((item) => `  ${attachmentLine(item)}`).join("\n")}`),
  );
});

const attach = Effect.fn("cli.attempt.attach")(function* (argv: string[]) {
  const cli = yield* Cli;
  const a = yield* parse(argv, {
    file: { type: "string" },
    kind: { type: "string" },
    theme: { type: "string" },
    name: { type: "string" },
  });
  const project = yield* cli.project;
  const file = resolve(cli.cwd, yield* a.need("file"));
  const attachment: AttemptAttachment = yield* cli.withStore(
    attachArtifact(project.id, yield* a.pos(0, "attempt"), {
      home: cli.home,
      file,
      kind: a.str("kind"),
      theme: a.str("theme"),
      name: a.str("name"),
      actor: yield* a.actor("worker"),
    }),
  );
  yield* cli.emit(attachment, () => attachmentLine(attachment));
});

const detach = Effect.fn("cli.attempt.detach")(function* (argv: string[]) {
  const cli = yield* Cli;
  const a = yield* parse(
    argv,
    {
      "delete-file": { type: "boolean" },
    },
    2,
  );
  const project = yield* cli.project;
  const removed: readonly AttemptAttachment[] = yield* cli.withStore(
    detachArtifact(project.id, yield* a.pos(0, "attempt"), {
      home: cli.home,
      reference: yield* a.pos(1, "attachment"),
      deleteFile: a.bool("delete-file"),
      actor: yield* a.actor("worker"),
    }),
  );
  yield* cli.emit(removed, () =>
    removed.map((attachment) => `detached ${attachmentLine(attachment)}`).join("\n"),
  );
});

export const attempt = Effect.fn("cli.attempt")(function* (argv: string[]) {
  const [sub, ...rest] = argv;
  switch (sub) {
    case "start":
      return yield* start(rest);
    case "update":
      return yield* update(rest);
    case "finish":
      return yield* finish(rest);
    case "report":
      return yield* report(rest);
    case "reconcile":
      return yield* reconcile(rest);
    case "attach":
      return yield* attach(rest);
    case "detach":
      return yield* detach(rest);
    case "show":
      return yield* show(rest);
    default:
      return yield* new UsageError({
        message: `unknown attempt command '${sub ?? ""}' (start|update|finish|report|reconcile|attach|detach|show)`,
      });
  }
});
