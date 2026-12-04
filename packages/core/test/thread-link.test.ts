import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  backfillAttemptEnvironments,
  hasThreadLinkScheme,
  parseThreadLink,
  syncUsage,
} from "../src/index.ts";
import type { Fixture } from "./helpers.ts";
import { addTask, cleanupAll, fixture, pricesOf, startImpl, tempDir } from "./helpers.ts";

afterEach(cleanupAll);

const ENVIRONMENT = "4c1f0a72-2f6d-4d38-9f59-2a7b2d1c8e11";
const OTHER_ENVIRONMENT = "8b3d6e40-7c15-4a92-b3e6-5d1f9c0a7b22";
const THREAD = "thread:delegated-task:command%3Amcp%3A8f2a1c";
const THREAD_ID = "thread:delegated-task:command:mcp:8f2a1c";

const linkOf = (environment: string, thread: string) => `t3-thread://v2/${environment}/${thread}`;

/** A store attempt whose stored link predates environment recording, as `nf sync` finds it. */
async function legacyLink(f: Fixture, attemptKey: string, link: string | null): Promise<void> {
  await f.sql(`UPDATE attempts SET thread_link = ? WHERE key = ?`, link, attemptKey);
}

/** An empty T3 state database: enough for a sync to run and fill nothing but the backfills. */
function emptyT3State(): string {
  const dir = tempDir("nf-thread-sync-");
  const path = join(dir, "statev2.sqlite");
  const db = new DatabaseSync(path);
  try {
    db.exec(`CREATE TABLE orchestration_v2_projection_provider_threads (
        provider_thread_id TEXT PRIMARY KEY, thread_id TEXT, provider TEXT NOT NULL,
        provider_instance_id TEXT, payload_json TEXT NOT NULL DEFAULT '{}');
      CREATE TABLE orchestration_v2_projection_provider_turns (
        provider_turn_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL,
        provider_thread_id TEXT NOT NULL, run_attempt_id TEXT,
        status TEXT NOT NULL DEFAULT 'completed', started_at TEXT, completed_at TEXT,
        payload_json TEXT NOT NULL DEFAULT '{}');`);
  } finally {
    db.close();
  }
  return path;
}

async function sync(f: Fixture, dryRun: boolean) {
  const t3State = emptyT3State();
  return f.run(
    syncUsage({
      t3State,
      piSessions: join(t3State, "..", "sessions"),
      prices: pricesOf(() => null),
      source: "t3",
      dryRun,
    }),
  );
}

describe("thread links", () => {
  test("a v2 link names its environment and thread", () => {
    expect(parseThreadLink(linkOf(ENVIRONMENT, THREAD))).toEqual({
      environment: ENVIRONMENT,
      thread: THREAD_ID,
    });
  });

  test("a link copied with surrounding space or a trailing slash still parses", () => {
    expect(parseThreadLink(`  ${linkOf(ENVIRONMENT, THREAD_ID)}/\n`)).toEqual({
      environment: ENVIRONMENT,
      thread: THREAD_ID,
    });
  });

  test("any other form is not a thread link", () => {
    for (const link of [
      "",
      THREAD,
      "t3-thread://",
      `t3-thread://v2/${ENVIRONMENT}`,
      `t3-thread://v2//${THREAD_ID}`,
      `t3-thread://v3/${ENVIRONMENT}/${THREAD_ID}`,
      `${linkOf(ENVIRONMENT, THREAD_ID)}/extra`,
      `${linkOf(ENVIRONMENT, THREAD_ID)}?run=1`,
      `t3-thread://v2/${ENVIRONMENT}/%zz`,
    ]) {
      expect(parseThreadLink(link)).toBeNull();
    }
  });

  test("other schemes are not thread links and do not carry the unhandled scheme", () => {
    for (const link of [
      `t3code://threads/${ENVIRONMENT}/${THREAD_ID}`,
      `https://example.test/threads/${ENVIRONMENT}/${THREAD_ID}`,
      `/threads/${ENVIRONMENT}/${THREAD_ID}`,
    ]) {
      expect(parseThreadLink(link)).toBeNull();
      expect(hasThreadLinkScheme(link)).toBe(false);
    }
    expect(hasThreadLinkScheme(`T3-THREAD://v2/${ENVIRONMENT}/${THREAD_ID}`)).toBe(true);
    expect(hasThreadLinkScheme(`t3-thread://v3/${ENVIRONMENT}`)).toBe(true);
  });
});

