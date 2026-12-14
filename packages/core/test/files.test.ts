import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { removeFile } from "../src/index.ts";
import { cleanupAll, tempDir } from "./helpers.ts";

const NODE = process.env["NF_TEST_NODE"] ?? "node";
const HELPER = join(import.meta.dir, "..", "src", "system", "files.ts");

afterEach(cleanupAll);

describe("removeFile", () => {
  test("removes a file whose path is not ASCII", () => {
    const file = join(tempDir("jardín-ñ-"), "captura.png");
    writeFileSync(file, "");
    removeFile(file);
    expect(existsSync(file)).toBe(false);
  });

  test("removes it under node, whose rmSync keeps a path that is not ASCII", () => {
    const file = join(tempDir("jardín-ñ-"), "captura.png");
    writeFileSync(file, "");
    const script = join(tempDir("nf-files-"), "remove.mjs");
    writeFileSync(
      script,
      `import { removeFile } from ${JSON.stringify(pathToFileURL(HELPER).href)};\n` +
        "removeFile(process.argv[2]);\n",
    );
    const result = spawnSync(NODE, [script, file], { encoding: "utf8" });
    expect(result.stderr).toBe("");
    expect(existsSync(file)).toBe(false);
  });

  test("leaves a path that is not there", () => {
    expect(() => removeFile(join(tempDir("nf-files-"), "absent.png"))).not.toThrow();
  });
});
