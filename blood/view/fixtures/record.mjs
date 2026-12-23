// Writes a test file of this package from the answers of the React board's own functions.
// Run from the repository root: bun blood/view/fixtures/record.mjs text telemetry …
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const board = resolve("packages/board/src");
/** Inside the board, so that what is built finds the board's own packages. */
const cache = resolve("packages/board/node_modules/.nf-view");
const fixtures = resolve("blood/view/fixtures");

/** Functions the board keeps to one file, which the recorders need. */
const PRIVATE = {
  "components/ui/commit-graph-cell.tsx": ["runsOf"],
  "components/ui/commit-history-row.tsx": ["CommitDetails"],
  "components/ui/git-tree.tsx": ["fileKinds", "GitTreeRow"],
  "components/ui/repository-select.tsx": ["RepositoryState"],
  "components/nf/git/checkout-status.tsx": ["upstreamText"],
  "components/nf/git/worktree-select.tsx": ["labelOf"],
  "components/nf/inbox/inbox-history.tsx": ["answerOf", "HistoryRow"],
  "components/nf/inbox/inbox-tab.tsx": ["ReadyBar"],
  "components/ui/diff-stat.tsx": ["barBlocks"],
  "components/ui/diff-view-rows.tsx": ["splitAtToneAndHighlightBoundaries", "srLabel"],
  "components/ui/diff-file-header.tsx": ["FilePath"],
  "components/ui/git-diff-tree.tsx": ["itemsOf"],
};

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
    build.onResolve({ filter: /^@nf\// }, ({ path }) => ({ path: Bun.resolveSync(path, board) }));
    build.onResolve({ filter: /\.css$/ }, () => ({ path: "css", external: true }));
  },
};

export async function run(file, args = []) {
  mkdirSync(cache, { recursive: true });
  const out = mkdtempSync(join(cache, "build-"));
  try {
    const built = await Bun.build({ entrypoints: [join(fixtures, file), join(fixtures, "dom.mjs")], target: "node", outdir: out, packages: "external", plugins: [expose] });
    if (!built.success) throw new Error(built.logs.join("\n"));
    const [script, dom] = built.outputs.map(({ path }) => path);
    const node = spawn("node", ["--import", pathToFileURL(dom).href, script, ...args], {
      stdio: "inherit",
      env: { ...process.env, TZ: "Europe/Madrid", NODE_ENV: "development" },
    });
    const [status] = await once(node, "exit");
    if (status !== 0) throw new Error(`${file}: node ended with ${status}`);
  } finally {
    rmSync(out, { recursive: true });
  }
}

if (import.meta.main) {
  const names = process.argv.slice(2);
  if (names[0] === "compare") await run("compare.mjs", names.slice(1));
  else {
    const runs = await Promise.allSettled(names.map((name) => run(`record-${name}.mjs`)));
    for (const { reason } of runs) if (reason) throw reason;
  }
}
