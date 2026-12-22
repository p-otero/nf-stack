import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import {
  statSync,
  existsSync,
  mkdirSync,
  readdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { fakeT3 } from "../../core/test/fake-t3.ts";
import type { FakeT3 } from "../../core/test/fake-t3.ts";

// `nf serve` runs the real nf under *node*, like the rest of the CLI tests.
const NODE = process.env["NF_TEST_NODE"] ?? "node";
const BIN = join(import.meta.dir, "..", "bin", "nf.js");
const FIXTURES = join(import.meta.dir, "..", "..", "core", "test", "fixtures");
const ABSENT_T3 = join(FIXTURES, "statev2-absent.sqlite");
// A serve that syncs reads the machine's sources: tests point both at invented ones.
const ABSENT_PI = join(FIXTURES, "pi-sessions-absent");
// No test in this file may run the machine's real t3; the notice tests point NF_T3_CLI at a fake.
const MISSING_T3_CLI = join(FIXTURES, "absent-t3-command");

setDefaultTimeout(120_000);

const dirs: string[] = [];
const children: ChildProcess[] = [];

afterEach(async () => {
  while (children.length > 0) {
    const child = children.pop() as ChildProcess;
    child.kill();
    await new Promise<void>((resume) => {
      if (child.exitCode !== null) return resume();
      child.once("exit", () => resume());
      setTimeout(() => resume(), 5_000);
    });
  }
  while (dirs.length > 0)
    rmSync(dirs.pop() as string, { recursive: true, force: true, maxRetries: 5 });
});

function tmp(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

const GIT_IDENTITY = {
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.test",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.test",
};

function git(cwd: string, args: string[]): string {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...GIT_IDENTITY },
  });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout.trim();
}

function repo(name: string): string {
  const dir = tmp(`nf-serve-${name}-`);
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["remote", "add", "origin", `https://github.com/example/${name}.git`]);
  return dir;
}

interface Run {
  code: number;
  out: string;
  err: string;
}

function nf(home: string, cwd: string, args: string[], env: Record<string, string> = {}): Run {
  const result = spawnSync(NODE, [BIN, ...args], {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      NF_HOME: home,
      NF_T3_STATE: ABSENT_T3,
      NF_PI_SESSIONS: ABSENT_PI,
      NF_T3_CLI: MISSING_T3_CLI,
      T3CODE_THREAD_ID: "",
      ...env,
    },
  });
  return { code: result.status ?? -1, out: result.stdout, err: result.stderr };
}

/** A project registered under `prefix` with one todo task, returning its checkout. */
function project(home: string, name: string, prefix: string, title: string): string {
  const cwd = repo(name);
  const init = nf(home, cwd, ["init", "--prefix", prefix]);
  if (init.code !== 0) throw new Error(`nf init failed: ${init.err}`);
  const added = nf(home, cwd, [
    "task",
    "add",
    "--title",
    title,
    "--goal",
    "g",
    "--acceptance",
    "a",
  ]);
  if (added.code !== 0) throw new Error(`nf task add failed: ${added.err}`);
  return cwd;
}

interface Starting {
  readonly child: ChildProcess;
  /** Resolves with the origin the server printed, which is also its readiness. */
  origin(): Promise<string>;
  run(): Promise<Run>;
}

function startServe(home: string, args: string[], env: Record<string, string> = {}): Starting {
  const child = spawn(NODE, [BIN, "serve", ...args], {
    cwd: home,
    env: {
      ...process.env,
      NF_HOME: home,
      NF_T3_STATE: ABSENT_T3,
      NF_PI_SESSIONS: ABSENT_PI,
      NF_T3_CLI: MISSING_T3_CLI,
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  let out = "";
  let err = "";
  let found: string | null = null;
  const waiting: ((origin: string) => void)[] = [];
  const read = () => {
    const match = /http:\/\/localhost:(\d+)\//.exec(out);
    if (match?.[1] === undefined || found !== null) return;
    found = `http://127.0.0.1:${match[1]}`;
    for (const resume of waiting) resume(found);
  };
  child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
    out += chunk;
    read();
  });
  child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
    err += chunk;
  });
  const run = new Promise<Run>((resume) => {
    child.once("exit", (code) => resume({ code: code ?? -1, out, err }));
  });
  return {
    child,
    origin: () =>
      new Promise<string>((resume, reject) => {
        if (found !== null) return resume(found);
        waiting.push(resume);
        setTimeout(() => reject(new Error(`nf serve printed no URL: ${out}${err}`)), 60_000);
      }),
    run: () => run,
  };
}

interface Served {
  readonly child: ChildProcess;
  readonly origin: string;
  readonly port: number;
  run(): Promise<Run>;
}

async function serve(
  home: string,
  args: string[] = ["--port", "0"],
  env: Record<string, string> = {},
) {
  const starting = startServe(home, args, env);
  const origin = await starting.origin();
  return {
    child: starting.child,
    origin,
    port: Number(new URL(origin).port),
    run: () => starting.run(),
  } satisfies Served;
}

interface Attachment {
  id: string;
  src: string;
  srcDark?: string;
  href: string;
}

interface Payload {
  tasks: {
    id: string;
    project: string;
    status: string;
    updatedAt: string;
    attempts: { id: string; commits?: string[] }[];
    awaitingApproval?: boolean;
    decisionNeeded?: string;
    labels?: string[];
    acceptance?: { text: string; result: string; evidence?: string }[];
    attachments?: Attachment[];
    notice?: {
      id: string;
      state: string;
      delivery: string | null;
      reason: string | null;
    };
  }[];
  project: string | null;
  projects: { prefix: string; name: string }[];
  stages: { id: string }[];
  telemetry: { strategy: { rows: unknown[] } };
  sync: {
    lastRunAt: string | null;
    running: boolean;
    error: string | null;
    skipped: string | null;
  };
  generatedAt: string;
  timeZone: string;
}

function board(origin: string, ref?: string): Promise<Response> {
  return fetch(`${origin}/api/board${ref === undefined ? "" : `?project=${ref}`}`);
}

async function payloadOf(origin: string, ref?: string): Promise<Payload> {
  const response = await board(origin, ref);
  expect(response.status).toBe(200);
  return (await response.json()) as Payload;
}

interface Shown {
  readonly attempt: string | null;
  readonly commit: string | null;
  readonly updatedAt: string;
}

/** What a board opened now shows of a task, as its page sends it back with a decision. */
async function shownOf(origin: string, key: string): Promise<Shown> {
  const task = (await payloadOf(origin)).tasks.find((candidate) => candidate.id === key);
  if (task === undefined) throw new Error(`${key} is not on the board`);
  return {
    attempt: task.attempts.at(-1)?.id ?? null,
    commit:
      task.attempts.findLast((attempt) => (attempt.commits ?? []).length > 0)?.commits?.at(-1) ??
      null,
    updatedAt: task.updatedAt,
  };
}

const decision = async (origin: string, key: string, comment?: string): Promise<string> =>
  JSON.stringify({
    shown: await shownOf(origin, key),
    ...(comment === undefined ? {} : { comment }),
  });

/** A 1x1 PNG; the board only needs an image extension and bytes. */
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000002000100ffff03000006000557bfabd40000000049454e44ae426082",
  "hex",
);

