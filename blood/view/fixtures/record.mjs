// Writes a test file of this package from the answers of the React board's own functions.
// Run from the repository root: bun blood/view/fixtures/record.mjs text telemetry …
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const board = resolve("packages/board/src");
const fixtures = resolve("blood/view/fixtures");

/** Functions the board keeps to one file, which the recorders need. */
const PRIVATE = {};

const expose = {
  name: "expose",
  setup(build) {
    build.onLoad({ filter: /packages[\\/]board[\\/]src[\\/].*\.tsx?$/ }, ({ path }) => {
      const names = PRIVATE[path.slice(board.length + 1).replaceAll("\\", "/")];
      if (!names) return undefined;
      return {
        contents: `${readFileSync(path, "utf8")}\nexport { ${names.join(", ")} };\n`,
        loader: path.endsWith("x") ? "tsx" : "ts",
      };
    });
    build.onResolve({ filter: /^@\// }, ({ path }) => ({ path: Bun.resolveSync(join(board, path.slice(2)), board) }));
    build.onResolve({ filter: /\.css$/ }, () => ({ path: "css", external: true }));
  },
};

export async function run(file, args = []) {
  const out = mkdtempSync(join(tmpdir(), "nf-view-"));
  try {
    const built = await Bun.build({ entrypoints: [join(fixtures, file)], target: "node", outdir: out, plugins: [expose] });
    if (!built.success) throw new Error(built.logs.join("\n"));
    const { status } = spawnSync("node", [built.outputs[0].path, ...args], {
      stdio: "inherit",
      env: { ...process.env, TZ: "Europe/Madrid", NODE_ENV: "production" },
    });
    if (status !== 0) throw new Error(`${file}: node ended with ${status}`);
  } finally {
    rmSync(out, { recursive: true });
  }
}

if (import.meta.main) for (const name of process.argv.slice(2)) await run(`record-${name}.mjs`);
