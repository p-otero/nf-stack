import { createHash } from "node:crypto";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SHIPS_BOARD } from "./board-page.ts";

const at = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/** The launcher of this very code, both in a checkout and beside an npm install's `dist`. */
export const NF_BIN = at("../bin/nf.js");

/** What this process runs, and what a checkout builds its board page from. */
const CODE_PATHS: readonly string[] = SHIPS_BOARD
  ? [at("../package.json"), at(".")]
  : [
      ...["contracts", "core", "cli", "board"].flatMap((name) => [
        at(`../../${name}/package.json`),
        at(`../../${name}/src`),
      ]),
      at("../../board/components.json"),
    ];

/** Without one of these the install is being replaced, or is gone. */
const NEEDED: readonly string[] = [
  NF_BIN,
  ...(SHIPS_BOARD
    ? [at("../package.json"), at("./main.js"), at("./board/index.html"), at("./model-traits.yaml")]
    : [at("./main.ts")]),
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

/** Changes when an update, a pull or an edit touches the code on disk; null while it is incomplete. */
export const codeStamp = (): string | null =>
  NEEDED.every((path) => existsSync(path))
    ? createHash("sha256").update(CODE_PATHS.flatMap(fileLines).join("\n")).digest("hex")
    : null;