describe("nf serve", () => {
  test("serves the page and answers the board API with the snapshot's views", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "alpha", "AL", "Alpha task");
    const served = await serve(home);

    const page = await fetch(`${served.origin}/`);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toContain("text/html");
    const html = await page.text();
    expect(html).toContain('id="board-source"');
    const source = JSON.parse(
      /<script type="application\/json" id="board-source">([\s\S]*?)<\/script>/.exec(html)?.[1] ??
        "null",
    ) as { kind: string; api: string; actions: string; token: string };
    expect(source.kind).toBe("live");
    expect(source.api).toBe("/api/board");
    expect(source.actions).toBe("/api/tasks");
    expect(source.token).toMatch(/^[A-Za-z0-9_-]{32,}$/);
    expect(html).not.toContain('id="board-data"');

    const jsonOnly = nf(home, cwd, ["board", "--json-only"]);
    expect(jsonOnly.code).toBe(0);
    const snapshot = JSON.parse(readFileSync(jsonOnly.out.trim(), "utf8")) as Payload["tasks"];

    const payload = await payloadOf(served.origin, "AL");
    expect(payload.tasks).toEqual(snapshot);
    expect(payload.project).toBe("AL");
    expect(payload.projects.map((entry) => entry.prefix)).toEqual(["AL"]);
    expect(payload.stages.map((stage) => stage.id)).toEqual(["branch", "pr", "merged"]);
    expect(payload.telemetry.strategy.rows).toHaveLength(1);
    expect(new Date(payload.generatedAt).toISOString()).toBe(payload.generatedAt);
    expect(payload.timeZone.length).toBeGreaterThan(0);
  });

  test("answers 304 while the data is unchanged, and a new ETag once it changes", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "etag", "ET", "ETag task");
    const served = await serve(home);

    const first = await board(served.origin, "ET");
    expect(first.status).toBe(200);
    const etag = first.headers.get("etag") ?? "";
    expect(etag).toMatch(/^"[0-9a-f]{64}"$/);
    await first.text();

    const again = await board(served.origin, "ET");
    expect(again.status).toBe(200);
    expect(again.headers.get("etag")).toBe(etag);
    await again.text();

    const revalidated = await fetch(`${served.origin}/api/board?project=ET`, {
      headers: { "If-None-Match": etag },
    });
    expect(revalidated.status).toBe(304);
    expect(await revalidated.text()).toBe("");

    const changed = nf(home, cwd, [
      "task",
      "add",
      "--title",
      "Another task",
      "--goal",
      "g",
      "--acceptance",
      "a",
    ]);
    expect(changed.code).toBe(0);
    const after = await board(served.origin, "ET");
    expect(after.status).toBe(200);
    expect(after.headers.get("etag")).not.toBe(etag);
    await after.text();
  });

  test("gzip-compresses JSON answers when asked and keeps the ETag", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "gzip", "GZ", "Gzip task");
    writeFileSync(join(cwd, "README.md"), "# gzip\n");
    git(cwd, ["add", "README.md"]);
    git(cwd, ["commit", "-q", "-m", "First"]);
    const served = await serve(home);
    const path = "/api/board?project=GZ";

    const plain = await rawGet(served.origin, path);
    expect(plain.status).toBe(200);
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(plain.headers["vary"]).toBe("Accept-Encoding");
    expect(Number(plain.headers["content-length"])).toBe(plain.body.byteLength);
    const plainJson = plain.body.toString("utf8");
    const etag = String(plain.headers["etag"] ?? "");
    expect(etag).toMatch(/^"[0-9a-f]{64}"$/);

    const zipped = await rawGet(served.origin, path, { "Accept-Encoding": "gzip" });
    expect(zipped.status).toBe(200);
    expect(zipped.headers["content-encoding"]).toBe("gzip");
    expect(zipped.headers["etag"]).toBe(etag);
    expect(zipped.headers["vary"]).toBe("Accept-Encoding");
    expect(Number(zipped.headers["content-length"])).toBe(zipped.body.byteLength);
    expect(zipped.body.subarray(0, 2).toString("hex")).toBe("1f8b");
    const plainPayload = JSON.parse(plainJson) as Payload;
    const zippedPayload = JSON.parse(gunzipSync(zipped.body).toString("utf8")) as Payload;
    expect(zippedPayload.tasks).toEqual(plainPayload.tasks);
    expect(zippedPayload.projects).toEqual(plainPayload.projects);
    expect(zippedPayload.project).toBe(plainPayload.project);

    const notModified = await rawGet(served.origin, path, {
      "Accept-Encoding": "gzip",
      "If-None-Match": etag,
    });
    expect(notModified.status).toBe(304);
    expect(notModified.body.byteLength).toBe(0);
    expect(notModified.headers["etag"]).toBe(etag);

    const health = await rawGet(served.origin, "/api/health", { "Accept-Encoding": "gzip" });
    expect(health.status).toBe(200);
    expect(health.headers["content-encoding"]).toBe("gzip");
    expect(JSON.parse(gunzipSync(health.body).toString("utf8"))).toMatchObject({ app: "nf" });

    const plainBranches = await rawGet(served.origin, "/api/git/branches?project=GZ&repo=.");
    const branches = await rawGet(served.origin, "/api/git/branches?project=GZ&repo=.", {
      "Accept-Encoding": "gzip",
    });
    expect(branches.status).toBe(200);
    expect(branches.headers["content-encoding"]).toBe("gzip");
    expect(gunzipSync(branches.body).toString("utf8")).toBe(plainBranches.body.toString("utf8"));
    expect(JSON.parse(gunzipSync(branches.body).toString("utf8"))).toEqual([
      expect.objectContaining({ name: "main" }),
    ]);

    const refused = await rawGet(served.origin, path, { "Accept-Encoding": "gzip;q=0" });
    expect(refused.status).toBe(200);
    expect(refused.headers["content-encoding"]).toBeUndefined();
  });

  test("serves every project, and filters by the prefix it is asked for", async () => {
    const home = tmp("nf-serve-home-");
    project(home, "one", "ON", "One");
    project(home, "two", "TW", "Two");
    const served = await serve(home);

    const all = await payloadOf(served.origin);
    expect(all.project).toBeNull();
    expect(all.tasks.map((task) => task.id).toSorted()).toEqual(["ON-001", "TW-001"]);
    expect(all.projects.map((entry) => entry.prefix).toSorted()).toEqual(["ON", "TW"]);

    const one = await payloadOf(served.origin, "ON");
    expect(one.tasks.map((task) => task.id)).toEqual(["ON-001"]);
    expect(one.projects.map((entry) => entry.prefix).toSorted()).toEqual(["ON", "TW"]);

    const unknown = await board(served.origin, "ZZ");
    expect(unknown.status).toBe(404);
    expect(((await unknown.json()) as { error: string }).error).toContain("known: ON, TW");
  });

  test("serves attachment bytes over HTTP and refuses anything else", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "shots", "SH", "A screen");
    expect(nf(home, cwd, ["task", "set", "SH-001", "--ui"]).code).toBe(0);
    const started = nf(home, cwd, [
      "attempt",
      "start",
      "SH-001",
      "--kind",
      "implementation",
      "--mechanism",
      "direct",
      "--provider",
      "pi",
      "--model",
      "gpt-x",
    ]);
    expect(started.out.trim().split(/\s+/)[0]).toBe("SH-001-A1");
    writeFileSync(join(cwd, "light.png"), PNG);
    writeFileSync(join(cwd, "dark.png"), Buffer.concat([PNG, Buffer.from("dark")]));
    for (const theme of ["light", "dark"]) {
      const attached = nf(home, cwd, [
        "attempt",
        "attach",
        "SH-001-A1",
        "--file",
        `${theme}.png`,
        "--kind",
        "screenshot",
        "--theme",
        theme,
        "--name",
        "board",
      ]);
      expect(attached.code).toBe(0);
    }
    const served = await serve(home);

    const payload = await payloadOf(served.origin, "SH");
    const attachment = payload.tasks[0]?.attachments?.[0];
    expect(attachment?.src).toMatch(/^\/artifacts\/[A-Za-z0-9]+$/);
    expect(attachment?.srcDark).toMatch(/^\/artifacts\/[A-Za-z0-9]+$/);
    expect(attachment?.srcDark).not.toBe(attachment?.src);
    expect(attachment?.href).toBe(attachment?.src);

    const image = await fetch(`${served.origin}${attachment?.src}`);
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await image.arrayBuffer()).equals(PNG)).toBe(true);

    const revalidated = await fetch(`${served.origin}${attachment?.src}`, {
      headers: { "If-None-Match": image.headers.get("etag") ?? "" },
    });
    expect(revalidated.status).toBe(304);

    for (const path of [
      "/artifacts/../../nf.db",
      "/artifacts/..%2F..%2Fnf.db",
      "/artifacts/00000000000000000000000000",
      "/artifacts/",
    ]) {
      const refused = await fetch(`${served.origin}${path}`);
      expect(refused.status).toBe(404);
      expect(await refused.text()).not.toContain("SQLite format");
    }
  });

  test("reuses a running nf serve on the same NF_HOME and refuses another store", async () => {
    const home = tmp("nf-serve-home-");
    project(home, "shared", "SS", "Shared");
    const first = await serve(home);

    const second = startServe(home, ["--port", String(first.port)]);
    const secondRun = await second.run();
    expect(secondRun.code).toBe(0);
    expect(secondRun.err).toBe("");
    expect(secondRun.out).toContain("already running at");
    expect((await board(first.origin, "SS")).status).toBe(200);

    const other = tmp("nf-serve-other-");
    project(other, "other", "OT", "Other");
    const foreign = startServe(other, ["--port", String(first.port)]);
    const foreignRun = await foreign.run();
    expect(foreignRun.code).toBe(1);
    expect(foreignRun.out).toBe("");
    expect(foreignRun.err).toContain("NF_HOME");
    expect(foreignRun.err).toContain(`already running on port ${first.port}`);
  });

  test("fails clearly when another process holds the port", async () => {
    const home = tmp("nf-serve-home-");
    project(home, "held", "HD", "Held");
    const holder = createServer((_request, response) => {
      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end("not nf");
    });
    await new Promise<void>((resume) => holder.listen(0, "127.0.0.1", () => resume()));
    const port = (holder.address() as { port: number }).port;
    try {
      const refused = startServe(home, ["--port", String(port)]);
      const result = await refused.run();
      expect(result.code).toBe(1);
      expect(result.err).toContain(`port ${port} is already in use by another process`);
    } finally {
      await closeServer(holder);
    }
  });

  test("reads the store without writing to it", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "quiet", "QU", "Quiet");
    expect(
      nf(home, cwd, ["task", "add", "--title", "Second", "--goal", "g", "--acceptance", "a"]).code,
    ).toBe(0);
    const served = await serve(home);
    const before = storeState(home);

    for (const ref of [undefined, "QU"]) {
      const response = await board(served.origin, ref);
      expect(response.status).toBe(200);
      await response.text();
    }
    expect((await fetch(`${served.origin}/api/health`)).status).toBe(200);
    served.child.kill();
    await served.run();

    expect(storeState(home)).toEqual(before);
  });

  test("accepts a review only from its own page and records the user's decision", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "approve", "AP", "A screen");
    uiReview(home, cwd, "AP-001", { themes: ["light", "dark"], passing: true });
    const served = await serve(home);
    const source = await pageSource(served.origin);
    const path = "/api/tasks/AP-001/accept";

    const noToken = await post(served.origin, path, { "Content-Type": "application/json" }, "{}");
    expect(noToken.status).toBe(403);
    const wrongToken = await post(
      served.origin,
      path,
      { "Content-Type": "application/json", "X-NF-Board-Token": "not-this-servers-token" },
      "{}",
    );
    expect(wrongToken.status).toBe(403);
    const foreignOrigin = await post(
      served.origin,
      path,
      {
        "Content-Type": "application/json",
        "X-NF-Board-Token": source.token,
        Origin: "http://evil.example",
      },
      "{}",
    );
    expect(foreignOrigin.status).toBe(403);
    const noOrigin = await post(
      served.origin,
      path,
      { "Content-Type": "application/json", "X-NF-Board-Token": source.token },
      "{}",
    );
    expect(noOrigin.status).toBe(403);
    const notJson = await post(
      served.origin,
      path,
      {
        "Content-Type": "text/plain",
        "X-NF-Board-Token": source.token,
        Origin: served.origin,
      },
      "{}",
    );
    expect(notJson.status).toBe(415);
    expect(notJson.headers["access-control-allow-origin"]).toBeUndefined();

    const accepted = await post(
      served.origin,
      path,
      {
        "Content-Type": "application/json",
        "X-NF-Board-Token": source.token,
        Origin: served.origin,
      },
      await decision(served.origin, "AP-001", "Looks right"),
    );
    expect(accepted.status).toBe(200);
    expect(JSON.parse(accepted.body)).toEqual({
      key: "AP-001",
      action: "accept",
      status: "done",
      notice: { state: "no_coordinator" },
    });

    const payload = await payloadOf(served.origin, "AP");
    expect(payload.tasks[0]?.status).toBe("done");
    expect(payload.tasks[0]?.awaitingApproval).toBeUndefined();
    const recorded = storedTask(home, "AP-001");
    expect(recorded.events.map((event) => [event.kind, event.actor_role])).toContainEqual([
      "accept",
      "user",
    ]);
    expect(recorded.events.at(-1)).toMatchObject({
      kind: "accept",
      actor_role: "user",
      from_status: "review",
      to_status: "done",
    });

    const getAction = await fetch(`${served.origin}${path}`);
    expect(getAction.status).toBe(405);
    await getAction.text();
  });

  test("accepts a design task from the board once its deliverable is checked", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "design", "DG", "Design the flow");
    expect(
      nf(home, cwd, [
        "task",
        "set",
        "DG-001",
        "--kind",
        "design",
        "--acceptance",
        "The mockup covers the error state",
        "--acceptance",
        "Explicit human approval",
      ]).code,
    ).toBe(0);
    expect(nf(home, cwd, ["task", "set", "DG-001", "--status", "working"]).code).toBe(0);
    expect(
      nf(home, cwd, [
        "task",
        "set",
        "DG-001",
        "--status",
        "review",
        "--override",
        "--reason",
        "a design review carries unchecked items to the person",
      ]).code,
    ).toBe(0);
    expect(nf(home, cwd, ["task", "check", "DG-001", "--item", "1", "--result", "pass"]).code).toBe(
      0,
    );
    const served = await serve(home);
    const source = await pageSource(served.origin);
    const before = await payloadOf(served.origin, "DG");
    expect(before.tasks[0]).toMatchObject({
      status: "review",
      awaitingApproval: true,
      labels: ["Design"],
    });

    const accepted = await post(
      served.origin,
      "/api/tasks/DG-001/accept",
      {
        "Content-Type": "application/json",
        "X-NF-Board-Token": source.token,
        Origin: served.origin,
      },
      await decision(served.origin, "DG-001", "The flow is right"),
    );
    expect(accepted.status).toBe(200);
    expect(JSON.parse(accepted.body)).toEqual({
      key: "DG-001",
      action: "accept",
      status: "done",
      notice: { state: "no_coordinator" },
    });

    const after = await payloadOf(served.origin, "DG");
    expect(after.tasks[0]?.status).toBe("done");
    expect(after.tasks[0]?.acceptance).toEqual([
      expect.objectContaining({ result: "pass" }),
      expect.objectContaining({ result: "pass", evidence: "approved by the user" }),
    ]);
    const recorded = storedTask(home, "DG-001");
    expect(recorded.events).toContainEqual(
      expect.objectContaining({ kind: "check", actor_role: "user" }),
    );
    expect(recorded.events.at(-1)).toMatchObject({
      kind: "accept",
      actor_role: "user",
      from_status: "review",
      to_status: "done",
    });
  });

  test("refuses a design task from the board while a deliverable is unchecked", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "design gate", "DN", "Design the empty state");
    expect(nf(home, cwd, ["task", "set", "DN-001", "--kind", "design"]).code).toBe(0);
    expect(nf(home, cwd, ["task", "set", "DN-001", "--status", "working"]).code).toBe(0);
    expect(
      nf(home, cwd, [
        "task",
        "set",
        "DN-001",
        "--status",
        "review",
        "--override",
        "--reason",
        "a design review carries unchecked items to the person",
      ]).code,
    ).toBe(0);
    const served = await serve(home);
    const source = await pageSource(served.origin);

    const refused = await post(
      served.origin,
      "/api/tasks/DN-001/accept",
      {
        "Content-Type": "application/json",
        "X-NF-Board-Token": source.token,
        Origin: served.origin,
      },
      await decision(served.origin, "DN-001"),
    );
    expect(refused.status).toBe(409);
    expect(JSON.parse(refused.body)).toMatchObject({
      error: expect.stringContaining("acceptance not passing: #1 unverified"),
    });
    expect((await payloadOf(served.origin, "DN")).tasks[0]?.status).toBe("review");
  });

  test("rejects a review with a required comment and keeps it as the repair note", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "reject", "RJ", "A screen");
    uiReview(home, cwd, "RJ-001", { themes: ["light", "dark"], passing: true });
    expect(
      nf(home, cwd, [
        "task",
        "add",
        "--title",
        "Not in review",
        "--status",
        "proposed",
        "--goal",
        "g",
        "--acceptance",
        "a",
      ]).code,
    ).toBe(0);
    const served = await serve(home);
    const source = await pageSource(served.origin);
    const headers = {
      "Content-Type": "application/json",
      "X-NF-Board-Token": source.token,
      Origin: served.origin,
    };

    const withoutComment = await post(
      served.origin,
      "/api/tasks/RJ-001/reject",
      headers,
      await decision(served.origin, "RJ-001"),
    );
    expect(withoutComment.status).toBe(400);
    expect(JSON.parse(withoutComment.body)).toEqual({
      error: "rejection comment must not be empty",
    });
    const blankComment = await post(
      served.origin,
      "/api/tasks/RJ-001/reject",
      headers,
      await decision(served.origin, "RJ-001", "   "),
    );
    expect(blankComment.status).toBe(400);

    const notReview = await post(
      served.origin,
      "/api/tasks/RJ-002/reject",
      headers,
      await decision(served.origin, "RJ-002", "x"),
    );
    expect(notReview.status).toBe(409);
    expect(JSON.parse(notReview.body)).toMatchObject({
      error: expect.stringContaining("proposed -> working is not allowed"),
    });

    const comment = "The dialog overlaps the footer";
    const rejected = await post(
      served.origin,
      "/api/tasks/RJ-001/reject",
      headers,
      await decision(served.origin, "RJ-001", comment),
    );
    expect(rejected.status).toBe(200);
    expect(JSON.parse(rejected.body)).toEqual({
      key: "RJ-001",
      action: "reject",
      status: "working",
      notice: { state: "no_coordinator" },
    });

    const payload = await payloadOf(served.origin, "RJ");
    const view = payload.tasks.find((task) => task.id === "RJ-001");
    expect(view?.status).toBe("working");
    expect(view?.decisionNeeded).toBe(comment);
    expect(view?.awaitingApproval).toBeUndefined();
    const recorded = storedTask(home, "RJ-001");
    expect({ ...recorded.task }).toEqual({ status: "working", decision_needed: comment });
    expect({ ...recorded.events.at(-1) }).toEqual({
      kind: "review_rejected",
      actor_role: "user",
      from_status: "review",
      to_status: "working",
      note: comment,
    });
  });

  test("refuses a decision on an attempt the page never showed, and changes nothing", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "stale", "ST", "A screen");
    uiReview(home, cwd, "ST-001", { themes: ["light", "dark"], passing: true });
    const served = await serve(home);
    const source = await pageSource(served.origin);
    const headers = writeHeaders(served.origin, source.token);
    const shown = await shownOf(served.origin, "ST-001");
    expect(shown.attempt).toBe("ST-001-A1");

    expect(nf(home, cwd, ["task", "reject", "ST-001", "--comment", "move it"]).code).toBe(0);
    uiReview(home, cwd, "ST-001", { themes: ["light", "dark"], passing: true });
    const before = storedTask(home, "ST-001");
    expect(before.task.status).toBe("review");

    for (const action of ["accept", "reject"]) {
      const refused = await post(
        served.origin,
        `/api/tasks/ST-001/${action}`,
        headers,
        JSON.stringify({ shown, comment: "as shown" }),
      );
      expect(refused.status).toBe(409);
      expect(JSON.parse(refused.body)).toEqual({
        error: "ST-001 changed after the board showed it; nothing was recorded, look at it again",
        code: "task_changed",
      });
    }
    expect(storedTask(home, "ST-001")).toEqual(before);
    expect(noticeRows(home)).toEqual([]);

    const current = await post(
      served.origin,
      "/api/tasks/ST-001/accept",
      headers,
      await decision(served.origin, "ST-001"),
    );
    expect(current.status).toBe(200);
    expect(storedTask(home, "ST-001").task.status).toBe("done");
  });

  test("a commit, a screenshot or a brief edit after the page loaded refuses the decision", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "moved", "MV", "A screen");
    uiReview(home, cwd, "MV-001", { themes: ["light", "dark"], passing: true });
    writeFileSync(join(cwd, "late.png"), Buffer.concat([PNG, Buffer.from("late")]));
    const served = await serve(home);
    const source = await pageSource(served.origin);
    const headers = writeHeaders(served.origin, source.token);

    for (const change of [
      [
        "attempt",
        "update",
        "MV-001-A1",
        "--add-commit",
        "0123456789abcdef0123456789abcdef01234567",
      ],
      [
        "attempt",
        "attach",
        "MV-001-A1",
        "--file",
        "late.png",
        "--kind",
        "screenshot",
        "--theme",
        "light",
        "--name",
        "late",
      ],
      ["task", "set", "MV-001", "--goal", "Another goal"],
    ]) {
      const shown = await shownOf(served.origin, "MV-001");
      const changed = nf(home, cwd, change);
      expect(changed.err).toBe("");
      expect(changed.code).toBe(0);
      const refused = await post(
        served.origin,
        "/api/tasks/MV-001/accept",
        headers,
        JSON.stringify({ shown }),
      );
      expect(refused.status).toBe(409);
      expect(JSON.parse(refused.body)).toMatchObject({ code: "task_changed" });
      expect(storedTask(home, "MV-001").task.status).toBe("review");
    }
  });

  test("a decision that does not say what the page showed is refused", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "blind", "BL", "A screen");
    uiReview(home, cwd, "BL-001", { themes: ["light", "dark"], passing: true });
    const served = await serve(home);
    const source = await pageSource(served.origin);
    const blind = await post(
      served.origin,
      "/api/tasks/BL-001/accept",
      writeHeaders(served.origin, source.token),
      "{}",
    );
    expect(blind.status).toBe(400);
    expect(storedTask(home, "BL-001").task.status).toBe("review");
  });

  test("no answer can be framed or sniffed by another site", async () => {
    const home = tmp("nf-serve-home-");
    project(home, "frames", "FR", "A task");
    const served = await serve(home);
    const etag = (await board(served.origin)).headers.get("etag") ?? "";
    const answers = [
      await rawGet(served.origin, "/"),
      await rawGet(served.origin, "/api/board"),
      await rawGet(served.origin, "/api/board", { "If-None-Match": etag }),
      await rawGet(served.origin, "/api/health", { Host: "evil.example" }),
      await rawGet(served.origin, "/artifacts/absent"),
      await rawGet(served.origin, "/nowhere"),
      await post(served.origin, "/api/sync", {}, ""),
      await post(served.origin, "/", {}, ""),
    ];
    expect(answers.map((answer) => answer.status)).toEqual([
      200, 200, 304, 403, 404, 404, 403, 405,
    ]);
    for (const { headers } of answers) {
      expect(headers["content-security-policy"]).toBe("frame-ancestors 'none'");
      expect(headers["x-frame-options"]).toBe("DENY");
      expect(headers["x-content-type-options"]).toBe("nosniff");
    }
  });

  test("a loopback Host with any Tailscale header is refused", async () => {
    const home = tmp("nf-serve-home-");
    project(home, "loopback", "LB", "A task");
    const served = await serve(home);
    for (const host of [`localhost:${served.port}`, `127.0.0.1:${served.port}`]) {
      const plain = await rawGet(served.origin, "/api/board", { Host: host });
      expect(plain.status).toBe(200);
      for (const header of [
        "Tailscale-User-Login",
        "Tailscale-User-Name",
        "Tailscale-Funnel-Request",
      ]) {
        const forwarded = await rawGet(served.origin, "/api/board", {
          Host: host,
          [header]: "someone@example.test",
        });
        expect(forwarded.status).toBe(403);
      }
    }
  });

  test("returns the acceptance gate's refusal verbatim with 409", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "gate", "GA", "A screen");
    uiReview(home, cwd, "GA-001", { themes: ["light"], passing: true });
    expect(
      nf(home, cwd, ["task", "add", "--title", "No verdict", "--goal", "g", "--acceptance", "a"])
        .code,
    ).toBe(0);
    uiReview(home, cwd, "GA-002", { themes: ["light", "dark"], passing: false });
    const served = await serve(home);
    const source = await pageSource(served.origin);
    const accept = async (key: string) =>
      post(
        served.origin,
        `/api/tasks/${key}/accept`,
        {
          "Content-Type": "application/json",
          "X-NF-Board-Token": source.token,
          Origin: served.origin,
        },
        await decision(served.origin, key),
      );

    const missingEvidence = await accept("GA-001");
    expect(missingEvidence.status).toBe(409);
    expect(JSON.parse(missingEvidence.body)).toMatchObject({
      error: expect.stringContaining("dark screenshot"),
    });
    const incomplete = await accept("GA-002");
    expect(incomplete.status).toBe(409);
    expect(JSON.parse(incomplete.body)).toMatchObject({
      error: expect.stringContaining("acceptance not passing: #1 unverified"),
    });

    const payload = await payloadOf(served.origin, "GA");
    expect(payload.tasks.map((task) => task.status)).toEqual(["review", "review"]);
    for (const key of ["GA-001", "GA-002"]) {
      expect(storedTask(home, key).events.some((event) => event.kind === "accept")).toBe(false);
    }
  });
  test("answers the read-only git API and rejects a repository outside the workspace", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "git api", "GA", "Git task");
    writeFileSync(join(cwd, "README.md"), "# git api\n");
    git(cwd, ["add", "README.md"]);
    git(cwd, ["commit", "-q", "-m", "First"]);
    const served = await serve(home);
    const get = async (path: string) => {
      const response = await fetch(`${served.origin}${path}`);
      return { status: response.status, body: await response.json() };
    };

    const repos = await get("/api/git/repos?project=ga");
    expect(repos.status).toBe(200);
    expect(repos.body).toEqual([
      expect.objectContaining({ id: ".", branch: "main", dirty: false, commits: 1, ahead: null }),
    ]);
    const log = await get("/api/git/log?project=GA&repo=.");
    expect(log.status).toBe(200);
    expect(log.body).toMatchObject({ total: 1, next: null, commits: [{ subject: "First" }] });
    const shown = await get("/api/git/commit?project=GA&repo=.&sha=HEAD");
    expect(shown.body).toMatchObject({ parent: null, tree: ["README.md"], truncated: false });
    expect((await get("/api/git/branches?project=GA&repo=.")).status).toBe(200);
    expect((await get("/api/git/worktree?project=GA&repo=.")).body).toMatchObject({
      untracked: { files: [], patch: "", truncated: false },
      staged: { files: [], patch: "" },
    });
    expect((await get("/api/git/worktrees?project=GA&repo=.")).body).toEqual([
      expect.objectContaining({ branch: "main", main: true, locked: false, prunable: false }),
    ]);
    expect(
      (await get("/api/git/compare?project=GA&repo=.&base=HEAD&head=main")).body,
    ).toMatchObject({ ahead: 0, behind: 0, commits: [] });
    expect(await get("/api/tasks/GA-001/branch")).toEqual({ status: 200, body: null });

    expect(await get("/api/git/log?project=GA&repo=..")).toMatchObject({
      status: 403,
      body: { code: "repo_outside_workspace" },
    });
    expect((await get("/api/git/log?project=GA")).status).toBe(400);
    expect((await get("/api/git/repos?project=NOPE")).status).toBe(404);
    expect((await get("/api/tasks/GA-999/branch")).status).toBe(404);
    expect((await get("/api/git/unknown?project=GA")).status).toBe(404);
    expect((await get("/api/git/log?project=GA&repo=.&limit=1e2")).status).toBe(400);
    expect((await get("/api/git/worktree?project=GA&repo=.&worktree=..")).body).toMatchObject({
      code: "invalid_value",
    });
  });

  test("git API: option-like branch names write nothing and a .git pointer cannot leave the workspace", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "hostile", "HO", "Hostile task");
    const commitAll = (message: string) => {
      git(cwd, ["add", "-A"]);
      git(cwd, ["commit", "-q", "-m", message]);
    };
    writeFileSync(join(cwd, "victim...main"), "keep\n");
    commitAll("First");
    writeFileSync(join(cwd, "second.txt"), "2\n");
    commitAll("Second");
    for (const name of ["--output=victim", "-n"]) {
      git(cwd, ["update-ref", `refs/heads/${name}`, "HEAD~1"]);
    }
    const outsider = tmp("nf-serve-outsider-");
    git(outsider, ["init", "-q", "-b", "main"]);
    writeFileSync(join(outsider, "secret.txt"), "s\n");
    git(outsider, ["add", "-A"]);
    git(outsider, ["commit", "-q", "-m", "Outside"]);
    mkdirSync(join(cwd, "leak"));
    writeFileSync(join(cwd, "leak", ".git"), `gitdir: ${join(outsider, ".git")}\n`);
    const files = () =>
      readdirSync(cwd, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => {
          const path = join(entry.parentPath, entry.name);
          return `${path} ${statSync(path).size} ${statSync(path).mtimeMs}`;
        })
        .toSorted();
    const before = files();
    const served = await serve(home);
    const get = async (path: string) => {
      const response = await fetch(`${served.origin}${path}`);
      return { status: response.status, body: await response.json() };
    };

    const branches = await get("/api/git/branches?project=HO&repo=.");
    expect(branches.status).toBe(200);
    for (const name of ["--output=victim", "-n"]) {
      expect(branches.body).toContainEqual(
        expect.objectContaining({ name, ahead: 0, behind: 1, base: "main" }),
      );
    }
    expect(
      (await get(`/api/git/log?project=HO&repo=.&branch=${encodeURIComponent("refs/heads/-n")}`))
        .body,
    ).toMatchObject({ total: 1, commits: [{ subject: "First" }] });
    expect((await get("/api/git/log?project=HO&repo=.&all=1")).body).toMatchObject({ total: 2 });
    expect(files()).toEqual(before);
    expect(readFileSync(join(cwd, "victim...main"), "utf8")).toBe("keep\n");

    expect(await get("/api/git/log?project=HO&repo=leak")).toMatchObject({
      status: 403,
      body: { code: "repo_outside_workspace" },
    });
    const repos = await get("/api/git/repos?project=HO");
    expect(repos.body).toEqual([expect.objectContaining({ id: "." })]);
  });
});

