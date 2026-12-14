import * as Effect from "effect/Effect";
import { BOARD_SCRIPT_NAME, initBoardScript } from "@nf/core";
import { parse, portValue } from "../args.ts";
import { COMMAND_SPECS } from "../command-specs.ts";
import { Cli, groupCommand } from "../context.ts";
import { DEFAULT_BOARD_PORT } from "./serve-health.ts";

const IMPORT_HINT =
  "Import it in T3 Code: project Actions settings -> Import scripts -> Import from t3.json " +
  "(a thread's scripts menu lists it under From t3.json)";

const boardCommand = (port: number): string =>
  port === DEFAULT_BOARD_PORT ? "nf serve" : `nf serve --port ${port}`;

const init = Effect.fn("cli.t3.init")(function* (argv: string[]) {
  const cli = yield* Cli;
  const a = yield* parse(argv, COMMAND_SPECS["t3 init"], 0);
  const port = yield* portValue(a.str("port"), DEFAULT_BOARD_PORT, 1);
  const project = yield* cli.project;
  const result = yield* initBoardScript({
    root: project.root_path,
    prefix: project.prefix,
    port,
    command: boardCommand(port),
  });
  const outcome = result.created ? "created" : result.changed ? "updated" : "unchanged";
  return yield* cli.emit(
    result,
    () =>
      `nf t3 init: ${outcome} ${result.file}\n` +
      `  ${BOARD_SCRIPT_NAME}: ${result.script.command} (preview ${result.script.previewUrl})\n` +
      IMPORT_HINT,
  );
});

export const T3_COMMANDS = { init };

export const t3 = groupCommand("t3", T3_COMMANDS);
