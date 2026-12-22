import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import { NfError, errorText, isBusy, isNfError, nfHome } from "@nf/core";
import { ExitStatus, UsageError, readArgv } from "./args.ts";
import type { Spec } from "./args.ts";
import { COMMAND_SPECS } from "./command-specs.ts";
import * as Cli from "./context.ts";
import type { Io } from "./context.ts";
import { isBackgroundServer } from "./commands/serve-launch.ts";
import { logIo } from "./commands/serve-state.ts";
import { COMMANDS } from "./dispatch.ts";
import { helpAll, helpIndex, resolveHelp } from "./help.ts";
import { version } from "./version.ts";

async function readStdin(): Promise<string | null> {
  if (process.stdin.isTTY) return null;
  const chunks: Uint8Array[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

const processIo: Io = {
  out: (t) => void process.stdout.write(t),
  err: (t) => void process.stderr.write(t),
  readStdin,
};

const usageExit = (io: Io, message: string): number => {
  io.err(`nf: ${message} (see 'nf help')\n`);
  return 2;
};

/** Print the page whose path is the longest documented prefix of `words`. */
const printHelp = (words: readonly string[], io: Io): number => {
  if (words.length === 0) {
    io.out(`${helpIndex()}\n`);
    return 0;
  }
  const resolved = resolveHelp(words);
  if (resolved === undefined) return usageExit(io, `unknown command '${words.join(" ")}'`);
  if ("unknownSubcommand" in resolved) {
    const { command, name, valid } = resolved.unknownSubcommand;
    return usageExit(io, `unknown ${command} subcommand '${name}' (${valid.join("|")})`);
  }
  io.out(`${resolved.page}\n`);
  return 0;
};

/** Help ignores the global options but must accept them, as every command does. */
const HELP_VALUE_OPTIONS: ReadonlySet<string> = new Set(["--project", "--actor"]);

const helpCommand = (rest: readonly string[], io: Io): number => {
  const words: string[] = [];
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index] ?? "";
    if (arg === "--all" || arg === "--json" || arg === "--help" || arg === "-h") continue;
    if (arg.startsWith("--project=") || arg.startsWith("--actor=")) continue;
    if (HELP_VALUE_OPTIONS.has(arg)) {
      index += 1;
      continue;
    }
    if (arg.startsWith("-")) return usageExit(io, `unknown option '${arg}' for help`);
    words.push(arg);
  }
  if (!rest.includes("--all")) return printHelp(words, io);
  if (words.length > 0) return usageExit(io, "--all takes no command");
  io.out(`${helpAll()}\n`);
  return 0;
};

const SPECS: Readonly<Record<string, Spec>> = COMMAND_SPECS;

/** `--help` or `-h` where an option name stands, never as the value of an option. */
const asksForHelp = (command: string, rest: readonly string[]): boolean => {
  const sub = `${command} ${rest[0] ?? ""}`;
  const path = Object.hasOwn(SPECS, sub) ? sub : command;
  const spec = (Object.hasOwn(SPECS, path) ? SPECS[path] : undefined) ?? {};
  return readArgv(rest, spec).optionWords.some((word) => word === "--help" || word === "-h");
};

/** Run the CLI; resolves to the process exit code. */
export async function main(
  argv: string[],
  io: Io = isBackgroundServer(argv) ? logIo(nfHome()) : processIo,
  env: Record<string, string | undefined> = process.env,
  cwd: string = process.cwd(),
): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined) {
    io.out(`${helpIndex()}\n`);
    return 2;
  }
  if (command === "--version" || command === "-v" || command === "version") {
    io.out(`nf ${version()}\n`);
    return 0;
  }
  if (command === "help" || command === "--help" || command === "-h") {
    return helpCommand(rest, io);
  }
  if (asksForHelp(command, rest)) {
    return printHelp([command, ...rest.filter((arg) => arg !== "--help" && arg !== "-h")], io);
  }
  const entry = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined;
  if (entry === undefined) return usageExit(io, `unknown command '${command}'`);
  const program = entry.run(rest).pipe(
    // The CLI entry point owns the per-invocation context.
    // oxlint-disable-next-line effecttsgo/strict-effect-provide
    Effect.provide(Cli.layer({ io, env, cwd, globals: Cli.scanGlobals(rest) })),
  );
  const exit = await Effect.runPromiseExit(program);
  if (Exit.isSuccess(exit)) return 0;
  const failure = Cause.findErrorOption(exit.cause);
  if (Option.isSome(failure)) {
    const error = failure.value;
    if (error instanceof ExitStatus) return error.code;
    if (error instanceof UsageError) {
      io.err(`nf: ${error.message} (see 'nf help')\n`);
      return 2;
    }
    if (isNfError(error)) {
      io.err(`nf: ${error.message}\n`);
      return 1;
    }
    if (isBusy(error)) {
      const busy = new NfError({
        code: "store_busy",
        message: "the store is busy with another nf command; run the command again",
      });
      io.err(`nf: ${busy.message}\n`);
      return 1;
    }
  }
  const error = Cause.squash(exit.cause);
  io.err(`nf: internal error: ${errorText(error)}\n`);
  if (env["NF_DEBUG"]) io.err(Cause.pretty(exit.cause) + "\n");
  return 1;
}