describe("nf serve telemetry sync", () => {
  test("syncs on the page's request and reports when it last ran", async () => {
    const home = tmp("nf-serve-home-");
    project(home, "telemetry", "TL", "Fresh telemetry");
    const sessions = piSessions(tmp("nf-serve-pi-"));
    const served = await serve(home, ["--port", "0"], { NF_PI_SESSIONS: sessions });
    const source = await pageSource(served.origin);

    const refused = await post(served.origin, "/api/sync", {}, "");
    expect(refused.status).toBe(403);

    const synced = await post(
      served.origin,
      "/api/sync",
      { "X-NF-Board-Token": source.token, Origin: served.origin },
      "",
    );
    expect(synced.status).toBe(200);
    const outcome = JSON.parse(synced.body) as {
      kind: string;
      result: { sources: { source: string; status: string }[] };
    };
    expect(outcome.kind).toBe("ok");
    // No T3 database on this machine: its own source fails, the Pi pass still syncs.
    expect(outcome.result.sources.map((entry) => entry.source).toSorted()).toEqual(["pi", "t3"]);
    expect(storeRows(home, "SELECT COUNT(*) AS n FROM usage_events")).toEqual([{ n: 1 }]);

    const payload = await payloadOf(served.origin, "TL");
    const lastRunAt = payload.sync.lastRunAt ?? "";
    expect(lastRunAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(new Date(lastRunAt).toISOString()).toBe(lastRunAt);
    expect(payload.sync.running).toBe(false);
    expect(payload.sync.error).toBeNull();
  });

  test("answers a failed sync with its message and keeps it on the board", async () => {
    const home = tmp("nf-serve-home-");
    project(home, "broken", "BK", "Broken source");
    const dir = tmp("nf-serve-broken-");
    const t3State = join(dir, "statev2.sqlite");
    writeFileSync(t3State, "not a database");
    const served = await serve(home, ["--port", "0"], {
      NF_T3_STATE: t3State,
      NF_PI_SESSIONS: join(dir, "absent"),
    });
    const source = await pageSource(served.origin);

    const failed = await post(
      served.origin,
      "/api/sync",
      { "X-NF-Board-Token": source.token, Origin: served.origin },
      "",
    );
    expect(failed.status).toBe(500);
    const message = (JSON.parse(failed.body) as { error: string }).error;
    expect(message.length).toBeGreaterThan(0);

    const payload = await payloadOf(served.origin, "BK");
    expect(payload.sync.error).toBe(message);
  });

  test("syncs after an attempt finishes, without being asked", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "finish", "FN", "Finished attempt");
    const started = nf(home, cwd, [
      "attempt",
      "start",
      "FN-001",
      "--kind",
      "implementation",
      "--mechanism",
      "direct",
      "--provider",
      "pi",
      "--model",
      "gpt-x",
    ]);
    expect(started.code).toBe(0);
    const attempt = started.out.trim().split(/\s+/)[0] ?? "";
    const sessions = piSessions(tmp("nf-serve-pi-"));
    await serve(home, ["--port", "0"], { NF_PI_SESSIONS: sessions });

    const firstRun = await waitForSync(home);
    expect(firstRun).not.toBeNull();

    const finished = nf(home, cwd, ["attempt", "finish", attempt, "--status", "succeeded"]);
    expect(finished.code).toBe(0);

    const afterFinish = await waitForSync(home, firstRun);
    expect(afterFinish).not.toBe(firstRun);
  }, 60_000);
});

