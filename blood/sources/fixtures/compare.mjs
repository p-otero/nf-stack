import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Effect from "../../../packages/core/node_modules/effect/dist/Effect.js";

export const core = await import("../../../packages/core/src/index.ts");

/** The answer or the error, as the probe prints them. */
export const shown = async (effect) => {
  try {
    return JSON.stringify(await Effect.runPromise(effect));
  } catch (e) {
    if (e?.code === undefined) throw e;
    return JSON.stringify({ code: e.code, message: e.message });
  }
};

/** `$HIDE` keeps the text of a real source out of the output. */
const hidden = process.env.HIDE !== undefined;

const firstDifference = (left, right) => {
  let at = 0;
  while (at < left.length && left[at] === right[at]) at += 1;
  if (hidden) return `at ${at} of ${left.length}/${right.length}`;
  return `at ${at} of ${left.length}/${right.length}\n  ts    ${left.slice(Math.max(0, at - 80), at + 80)}\n  blood ${right.slice(Math.max(0, at - 80), at + 80)}`;
};

const run = (probe, args, env) =>
  new Promise((resolve, reject) => {
    const started = performance.now();
    const child = spawn(probe, args, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    const [out, err] = [[], []];
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error(`probe exited ${code}: ${Buffer.concat(err)}`));
      resolve({ lines: Buffer.concat(out).toString("utf8").split("\n"), ms: performance.now() - started });
    });
  });

/** Asks the probe every question that matches `$ONLY` and compares each answer with the one from TypeScript. */
export const compare = async (probe, name, asked, answer, env = {}, normal = (text) => text, quiet = false) => {
  const only = new RegExp(process.env.ONLY ?? "");
  const questions = asked.filter((words) => only.test(words.join(" ")));
  const file = join(mkdtempSync(join(tmpdir(), "nf-ask-")), "questions.txt");
  writeFileSync(file, questions.map((words) => words.join("\t")).join("\n"));
  const running = run(probe, [file, name], env);
  running.catch(() => undefined);
  const started = performance.now();
  const expected = [];
  for (const words of questions) expected.push(normal(await answer(words)));
  const ms = performance.now() - started;
  const got = await running;
  let equal = 0;
  for (const [at, words] of questions.entries()) {
    const blood = normal(got.lines[at] ?? "");
    // The source can move between both reads, so a difference counts only when it stays.
    const same = expected[at] === blood || normal(await answer(words)) === blood;
    if (same) equal += 1;
    else console.log(`DIFFERENT ${hidden ? words[0] : words.join(" ").slice(0, 300)}\n  ${firstDifference(expected[at] ?? "", blood)}`);
  }
  const size = expected.reduce((sum, text) => sum + text.length, 0);
  if (!quiet) console.log(`${name}: ${equal} of ${questions.length} equal, ${size} characters, ts ${Math.round(ms)} ms, blood ${Math.round(got.ms)} ms`);
  return equal === questions.length;
};
