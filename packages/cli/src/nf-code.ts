import { createHash } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SHIPS_BOARD } from "./board-page.ts";

const at = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/** The launcher of this very code, both in a checkout and beside an npm install's `dist`. */
export const NF_BIN = at("../bin/nf.js");

/** The files and directories this process was loaded from, its board page included. */
const CODE_PATHS: readonly string[] = SHIPS_BOARD
  ? [at("../package.json"), at(".")]
  : [
      ...["contracts", "core", "cli", "board"].flatMap((name) => [
        at(`../../${name}/package.json`),
        at(`../../${name}/src`),
      ]),
      at("../../board/components.json"),
      at("../../board/dist/index.html"),
    ];

function fileLines(path: string): string[] {
  try {
    const stat = statSync(path);
    if (!stat.isDirectory()) return [`${path} ${String(stat.size)} ${String(stat.mtimeMs)}`];
    return readdirSync(path).flatMap((name) => fileLines(join(path, name)));
  } catch {
    return [`${path} missing`];
  }
}

/** Changes when an update, a pull or an edit touches the code on disk. */
export const codeStamp = (): string =>
  createHash("sha256").update(CODE_PATHS.flatMap(fileLines).join("\n")).digest("hex");