const writeHeaders = (origin: string, token: string) => ({
  "Content-Type": "application/json",
  "X-NF-Board-Token": token,
  Origin: origin,
});

describe("nf serve coordinator notices", () => {
  const THREAD = "thread-meta";

  function registered(home: string, cwd: string, thread = THREAD): void {
    const result = nf(home, cwd, ["coordinator", "register", "--thread", thread]);
    if (result.code !== 0) throw new Error(`nf coordinator register failed: ${result.err}`);
  }

  function sentConfig(): FakeT3 {
    const t3 = fakeT3();
    t3.configure({
      json: {
        threadId: THREAD,
        messageId: "message-1",
        runId: "run-1",
        status: "running",
        delivery: "started",
      },
    });
    return t3;
  }

  test("notifies on an approve and a reject, once per decision", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "notify", "NT", "A screen");
    uiReview(home, cwd, "NT-001", { themes: ["light", "dark"], passing: true });
    expect(
      nf(home, cwd, ["task", "add", "--title", "Second", "--goal", "g", "--acceptance", "a"]).code,
    ).toBe(0);
    uiReview(home, cwd, "NT-002", { themes: ["light", "dark"], passing: true });
    registered(home, cwd);
    const t3 = sentConfig();
    const served = await serve(home, ["--port", "0"], { NF_T3_CLI: t3.command });
    const source = await pageSource(served.origin);
    const headers = writeHeaders(served.origin, source.token);

    const accepted = await post(
      served.origin,
      "/api/tasks/NT-001/accept",
      headers,
      await decision(served.origin, "NT-001", "Looks right"),
    );
    expect(accepted.status).toBe(200);
    expect(JSON.parse(accepted.body)).toEqual({
      key: "NT-001",
      action: "accept",
      status: "done",
      notice: { state: "sent" },
    });

    const rejected = await post(
      served.origin,
      "/api/tasks/NT-002/reject",
      headers,
      await decision(served.origin, "NT-002", "The footer overlaps"),
    );
    expect(rejected.status).toBe(200);
    expect(JSON.parse(rejected.body)).toEqual({
      key: "NT-002",
      action: "reject",
      status: "working",
      notice: { state: "sent" },
    });

    expect(t3.calls()).toEqual([
      {
        argv: ["thread", "send", "--json", THREAD, "-"],
        stdin: "NT-001 approved on the board: Looks right",
      },
      {
        argv: ["thread", "send", "--json", THREAD, "-"],
        stdin: "NT-002 rejected on the board: The footer overlaps",
      },
    ]);

    const repeated = await post(
      served.origin,
      "/api/tasks/NT-001/accept",
      headers,
      await decision(served.origin, "NT-001", "Looks right"),
    );
    expect(repeated.status).toBe(409);
    expect(t3.calls()).toHaveLength(2);
    expect(noticeRows(home)).toHaveLength(2);
  });

  test("the board payload carries each task's latest notice, and the ETag follows it", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "notice-board", "NB", "A screen");
    uiReview(home, cwd, "NB-001", { themes: ["light", "dark"], passing: true });
    registered(home, cwd);
    const t3 = fakeT3();
    t3.configure({ stderr: "No running T3 Code server uses C:\\t3.", exitCode: 1 });
    const served = await serve(home, ["--port", "0"], { NF_T3_CLI: t3.command });
    const source = await pageSource(served.origin);

    const before = await board(served.origin, "NB");
    const etag = before.headers.get("etag") ?? "";
    expect(((await before.json()) as Payload).tasks[0]?.notice).toBeUndefined();

    const accepted = await post(
      served.origin,
      "/api/tasks/NB-001/accept",
      writeHeaders(served.origin, source.token),
      await decision(served.origin, "NB-001"),
    );
    expect(accepted.status).toBe(200);

    const after = await board(served.origin, "NB");
    expect(after.status).toBe(200);
    expect(after.headers.get("etag")).not.toBe(etag);
    const payload = (await after.json()) as Payload;
    expect(payload.tasks[0]?.notice).toMatchObject({
      id: noticeRows(home)[0]?.id,
      state: "failed",
      delivery: null,
      reason: "No running T3 Code server uses C:\\t3.",
    });
  });

  test("a missing t3 command fails the notice but not the decision", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "missing-t3", "MS", "A screen");
    uiReview(home, cwd, "MS-001", { themes: ["light", "dark"], passing: true });
    registered(home, cwd);
    const absent = join(tmp("nf-absent-t3-"), "t3.cmd");
    fakeT3();
    const served = await serve(home, ["--port", "0"], { NF_T3_CLI: absent });
    const source = await pageSource(served.origin);

    const accepted = await post(
      served.origin,
      "/api/tasks/MS-001/accept",
      writeHeaders(served.origin, source.token),
      await decision(served.origin, "MS-001"),
    );

    expect(accepted.status).toBe(200);
    expect(JSON.parse(accepted.body)).toEqual({
      key: "MS-001",
      action: "accept",
      status: "done",
      notice: { state: "failed", reason: expect.stringContaining("t3.cmd") },
    });
    expect(noticeRows(home)[0]).toMatchObject({
      state: "failed",
      error_kind: "t3_missing",
      tries: 1,
    });
  });

  test("retries a failed notice only from its own page", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "retry", "RY", "A screen");
    uiReview(home, cwd, "RY-001", { themes: ["light", "dark"], passing: true });
    registered(home, cwd);
    const t3 = fakeT3();
    t3.configure({ stderr: "No running T3 Code server uses C:\\t3.", exitCode: 1 });
    const served = await serve(home, ["--port", "0"], { NF_T3_CLI: t3.command });
    const source = await pageSource(served.origin);
    const headers = writeHeaders(served.origin, source.token);

    const accepted = await post(
      served.origin,
      "/api/tasks/RY-001/accept",
      headers,
      await decision(served.origin, "RY-001"),
    );
    expect(accepted.status).toBe(200);
    expect(JSON.parse(accepted.body).notice).toEqual({
      state: "failed",
      reason: "No running T3 Code server uses C:\\t3.",
    });
    const notice = noticeRows(home)[0];
    if (notice === undefined) throw new Error("the decision wrote no notice");
    expect(notice.error_kind).toBe("server_not_running");
    const path = `/api/tasks/RY-001/notices/${notice.id}/retry`;

    const noToken = await post(
      served.origin,
      path,
      { "Content-Type": "application/json", Origin: served.origin },
      "",
    );
    expect(noToken.status).toBe(403);
    const foreignOrigin = await post(
      served.origin,
      path,
      {
        "Content-Type": "application/json",
        "X-NF-Board-Token": source.token,
        Origin: "http://evil.example",
      },
      "",
    );
    expect(foreignOrigin.status).toBe(403);
    expect(t3.calls()).toHaveLength(1);

    t3.configure({
      json: {
        threadId: THREAD,
        messageId: "message-2",
        runId: "run-2",
        status: "running",
        delivery: "started",
      },
    });
    const retried = await post(served.origin, path, headers, "");
    expect(retried.status).toBe(200);
    expect(JSON.parse(retried.body)).toEqual({ key: "RY-001", notice: { state: "sent" } });
    expect(t3.calls()).toHaveLength(2);
    expect(noticeRows(home)[0]).toMatchObject({ state: "sent", t3_message_id: "message-2" });

    const again = await post(served.origin, path, headers, "");
    expect(again.status).toBe(409);
    expect(t3.calls()).toHaveLength(2);
  });

  test("a notice older than a day expires instead of being sent by the drain", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "expired", "EX", "A screen");
    uiReview(home, cwd, "EX-001", { themes: ["light", "dark"], passing: true });
    registered(home, cwd);
    const t3 = fakeT3();
    t3.configure({ stderr: "No running T3 Code server uses C:\\t3.", exitCode: 1 });
    const first = await serve(home, ["--port", "0"], { NF_T3_CLI: t3.command });
    const firstSource = await pageSource(first.origin);
    const accepted = await post(
      first.origin,
      "/api/tasks/EX-001/accept",
      writeHeaders(first.origin, firstSource.token),
      await decision(first.origin, "EX-001"),
    );
    expect(accepted.status).toBe(200);
    const notice = noticeRows(home)[0];
    if (notice === undefined) throw new Error("the decision wrote no notice");
    expect(notice.state).toBe("failed");
    backdateNotice(home, notice.id, 25 * 60 * 60 * 1000);
    first.child.kill();
    await first.run();

    t3.configure({
      json: {
        threadId: THREAD,
        messageId: "message-3",
        runId: "run-3",
        status: "running",
        delivery: "started",
      },
    });
    const second = await serve(home, ["--port", "0"], { NF_T3_CLI: t3.command });
    const expired = await waitForNoticeState(home, notice.id, "expired");
    expect(expired).not.toBeNull();
    expect(t3.calls()).toHaveLength(1);

    const secondSource = await pageSource(second.origin);
    const retried = await post(
      second.origin,
      `/api/tasks/EX-001/notices/${notice.id}/retry`,
      writeHeaders(second.origin, secondSource.token),
      "",
    );
    expect(retried.status).toBe(200);
    expect(JSON.parse(retried.body)).toEqual({ key: "EX-001", notice: { state: "sent" } });
    expect(t3.calls()).toHaveLength(2);
  }, 90_000);
});

