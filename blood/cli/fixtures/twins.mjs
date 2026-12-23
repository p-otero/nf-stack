/**
 * What the comparisons of whole command lines share: the TypeScript CLI and the Blood one in twin
 * folders, each with its own user folder, NF home, project and port.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pageData } from "../../board/fixtures/page-data.mjs";
import { BIN, ROOT } from "../../board/fixtures/servers.mjs";
import { coverWhole, heard } from "../../work/fixtures/cover.mjs";

export const inCheckout = (exe) => existsSync(exe) && exe.startsWith(ROOT);

export function openTwins(exe) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "nf-cmd-")));
  const SIDES = { ts: [process.execPath, BIN], blood: [exe] };

  const freePort = () =>
    new Promise((found) => {
      const server = createServer().listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        server.close(() => found(port));
      });
    });

  /** A twin folder: its own user folder, NF home, project and port, and nothing of this machine. */
  async function twin(name, side) {
    const root = join(dir, `${name}-${side}`);
    const at = { side, root, home: join(root, "nf"), user: join(root, "user"), cwd: join(root, "repo"), port: await freePort(), since: new Date().toISOString() };
    for (const path of [at.user, at.cwd]) mkdirSync(path, { recursive: true });
    const kept = Object.entries(process.env).filter(([key]) => !/^(?:NF_|T3CODE_|T3_|PI_|NODE_|HOME$)/i.test(key));
    at.env = {
      ...Object.fromEntries(kept),
      HOME: at.user, USERPROFILE: at.user, NF_HOME: at.home, NF_OFFLINE: "1",
      NF_T3_STATE: join(root, "absent.sqlite"), NF_PI_SESSIONS: join(root, "absent-pi"), NF_PRICES: join(root, "absent-prices.json"),
      NF_T3_CLI: join(root, "absent-t3.cmd"), NF_TAILSCALE_CLI: join(root, "absent-tailscale"),
    };
    spawnSync("git", ["init", "-q", "-b", "main"], { cwd: at.cwd });
    made.push(at);
    return at;
  }

  const recorded = (at) => {
    const file = join(at.home, "serve/server.json");
    return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).port : undefined;
  };
  const asksForItsPort = (args) => args.includes("--port") || args.includes("--nope") || args[1] === "later";
  /** Refuses a line that could fall back to the default port, where a person's own board may run. */
  function keepOffTheDefaultPort(at, args) {
    const config = join(at.home, "config.yaml");
    const startsAlone = args[0] !== "serve" && existsSync(config) && readFileSync(config, "utf8").includes("autoStart: true");
    const usesRecord = args[0] === "serve" && (["status", "stop"].includes(args[1]) || args.includes("--background") || args.includes("--private"));
    if (args[0] !== "serve" && !startsAlone) return;
    if ((usesRecord || startsAlone) && recorded(at) !== at.port) throw new Error(`${args.join(" ")}: the home records no port of its own`);
    if (!usesRecord && !startsAlone && !asksForItsPort(args)) throw new Error(`${args.join(" ")}: would take the default port`);
  }

  const nf = async (at, args, env = {}) => {
    keepOffTheDefaultPort(at, args);
    if (!{ ...at.env, ...env }.NF_TAILSCALE_CLI) throw new Error(`${args.join(" ")}: would look for the Tailscale of this machine`);
    return new Promise((done) => {
      const [command, ...before] = SIDES[at.side];
      const words = [...before, ...args];
      const [given, seen] = at.side === "ts" ? coverWhole(words, { ...at.env, ...env }) : [words, { ...at.env, ...env }];
      const child = spawn(command, given, { cwd: at.cwd, env: seen, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      const out = { stdout: "", stderr: "" };
      for (const stream of ["stdout", "stderr"]) child[stream].setEncoding("utf8").on("data", (chunk) => (out[stream] += chunk));
      child.on("exit", (code) => setTimeout(() => done({ code, ...out }), 50));
    });
  };

  /** What may differ between two runs of the same line. */
  function settled(text, at) {
    const inJson = JSON.stringify(at.root).slice(1, -1);
    return text
      .replaceAll(JSON.stringify(inJson).slice(1, -1), "ROOT").replaceAll(inJson, "ROOT").replaceAll(at.root, "ROOT").replaceAll(at.root.replaceAll("\\", "/"), "ROOT")
      .replaceAll(new RegExp(`\\b${at.port || "no port"}\\b`, "g"), "PORT")
      .replaceAll(/data:image\/jpeg;base64,[A-Za-z0-9+/=]+/g, "a thumbnail")
      .replaceAll(/\b20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g, (moment) => (moment >= at.since ? "NOW" : moment))
      .replaceAll(/\b20\d{6}T\d{6}Z/g, "STAMP")
      .replaceAll(/(?<=ok on port )\d+/g, "FREE")
      .replaceAll(/(?<="pid":)\d+|(?<=\bpid +)\d+/g, "PID")
      .replaceAll(/(?<="bytes":)\d+/g, "BYTES")
      // A Blood install has no Node, so its first section has one row less.
      .replaceAll(/^ {2}node {8}.*\n/gm, "");
  }

  function filesOf(at, folder) {
    const found = [];
    const walk = (path, name) => {
      const entry = lstatSync(path);
      if (entry.isSymbolicLink()) found.push(`${name} -> ${readlinkSync(path)}`);
      else if (entry.isDirectory()) for (const child of readdirSync(path)) walk(join(path, child), `${name}/${child}`);
      else {
        const read = readFileSync(path, "utf8");
        const text = settled(name.endsWith(".html") ? (pageData(read) ?? read) : read, at);
        found.push(`${settled(name, at)} ${text.length < 4_000 ? text : createHash("sha256").update(text).digest("hex")}`);
      }
    };
    if (existsSync(folder)) walk(folder, "");
    return found.toSorted().join("\n");
  }

  const results = [];
  const made = [];
  /** The same line on both sides, which has to end with `code` unless it is null; `look` adds what else it left. */
  async function same(name, twins, args, { code: expected = 0, env = () => ({}), look = () => "", loose = (text) => text } = {}) {
    const [ts, blood] = await Promise.all(
      twins.map(async (at) => {
        const { code, stdout, stderr } = await nf(at, typeof args === "function" ? args(at) : args, env(at));
        return loose(settled(`exit ${code}\n${stdout}\n--- err\n${stderr}\n--- left\n`, at) + settled(await look(at), at));
      }),
    );
    const asked = expected === null || ts.startsWith(`exit ${expected}\n`);
    results.push({ name: asked ? name : `${name}, which should end with ${expected}`, same: ts === blood && asked, ts, blood });
    if (ts === blood) heard(name, [ts], []);
  }
  const twins = (name) => Promise.all(["ts", "blood"].map((side) => twin(name, side)));

  /** Stops the servers that are left and deletes the twin folders. */
  const close = async () => {
    await Promise.all(made.filter((at) => recorded(at) === at.port).map((at) => nf({ ...at, side: "ts" }, ["serve", "stop"])));
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (error) {
      console.error(`left behind ${dir}: ${error.message}`);
    }
  };

  /** Prints what differs and sets the exit code. */
  const report = (started, show) => {
    const realHome = join(homedir(), ".nf");
    const named = results.filter(({ ts, blood }) => [ts, blood].some((text) => text.includes(realHome) || text.includes(JSON.stringify(realHome).slice(1, -1))));
    if (named.length > 0) throw new Error(`the real home is named by: ${named.map(({ name, ts }) => `${name} (${ts.includes(realHome) ? "ts" : "blood"})`).join(", ")}`);
    const different = results.filter((one) => !one.same);
    for (const { name, ts, blood } of different) {
      const other = [...blood];
      const at = Math.max(0, [...ts].findIndex((char, index) => char !== other[index]));
      console.log(`DIFFERENT ${name}\n--- ts\n${ts.slice(Math.max(0, at - 200), at + 400)}\n--- blood\n${blood.slice(Math.max(0, at - 200), at + 400)}\n`);
    }
    if (show) for (const { name, blood } of results) console.log(`== ${name}\n${blood.slice(0, 700)}`);
    console.log(`${results.length - different.length} of ${results.length} lines equal in ${((performance.now() - started) / 1000).toFixed(0)} s`);
    process.exitCode = different.length === 0 && results.length > 0 ? 0 : 1;
  };
  /** Two texts that are not the output of a line. */
  const equal = (name, both, texts) => {
    const [ts, blood] = both.map((at, index) => settled(texts[index], at));
    results.push({ name, same: ts === blood, ts, blood });
  };
  return { dir, SIDES, twins, nf, equal, same, settled, filesOf, recorded, results, freePort, close, report };
}
