import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gitSupportsAheadBehind } from "../src/index.ts";
import { cleanupAll, tempDir } from "./helpers.ts";

afterEach(cleanupAll);

const PROBES = `
import * as Effect from "effect/Effect";
const { gitHasAheadBehind } = await import(process.env.NF_TEST_BRANCHES);
const [missing, repo] = process.argv.slice(-2);
const probes = await Effect.runPromise(
  Effect.gen(function* () {
    const failed = yield* gitHasAheadBehind(missing);
    const answered = yield* gitHasAheadBehind(repo);
    const kept = yield* gitHasAheadBehind(missing);
    return { failed, answered, kept };
  }),
);
console.log(JSON.stringify(probes));
`;

test("a failed git version probe is asked again, and only an answer is kept", () => {
  const dir = tempDir();
  const installed = gitSupportsAheadBehind(
    execFileSync("git", ["--version"], { encoding: "utf8" }),
  );
  const output = execFileSync(process.execPath, ["-e", PROBES, "--", join(dir, "absent"), dir], {
    cwd: join(import.meta.dir, ".."),
    encoding: "utf8",
    env: {
      ...process.env,
      NF_TEST_BRANCHES: pathToFileURL(join(import.meta.dir, "..", "src", "git", "git-branches.ts"))
        .href,
    },
  });
  expect(JSON.parse(output)).toEqual({ failed: false, answered: installed, kept: installed });
});