function ask(home: string, cwd: string, thread: string, args: string[]): string {
  const asked = nf(home, cwd, ["question", "ask", "--thread", thread, ...args]);
  if (asked.code !== 0) throw new Error(`nf question ask failed: ${asked.err}`);
  return asked.out.trim();
}

/** Moves the message's last try back, so its one-minute backoff ends within the test. */
function backdateMessages(home: string, ageMs: number): void {
  const db = new DatabaseSync(join(home, "nf.db"), { timeout: 5000 });
  try {
    db.prepare("UPDATE coordinator_messages SET updated_at = ?").run(
      new Date(Date.now() - ageMs).toISOString(),
    );
  } finally {
    db.close();
  }
}

const messageRows = (home: string) =>
  storeRows<{ state: string; tries: number }>(
    home,
    "SELECT state, tries FROM coordinator_messages",
  ).map(({ state, tries }) => ({ state, tries }));

async function delivered(home: string, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (messageRows(home).every((row) => row.state === "sent")) return true;
    await new Promise((resume) => setTimeout(resume, 200));
  }
  return false;
}

describe("nf serve question inbox", () => {
  const CHECKOUT = "thread-checkout";
  const SHIPPING = "thread-shipping";

  interface InboxPayload {
    inbox: {
      questions: { id: string; key: string; thread: string; state: string; message?: string }[];
      messages: { id: string; thread: string; state: string }[];
      waiting: Record<string, number>;
    };
  }

  test("one Send gives each asking thread one message with only its answers", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "answers", "AN", "A screen");
    expect(
      ask(home, cwd, CHECKOUT, [
        "--title",
        "Can people buy without an account?",
        "--option",
        "Yes, ask only for an email",
        "--option",
        "No, keep accounts",
        "--recommend",
        "1",
        "--why",
        "It removes the step people leave at",
        "--blocks",
        "AN-001",
      ]),
    ).toBe(`asked AN-Q1 for ${CHECKOUT}`);
    ask(home, cwd, CHECKOUT, ["--title", "Which countries do we ship to?"]);
    ask(home, cwd, SHIPPING, ["--title", "Which carrier handles islands?"]);
    const t3 = fakeT3();
    t3.configure({
      json: {
        threadId: CHECKOUT,
        messageId: "message-1",
        runId: "run-1",
        status: "running",
        delivery: "started",
      },
    });
    const served = await serve(home, ["--port", "0"], { NF_T3_CLI: t3.command });
    const source = await pageSource(served.origin);

    const before = (await (await board(served.origin, "AN")).json()) as InboxPayload;
    expect(before.inbox.waiting).toEqual({ AN: 3 });
    const id = (key: string) => before.inbox.questions.find((q) => q.key === key)?.id ?? key;

    const sent = await post(
      served.origin,
      "/api/answers",
      writeHeaders(served.origin, source.token),
      JSON.stringify({
        answers: [
          { question: id("AN-Q1"), option: "o1", text: "Check it again at 50,000 orders" },
          { question: id("AN-Q3"), text: "The island ferry carrier" },
          { question: id("AN-Q2"), text: "Spain and Portugal" },
        ],
      }),
    );
    expect(sent.status).toBe(200);
    const body = JSON.parse(sent.body) as {
      answers: { key: string; outcome: string }[];
      messages: { thread: string; state: string }[];
    };
    expect(body.answers.map((answer) => [answer.key, answer.outcome])).toEqual([
      ["AN-Q1", "answered"],
      ["AN-Q3", "answered"],
      ["AN-Q2", "answered"],
    ]);
    const byThread = body.messages.toSorted((a, b) => a.thread.localeCompare(b.thread));
    expect(byThread.map((message) => [message.thread, message.state])).toEqual([
      [CHECKOUT, "sent"],
      [SHIPPING, "sent"],
    ]);
    const calls = t3.calls().toSorted((a, b) => String(a.argv[3]).localeCompare(String(b.argv[3])));
    expect(calls).toEqual([
      {
        argv: ["thread", "send", "--json", CHECKOUT, "-"],
        stdin: [
          "2 answers from the board.",
          "1. Can people buy without an account? (AN-Q1) → Yes, ask only for an email",
          "   Note: Check it again at 50,000 orders",
          "2. Which countries do we ship to? (AN-Q2) → Spain and Portugal",
        ].join("\n"),
      },
      {
        argv: ["thread", "send", "--json", SHIPPING, "-"],
        stdin: [
          "1 answer from the board.",
          "1. Which carrier handles islands? (AN-Q3) → The island ferry carrier",
        ].join("\n"),
      },
    ]);

    const after = (await (await board(served.origin, "AN")).json()) as InboxPayload;
    expect(after.inbox.waiting).toEqual({});
    expect(after.inbox.questions.every((q) => q.state === "answered")).toBe(true);

    const again = await post(
      served.origin,
      "/api/answers",
      writeHeaders(served.origin, source.token),
      JSON.stringify({ answers: [{ question: id("AN-Q3"), text: "Another carrier" }] }),
    );
    expect(again.status).toBe(409);
    expect(JSON.parse(again.body)).toMatchObject({
      error: expect.stringContaining("AN-Q3 was already answered on the board"),
      answers: [{ question: id("AN-Q3"), key: "AN-Q3", outcome: "refused" }],
      messages: [],
    });
    expect(t3.calls()).toHaveLength(2);
  });

  /** A board with telemetry sync off and one answer that found T3 closed. */
  async function answeredWhileT3WasDown(name: string, prefix: string) {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, name, prefix, "A screen");
    writeFileSync(join(home, "config.yaml"), "sync:\n  intervalMinutes: 0\n");
    ask(home, cwd, CHECKOUT, ["--title", "Ship on Sundays?"]);
    const t3 = fakeT3();
    t3.configure({ stderr: "No running T3 Code server uses C:\\t3.", exitCode: 1 });
    const served = await serve(home, ["--port", "0"], { NF_T3_CLI: t3.command });
    const source = await pageSource(served.origin);
    const headers = writeHeaders(served.origin, source.token);
    const sent = await post(
      served.origin,
      "/api/answers",
      headers,
      JSON.stringify({ answers: [{ question: `${prefix}-Q1`, text: "Yes" }] }),
    );
    expect(sent.status).toBe(200);
    expect(messageRows(home)).toEqual([{ state: "failed", tries: 1 }]);
    t3.configure({
      json: { threadId: CHECKOUT, messageId: "message-1", runId: "run-1", delivery: "started" },
    });
    return { home, t3, served, headers };
  }

  test("an answer is delivered within a minute of T3 coming back, with the sync timer off", async () => {
    const { home, t3 } = await answeredWhileT3WasDown("outbox", "OB");
    backdateMessages(home, 40_000);
    expect(await delivered(home, 60_000)).toBe(true);
    expect(messageRows(home)).toEqual([{ state: "sent", tries: 2 }]);
    expect(t3.calls()).toHaveLength(2);
  });

  test("Refresh sends an undelivered answer at once, without waiting for its backoff", async () => {
    const { home, served, headers } = await answeredWhileT3WasDown("refresh", "RF");
    expect((await post(served.origin, "/api/sync", headers, "")).status).toBe(200);
    expect(await delivered(home, 15_000)).toBe(true);
  });

  test("an answer to a question withdrawn under the page is refused with 409", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "withdrawn", "WD", "A screen");
    ask(home, cwd, CHECKOUT, ["--title", "Ship on Sundays?"]);
    ask(home, cwd, CHECKOUT, ["--title", "Ship on Mondays?"]);
    const served = await serve(home);
    const source = await pageSource(served.origin);
    expect(nf(home, cwd, ["question", "withdraw", "WD-Q1", "--reason", "decided"]).code).toBe(0);
    const send = (keys: string[]) =>
      post(
        served.origin,
        "/api/answers",
        writeHeaders(served.origin, source.token),
        JSON.stringify({ answers: keys.map((question) => ({ question, text: "Yes" })) }),
      );

    const refused = await send(["WD-Q1"]);
    expect(refused.status).toBe(409);
    expect(JSON.parse(refused.body)).toMatchObject({
      error: expect.stringContaining("WD-Q1 was already withdrawn"),
      answers: [{ key: "WD-Q1", outcome: "refused" }],
      messages: [],
    });
    expect(messageRows(home)).toEqual([]);

    const mixed = await send(["WD-Q1", "WD-Q2"]);
    expect(mixed.status).toBe(200);
    expect(JSON.parse(mixed.body)).toMatchObject({
      answers: [
        { key: "WD-Q1", outcome: "refused" },
        { key: "WD-Q2", outcome: "answered" },
      ],
    });
  });

  test("the answers route needs the page's token", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "answers-guard", "AG", "A screen");
    ask(home, cwd, CHECKOUT, ["--title", "Ship on Sundays?"]);
    const t3 = fakeT3();
    const served = await serve(home, ["--port", "0"], { NF_T3_CLI: t3.command });
    const refused = await post(
      served.origin,
      "/api/answers",
      writeHeaders(served.origin, "not-this-servers-token"),
      JSON.stringify({ answers: [{ question: "AG-Q1", text: "Yes" }] }),
    );
    expect(refused.status).toBe(403);
    expect(t3.calls()).toEqual([]);
  });

  test("a coordinator withdraws a question or records an answer given in chat", () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "closing", "CL", "A screen");
    ask(home, cwd, CHECKOUT, ["--title", "Ship on Sundays?"]);
    ask(home, cwd, CHECKOUT, [
      "--title",
      "Which payment provider?",
      "--option",
      "Card only",
      "--option",
      "Card and bank transfer",
    ]);
    const withdrawn = nf(home, cwd, [
      "question",
      "withdraw",
      "CL-Q1",
      "--reason",
      "the courier decides it",
    ]);
    expect(withdrawn.code).toBe(0);
    const answered = nf(home, cwd, ["question", "answered", "CL-Q2", "--option", "2"]);
    expect(answered.code).toBe(0);
    const late = nf(home, cwd, ["question", "withdraw", "CL-Q2", "--reason", "too late"]);
    expect(late.code).not.toBe(0);
    expect(late.err).toContain("CL-Q2 was already answered in chat");
    const listed = nf(home, cwd, ["question", "list", "--all"]);
    expect(listed.code).toBe(0);
    expect(listed.out).toContain("CL-Q1");
    expect(listed.out).toContain("the courier decides it");
    expect(listed.out).toContain("Card and bank transfer");
    expect(nf(home, cwd, ["question", "list"]).out.trim()).toBe("no questions");
    const both = nf(home, cwd, ["question", "list", "--all", "--state", "withdrawn"]);
    expect(both.code).not.toBe(0);
    expect(both.err).toContain("--all lists every state; drop --state or --all");
  });

  test("inside another T3 thread, closing a question needs --force", () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "closing-other", "CO", "A screen");
    ask(home, cwd, CHECKOUT, ["--title", "Ship on Sundays?"]);
    const fromShipping = { T3CODE_THREAD_ID: SHIPPING };

    const refused = nf(home, cwd, ["question", "withdraw", "CO-Q1", "--reason", "x"], fromShipping);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain(
      `CO-Q1 was asked by thread ${CHECKOUT}, not ${SHIPPING}; only that thread closes it, or pass --force <reason>`,
    );
    const forced = nf(
      home,
      cwd,
      [
        "question",
        "withdraw",
        "CO-Q1",
        "--reason",
        "x",
        "--force",
        "the checkout thread is closed",
      ],
      fromShipping,
    );
    expect(forced.code).toBe(0);
    expect(nf(home, cwd, ["question", "list", "--all"]).out).toContain(
      `x (closed from thread ${SHIPPING}: the checkout thread is closed)`,
    );
  });

  test("Notify again refuses a message that belongs to another machine", async () => {
    const home = tmp("nf-serve-home-");
    const cwd = project(home, "other-machine", "OM", "A screen");
    ask(home, cwd, CHECKOUT, ["--title", "Ship on Sundays?"]);
    const t3 = fakeT3();
    t3.configure({ stderr: "No running T3 Code server uses C:\\t3.", exitCode: 1 });
    const served = await serve(home, ["--port", "0"], { NF_T3_CLI: t3.command });
    const source = await pageSource(served.origin);
    const headers = writeHeaders(served.origin, source.token);
    const sent = await post(
      served.origin,
      "/api/answers",
      headers,
      JSON.stringify({ answers: [{ question: "OM-Q1", text: "Yes" }] }),
    );
    const id = (JSON.parse(sent.body) as { messages: { id: string; state: string }[] }).messages[0]
      ?.id;
    expect(id).toBeDefined();
    const db = new DatabaseSync(join(home, "nf.db"), { timeout: 5000 });
    try {
      db.prepare("UPDATE coordinator_messages SET machine_id = 'machine-of-the-laptop'").run();
    } finally {
      db.close();
    }

    const retried = await post(served.origin, `/api/messages/${id}/retry`, headers, "{}");
    expect(retried.status).toBe(409);
    expect(JSON.parse(retried.body)).toEqual({
      error: `message ${id} belongs to machine machine-of-the-laptop; only that machine sends it`,
    });
    expect(t3.calls()).toHaveLength(1);
  });
});