describe("attempt environments", () => {
  test("a thread link records its environment when the attempt has none", async () => {
    const f = await fixture();
    const task = await addTask(f);
    const attempt = await startImpl(f, task.key);
    const updated = await f.store.updateAttempt(f.projectId, attempt.key, {
      thread_id: THREAD_ID,
      thread_link: linkOf(ENVIRONMENT, THREAD),
    });
    expect(updated).toMatchObject({
      environment_id: ENVIRONMENT,
      thread_id: THREAD_ID,
      thread_link: linkOf(ENVIRONMENT, THREAD),
    });
  });

  test("a recorded environment is kept when a link names another", async () => {
    const f = await fixture();
    const task = await addTask(f);
    const attempt = await startImpl(f, task.key, { environmentId: ENVIRONMENT });
    const updated = await f.store.updateAttempt(f.projectId, attempt.key, {
      thread_link: linkOf(OTHER_ENVIRONMENT, THREAD),
    });
    expect(updated.environment_id).toBe(ENVIRONMENT);
  });

  test("a link of another scheme or a malformed one records no environment", async () => {
    const f = await fixture();
    const task = await addTask(f);
    const first = await startImpl(f, task.key, { kind: "research" });
    expect(
      (
        await f.store.updateAttempt(f.projectId, first.key, {
          thread_link: `t3code://threads/${ENVIRONMENT}/${THREAD_ID}`,
        })
      ).environment_id,
    ).toBeNull();
    const second = await startImpl(f, task.key, { kind: "design" });
    expect(
      (await f.store.updateAttempt(f.projectId, second.key, { thread_link: "t3-thread://v2/nope" }))
        .environment_id,
    ).toBeNull();
  });

  test("the backfill fills attempts stored before their link was read and keeps recorded values", async () => {
    const f = await fixture();
    const task = await addTask(f);
    const legacy = await startImpl(f, task.key, { kind: "research" });
    await legacyLink(f, legacy.key, linkOf(ENVIRONMENT, THREAD));
    const malformed = await startImpl(f, task.key, { kind: "design" });
    await legacyLink(f, malformed.key, "t3-thread://recorded");
    const recorded = await startImpl(f, task.key, {
      kind: "review",
      environmentId: OTHER_ENVIRONMENT,
    });
    await legacyLink(f, recorded.key, linkOf(ENVIRONMENT, THREAD));

    await f.run(backfillAttemptEnvironments());

    expect((await f.store.getAttempt(f.projectId, legacy.key)).environment_id).toBe(ENVIRONMENT);
    expect((await f.store.getAttempt(f.projectId, malformed.key)).environment_id).toBeNull();
    expect((await f.store.getAttempt(f.projectId, recorded.key)).environment_id).toBe(
      OTHER_ENVIRONMENT,
    );
  });

  test("nf sync fills the environment of a stored link, and a dry run leaves it alone", async () => {
    const f = await fixture();
    const task = await addTask(f);
    const attempt = await startImpl(f, task.key, { kind: "research" });
    await legacyLink(f, attempt.key, linkOf(ENVIRONMENT, THREAD));

    await sync(f, true);
    expect((await f.store.getAttempt(f.projectId, attempt.key)).environment_id).toBeNull();

    await sync(f, false);
    expect((await f.store.getAttempt(f.projectId, attempt.key)).environment_id).toBe(ENVIRONMENT);
  });
});
