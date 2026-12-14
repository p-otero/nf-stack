import { execFile, spawn } from "node:child_process";
import { closeSync } from "node:fs";
import { join, resolve } from "node:path";
import { NF_BIN, codeStamp } from "../nf-code.ts";
import { openLog } from "./serve-state.ts";

/** The option a server process is started with; its value is the stamp of the code it loads. */
export const BACKGROUND_SERVER_FLAG = "background-server";

export const isBackgroundServer = (argv: readonly string[]): boolean =>
  argv[0] === "serve" && argv.some((arg) => arg.startsWith(`--${BACKGROUND_SERVER_FLAG}=`));

const OUTSIDE_JOB_MS = 15_000;

/** Paths the server reads from its environment; its working directory is not the caller's. */
const PATH_VARIABLES = ["NF_HOME", "NF_T3_STATE", "NF_PI_SESSIONS", "NF_PRICES"] as const;

/**
 * What identifies the agent session that ran the command. T3 ties a listening port to the thread it
 * finds in the server's environment and keeps that session alive for it.
 */
const SESSION_VARIABLE = /^(T3CODE_(?!(CLI_PATH|HOME)$)|T3_ACP_|CLAUDE|CODEX_|AI_AGENT$)/i;

type Environment = Record<string, string | undefined>;

export interface LaunchOptions {
  readonly home: string;
  readonly cwd: string;
  readonly env: Environment;
  readonly port: number;
}

export function serverEnvironment({ cwd, env }: Pick<LaunchOptions, "cwd" | "env">): Environment {
  const kept = Object.fromEntries(
    Object.entries(env).filter(([name]) => !SESSION_VARIABLE.test(name)),
  );
  for (const name of PATH_VARIABLES) {
    const value = kept[name];
    if (value) kept[name] = resolve(cwd, value);
  }
  return kept;
}

/**
 * Creates a process through WMI, whose provider is its parent, so it belongs to no job object of the
 * caller. The data travels in the environment: nothing here is parsed as PowerShell. Flag 8 is
 * DETACHED_PROCESS, which leaves the server without a console.
 */
const CREATE_OUTSIDE_JOB = [
  "$ErrorActionPreference = 'Stop'",
  "$command = $env:NF_LAUNCH_COMMAND",
  "$directory = $env:NF_LAUNCH_DIRECTORY",
  "Remove-Item env:NF_LAUNCH_COMMAND, env:NF_LAUNCH_DIRECTORY",
  "$startup = ([wmiclass]'Win32_ProcessStartup').CreateInstance()",
  "$startup.ShowWindow = 0",
  "$startup.CreateFlags = 8",
  "$startup.EnvironmentVariables = [string[]](Get-ChildItem env: | ForEach-Object { $_.Name + '=' + $_.Value })",
  "$made = ([wmiclass]'Win32_Process').Create($command, $directory, $startup)",
  "if ($made.ReturnValue -ne 0) { exit 1 }",
  "$made.ProcessId",
].join("; ");

/** The pid, or null when PowerShell or WMI is missing, blocked or stuck. */
function createOutsideJob(
  args: readonly string[],
  home: string,
  env: Environment,
): Promise<number | null> {
  const powershell = join(
    process.env["SystemRoot"] ?? "C:\\Windows",
    "System32\\WindowsPowerShell\\v1.0\\powershell.exe",
  );
  const command = [process.execPath, ...args].map((arg) => `"${arg}"`).join(" ");
  return new Promise((resume) => {
    execFile(
      powershell,
      ["-NoProfile", "-NonInteractive", "-Command", CREATE_OUTSIDE_JOB],
      {
        cwd: home,
        env: { ...env, NF_LAUNCH_COMMAND: command, NF_LAUNCH_DIRECTORY: home },
        timeout: OUTSIDE_JOB_MS,
        windowsHide: true,
      },
      (error, stdout) => {
        const pid = Number(stdout.trim());
        resume(error === null && Number.isInteger(pid) && pid > 0 ? pid : null);
      },
    );
  });
}

/**
 * Starts the server process and answers its pid, null when it cannot be created. It has no console,
 * no handle of the caller's and a working directory in the NF home, so it outlives the shell and the
 * worktree it was started from. On Windows it also leaves the job object T3 ends an agent with, which
 * `detached` alone does not.
 */
export async function launchServer(options: LaunchOptions): Promise<number | null> {
  const { home, port } = options;
  const env = serverEnvironment(options);
  const args = [
    NF_BIN,
    "serve",
    `--${BACKGROUND_SERVER_FLAG}=${codeStamp() ?? ""}`,
    `--port=${String(port)}`,
  ];
  const outside = process.platform === "win32" ? await createOutsideJob(args, home, env) : null;
  if (outside !== null) return outside;
  const child = spawn(process.execPath, args, {
    cwd: home,
    env,
    detached: true,
    windowsHide: true,
    stdio: "ignore",
  });
  child.on("error", () => undefined);
  child.unref();
  return child.pid ?? null;
}

/**
 * Leaves `nf serve --background` to a process of its own, for callers that do not wait: a
 * coordinator's write and a server whose code changed. What it complains about goes to the log.
 */
export function startWithoutWaiting(options: LaunchOptions): void {
  const { home, port } = options;
  const log = openLog(home);
  try {
    const child = spawn(
      process.execPath,
      [NF_BIN, "serve", "--background", "--unless-stopped", `--port=${String(port)}`],
      {
        cwd: home,
        env: serverEnvironment(options),
        detached: true,
        windowsHide: true,
        stdio: ["ignore", "ignore", log],
      },
    );
    child.on("error", () => undefined);
    child.unref();
  } finally {
    closeSync(log);
  }
}