/** An invented Pi session: one assistant turn with a cost Pi reported itself. */
function piSessions(dir: string): string {
  const root = join(dir, "sessions");
  mkdirSync(join(root, "demo"), { recursive: true });
  writeFileSync(
    join(root, "demo", "session-1.jsonl"),
    [
      JSON.stringify({
        type: "session",
        version: 3,
        id: "pi-serve-1",
        timestamp: "2026-01-01T10:00:00Z",
      }),
      JSON.stringify({
        type: "message",
        id: "m1",
        parentId: null,
        timestamp: "2026-01-01T10:05:00Z",
        message: {
          role: "assistant",
          provider: "pi-provider",
          model: "demo-model",
          responseId: "resp-serve-1",
          usage: {
            input: 120,
            output: 12,
            totalTokens: 132,
            cacheRead: 0,
            cacheWrite: 0,
            reasoning: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.004 },
          },
        },
      }),
    ].join("\n") + "\n",
  );
  return root;
}

/** Reads the served store without writing to it. */
function storeRows<T>(home: string, query: string): T[] {
  const db = new DatabaseSync(join(home, "nf.db"), { readOnly: true, timeout: 5000 });
  try {
    return db.prepare(query).all() as T[];
  } finally {
    db.close();
  }
}

interface NoticeRow {
  id: string;
  task_key: string;
  state: string;
  error_kind: string | null;
  reason: string | null;
  tries: number;
  t3_message_id: string | null;
  created_at: string;
  updated_at: string;
}

