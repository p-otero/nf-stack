import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers.ts";

const SCRIPT = `
import { appendFileSync, readFileSync } from "node:fs";

const stdin = await new Promise((resolve, reject) => {
  let text = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => (text += chunk));
  process.stdin.on("end", () => resolve(text));
  process.stdin.on("error", reject);
});
const config = JSON.parse(readFileSync(process.env["NF_FAKE_T3_CONFIG"] ?? "", "utf8"));
appendFileSync(
  process.env["NF_FAKE_T3_LOG"] ?? "",
  JSON.stringify({ argv: process.argv.slice(2), stdin }) + "\\n",
);
if (config.delayMs !== undefined) {
  await new Promise((resolve) => setTimeout(resolve, config.delayMs));
}
process.stdout.write(config.stdout ?? "");
process.stderr.write(config.stderr ?? "");
process.exitCode = config.exitCode ?? 0;
`;

export interface FakeT3Call {
  readonly argv: readonly string[];
  readonly stdin: string;
}

export interface FakeT3Result {
  /** The JSON `t3 thread send --json` prints when it took the message. */
  readonly json?: unknown;
  readonly stdout?: string;
  readonly stderr?: string;
  readonly exitCode?: number;
  /** Keeps the command busy, so a sender that times out kills it. */
  readonly delayMs?: number;
}

export interface FakeT3 {
  /** The launcher `$NF_T3_CLI` names. */
  readonly command: string;
  readonly env: Record<string, string | undefined>;
  configure(result?: FakeT3Result): void;
  calls(): readonly FakeT3Call[];
}

function launcher(dir: string): string {
  const script = join(dir, "fake-t3.mjs");
  writeFileSync(script, SCRIPT, "utf8");
  const node = process.execPath;
  if (process.platform === "win32") {
    const batch = join(dir, "fake-t3.cmd");
    writeFileSync(batch, `@echo off\r\n"${node}" "${script}" %*\r\n`, "utf8");
    return batch;
  }
  const shell = join(dir, "fake-t3");
  writeFileSync(shell, `#!/bin/sh\nexec "${node}" "${script}" "$@"\n`, "utf8");
  chmodSync(shell, 0o755);
  return shell;
}

/** A `t3` command line that records its argv and stdin and answers from a config file. */
export function fakeT3(): FakeT3 {
  const dir = tempDir("nf-fake-t3-");
  const command = launcher(dir);
  const configPath = join(dir, "config.json");
  const logPath = join(dir, "calls.jsonl");
  process.env["NF_FAKE_T3_CONFIG"] = configPath;
  process.env["NF_FAKE_T3_LOG"] = logPath;
  const configure = (result: FakeT3Result = {}): void => {
    writeFileSync(
      configPath,
      JSON.stringify({
        stdout: result.json === undefined ? (result.stdout ?? "") : JSON.stringify(result.json),
        stderr: result.stderr ?? "",
        exitCode: result.exitCode ?? 0,
        delayMs: result.delayMs,
      }),
      "utf8",
    );
  };
  configure();
  return {
    command,
    env: { ...process.env, NF_T3_CLI: command },
    configure,
    calls: () =>
      existsSync(logPath)
        ? readFileSync(logPath, "utf8")
            .split("\n")
            .filter((line) => line.length > 0)
            .map((line) => JSON.parse(line) as FakeT3Call)
        : [],
  };
}