function noticeRows(home: string): NoticeRow[] {
  return storeRows<NoticeRow>(
    home,
    `SELECT n.id, t.key AS task_key, n.state, n.error_kind, n.reason, n.tries,
        n.t3_message_id, n.created_at, n.updated_at
     FROM coordinator_notices n JOIN tasks t ON t.id = n.task_id
     ORDER BY n.created_at, n.id`,
  );
}

function backdateNotice(home: string, id: string, ageMs: number): void {
  const at = new Date(Date.now() - ageMs).toISOString();
  const db = new DatabaseSync(join(home, "nf.db"));
  try {
    db.prepare("UPDATE coordinator_notices SET created_at = ?, updated_at = ? WHERE id = ?").run(
      at,
      at,
      id,
    );
  } finally {
    db.close();
  }
}

async function waitForNoticeState(
  home: string,
  id: string,
  state: string,
): Promise<NoticeRow | null> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const notice = noticeRows(home).find((row) => row.id === id);
    if (notice?.state === state) return notice;
    await new Promise((resume) => setTimeout(resume, 200));
  }
  return null;
}

/** The newest recorded pass, once the schedule has made one. */
async function waitForSync(home: string, exclude?: string | null): Promise<string | null> {
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    const rows = storeRows<{ last_run_at: string | null }>(
      home,
      "SELECT MAX(last_run_at) AS last_run_at FROM sync_state",
    );
    const run = rows[0]?.last_run_at ?? null;
    if (run !== null && run !== exclude) return run;
    await new Promise((resume) => setTimeout(resume, 250));
  }
  return null;
}

/** A UI task with an implementation attempt, the requested screenshots, and acceptance status. */
function uiReview(
  home: string,
  cwd: string,
  key: string,
  options: { themes: ("light" | "dark")[]; passing: boolean },
) {
  expect(nf(home, cwd, ["task", "set", key, "--ui"]).code).toBe(0);
  const started = nf(home, cwd, [
    "attempt",
    "start",
    key,
    "--kind",
    "implementation",
    "--mechanism",
    "direct",
    "--provider",
    "pi",
    "--model",
    "gpt-x",
  ]);
  expect(started.code).toBe(0);
  const attempt = started.out.trim().split(/\s+/)[0] ?? "";
  for (const theme of options.themes) {
    writeFileSync(join(cwd, `${theme}.png`), Buffer.concat([PNG, Buffer.from(theme)]));
    const attached = nf(home, cwd, [
      "attempt",
      "attach",
      attempt,
      "--file",
      `${theme}.png`,
      "--kind",
      "screenshot",
      "--theme",
      theme,
      "--name",
      "board",
    ]);
    expect(attached.code).toBe(0);
  }
  if (options.passing) {
    expect(nf(home, cwd, ["task", "check", key, "--item", "1", "--result", "pass"]).code).toBe(0);
    expect(nf(home, cwd, ["attempt", "finish", attempt, "--status", "succeeded"]).code).toBe(0);
    expect(nf(home, cwd, ["task", "set", key, "--status", "working"]).code).toBe(0);
    expect(nf(home, cwd, ["task", "set", key, "--status", "review"]).code).toBe(0);
  } else {
    expect(nf(home, cwd, ["attempt", "finish", attempt, "--status", "succeeded"]).code).toBe(0);
    expect(
      nf(home, cwd, [
        "task",
        "set",
        key,
        "--status",
        "review",
        "--override",
        "--reason",
        "the board shows the review before its checks",
      ]).code,
    ).toBe(0);
  }
}

/** The live marker `nf serve` embedded: the token that lets this page write. */
async function pageSource(origin: string): Promise<{ token: string; actions: string }> {
  const html = await (await fetch(`${origin}/`)).text();
  const source = JSON.parse(
    /<script type="application\/json" id="board-source">([\s\S]*?)<\/script>/.exec(html)?.[1] ??
      "null",
  ) as { token?: string; actions?: string };
  if (typeof source.token !== "string" || typeof source.actions !== "string") {
    throw new Error("the served page has no live source marker");
  }
  return { token: source.token, actions: source.actions };
}

interface Posted {
  status: number;
  body: string;
  headers: Record<string, string | string[] | undefined>;
}

/** A GET that leaves the encoding and body untouched. */
function rawGet(
  origin: string,
  path: string,
  headers: Record<string, string> = {},
): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}> {
  const url = new URL(path, origin);
  return new Promise((resume, reject) => {
    const req = httpRequest(
      {
        host: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        method: "GET",
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resume({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}

/** A POST with headers a browser would not let a test set, such as a foreign Origin. */
function post(
  origin: string,
  path: string,
  headers: Record<string, string>,
  body: string,
): Promise<Posted> {
  const url = new URL(path, origin);
  return new Promise((resume, reject) => {
    const req = httpRequest(
      {
        host: url.hostname,
        port: url.port,
        path: url.pathname,
        method: "POST",
        headers: { ...headers, "Content-Length": Buffer.byteLength(body) },
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          text += chunk;
        });
        res.on("end", () =>
          resume({ status: res.statusCode ?? 0, body: text, headers: res.headers }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

/** One task's stored state and audit trail, read like any other observer would. */
function storedTask(
  home: string,
  key: string,
): {
  task: { status: string; decision_needed: string | null };
  events: {
    kind: string;
    actor_role: string;
    from_status: string | null;
    to_status: string | null;
    note: string | null;
  }[];
} {
  const db = new DatabaseSync(join(home, "nf.db"), { readOnly: true, timeout: 5000 });
  try {
    const task = db.prepare("SELECT status, decision_needed FROM tasks WHERE key = ?").get(key) as {
      status: string;
      decision_needed: string | null;
    };
    const events = db
      .prepare(
        `SELECT e.kind, e.actor_role, e.from_status, e.to_status, e.note FROM task_events e
         JOIN tasks t ON t.id = e.task_id WHERE t.key = ? ORDER BY e.id`,
      )
      .all(key) as {
      kind: string;
      actor_role: string;
      from_status: string | null;
      to_status: string | null;
      note: string | null;
    }[];
    return { task, events: [...events] };
  } finally {
    db.close();
  }
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resume) => server.close(() => resume()));
}

/** Row counts and the store file's write time: a read-only server leaves both as they were. */
function storeState(home: string): Record<string, number> {
  const file = join(home, "nf.db");
  if (!existsSync(file)) throw new Error(`${file} is missing`);
  const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
  try {
    const state: Record<string, number> = { mtimeMs: statSync(file).mtimeMs };
    for (const table of [
      "projects",
      "tasks",
      "attempts",
      "task_events",
      "attempt_attachments",
      "usage_events",
    ]) {
      const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
      state[table] = row.n;
    }
    return state;
  } finally {
    db.close();
  }
}
