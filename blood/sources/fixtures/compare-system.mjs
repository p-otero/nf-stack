// node --no-warnings compare-system.mjs <probe>
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import * as Effect from "../../../packages/core/node_modules/effect/dist/Effect.js";
import { compare, shown } from "./compare.mjs";

const system = (name) => import(`../../../packages/core/src/system/${name}.ts`);
const [machine, project, artifacts, skills, page, bundle, t3, home] = await Promise.all(
  ["machine-config", "project-config", "artifacts", "skills", "board-page", "board-bundle", "t3-project-file", "home"].map(system),
);
const probe = process.argv[2];
const base = mkdtempSync(join(tmpdir(), "nf-system-"));
const write = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
};

const documents = [
  "", "# only a comment\n", "null\n", "{}\n", "[]\n", "text\n", "3\n", "sync: {}\n", "sync:\n", "sync:\n  intervalMinutes: 3\n", "sync:\n  intervalMinutes: 0\n",
  "sync:\n  intervalMinutes: -5\n", "sync:\n  intervalMinutes: soon\n", "sync:\n  intervalMinutes: 1.5\n", "sync:\n  intervalMinutes: 0x10\n", "sync:\n  intervalMinutes: 1e1\n", "sync:\n  intervalMinutes: \"5\"\n",
  "sync:\n  minutes: 4\n", "telemetry: {}\nsync:\n  a: 1\n  2: x\nserve:\n  port: 1\n", "serve:\n  autoStart: true\n", "serve: {autoStart: false}\n", "serve:\n  autoStart: yes\n", "serve:\n  autoStart: later\nsync:\n  intervalMinutes: soon\n",
  "sync: [\n", "sync:\n  intervalMinutes: 1\n  intervalMinutes: 2\n", "sync: &a\n  intervalMinutes: 7\nserve: {}\n", "sync: *missing\n", "a: 1\n---\nb: 2\n", "\uFEFFsync:\r\n  intervalMinutes: 4\r\n",
  "t3DeepLinks: false\ndefaultBranch: ' develop '\n", "defaultBranch: ''\n", "defaultBranch: 3\n",
  "stages:\n  staging:\n    branch: develop\n    label: Staging\n    tone: amber\n  prod:\n    tag: v*\n", "stages:\n  Bad Id:\n    branch: a\n  pr:\n    tag: b\n  both:\n    branch: a\n    tag: b\n  neither: {}\n  blank:\n    branch: c\n    label: '  '\n",
  "stages:\n  b2:\n    branch: x\n  1:\n    branch: x\n  0:\n    tag: t\n", "stages:\n  a:\n    branch: 5\n", "stages: []\n", "stages:\n",
  "ui:\n  themes: [dark]\n", "ui:\n  themes: []\n", "ui:\n  themes: [dark, dark]\n", "ui:\n  themes: [blue]\n", "ui:\n  themes: dark\n", "ui:\n  review: {}\n",
  "ui:\n  review:\n    paths: ['src/**', '!src/gen/**']\n    maxChangedLines: 40\n    maxChangedFiles: 2\n    newScreens: coordinator\n    themeOrTokens: human\n", "ui:\n  review:\n    paths: []\n    maxChangedLines: -1\n    maxChangedFiles: -2\n    other: 1\n",
  "ui:\n  review:\n    paths: ['', '!', a]\n", "ui:\n  review:\n    newScreens: nobody\n", "ui:\n  review:\n    maxChangedLines: 1.5\n", "nested: {a: [1, 2]}\nui: {x: 1}\n", "~: 1\ntrue: 2\n1.50: 3\n",
  "defaultBranch: |\n  main\n", "defaultBranch: >-\n  a\n  b\n", "defaultBranch: \"a\\u00e9\\tb\"\n", "defaultBranch: !!str 3\n", "t3DeepLinks: True\n", "t3DeepLinks: 'true'\n",
];
const homes = documents.map((text, at) => {
  const folder = join(base, "homes", String(at));
  write(join(folder, "config.yaml"), text);
  write(join(folder, "projects", "AB.yaml"), text);
  return folder;
});
mkdirSync(join(base, "homes", "folder", "config.yaml"), { recursive: true });
mkdirSync(join(base, "homes", "folder", "projects", "AB.yaml"), { recursive: true });
homes.push(join(base, "homes", "folder"), join(base, "homes", "absent"));

const fronts = [
  "---\nname: nf-x\ndescription: text\n---\nbody\n", "---\r\nname: nf-x\r\n---\r\nbody", "name: x\n", "---\nname: [\n---\n", "---\n- a\n---\n", "---\n---\n", "\uFEFF---\na: 1\n---", "intro\n---\na: 2\n---\n", "---\na: 1\n--- \nb: 2\n---\nrest\n", "---\nonly start\n", "",
  "---\na: 'x: y'\nb: \"\\\"q\\\"\"\nc: {d: [1, two, 3.5, null, ~]}\n---\n",
].map((text, at) => write(join(base, "fronts", `${at}.md`), text));

const root = resolve(import.meta.dirname, "../../..");
const skillsDir = join(base, "skills ñ & 100%");
for (const name of ["nf-b", "nf-a", "nf-ñ", "other", "nf-empty"]) mkdirSync(join(skillsDir, name), { recursive: true });
for (const name of ["nf-b", "nf-a", "nf-ñ", "other"]) write(join(skillsDir, name, "SKILL.md"), `---\nname: ${name}\n---\n`);
write(join(skillsDir, "nf-file"), "x");
/** A home with a real folder, a link to somewhere else and a broken link in the way. */
const linkHome = (name) => {
  const folder = join(base, "links", name);
  const elsewhere = join(base, "elsewhere");
  mkdirSync(elsewhere, { recursive: true });
  write(join(folder, ".agents", "skills", "nf-a", "mine.txt"), "kept");
  symlinkSync(elsewhere, join(folder, ".agents", "skills", "nf-b"), "junction");
  mkdirSync(join(folder, ".claude", "skills"), { recursive: true });
  symlinkSync(join(base, "gone"), join(folder, ".claude", "skills", "nf-b"), "junction");
  return folder;
};
const mine = { ts: linkHome("ts"), blood: linkHome("bl") };
const stamps = (text) => text.replaceAll(/\d{8}T\d{6}Z/g, "STAMP");
const tree = (folder) =>
  readdirSync(folder, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(folder, entry.name);
      return entry.isDirectory() ? [entry.name, ...tree(path).map((name) => `${entry.name}/${name}`)] : [`${entry.name}${entry.isSymbolicLink() ? ` -> ${readdirSync(path).join()}` : ""}`];
    })
    .map(stamps)
    .toSorted();

const projectFiles = [
  null, "{}", "[]", "nope", '{"scripts":[]}', '{"$schema":"x","scripts":[{"name":"Dev","command":"bun dev","extra":1},{"name":"Board","command":"old","icon":"test"}],"later":{"a":[1,2.50,{}],"b":[]}}',
  '{"scripts":[{"name":"Board","command":"a"},{"name":"Board","command":"b"}],"iconPath":"i.png"}', '{"scripts":[{"name":"x"}]}', '{"scripts":[{"name":"x","command":"y","icon":"star"}]}', '{"iconPath":3}', '{"scripts":{}}', '\uFEFF{}', '{"n":1e3,"t":"\\u00e9<ñ"}',
];
const roots = { ts: [], blood: [] };
for (const side of ["ts", "blood"])
  projectFiles.forEach((text, at) => {
    const folder = join(base, side === "ts" ? "t3-ts" : "t3-bl", String(at));
    mkdirSync(folder, { recursive: true });
    if (text !== null) write(join(folder, "t3.json"), text);
    roots[side].push(folder);
  });

const big = write(join(base, "big.PNG"), Buffer.alloc(15_728_641));
const image = write(join(base, "año.webp"), Buffer.from([0, 255, 13, 10, 26]));
const pages = { good: write(join(base, "good.html"), `a${page.BOARD_DATA_MARKER}b`), bad: write(join(base, "bad.html"), "a") };

/** Neither YAML nor JSON parsers share their wording, only that there is an error. */
const unworded = (text) => text.replaceAll(/((?:yaml|json|does not parse): )(?:(?!\\n {2}).)*?("\}$)/g, "$1...$2");
const swap = (text) => text.replaceAll("t3-ts", "t3-bl").replaceAll("\\\\links\\\\ts", "\\\\links\\\\bl");
const plain = (run) => {
  try {
    return JSON.stringify(run());
  } catch (e) {
    return JSON.stringify({ code: "Error", message: e.message });
  }
};
const answer = async (a) => {
  const [ask, ...rest] = a;
  if (ask === "machine") return shown(machine.loadMachineConfig(rest[0]));
  if (ask === "project") return shown(project.loadProjectConfig(...rest));
  if (ask === "artifact") return shown(artifacts.readArtifactSource(rest[0]).pipe(Effect.map((r) => ({ size: r.size, sha256: r.sha256, mime: artifacts.artifactMimeType(rest[0]) ?? null }))));
  if (ask === "link") return plain(() => skills.linkSkills({ skillsDir: rest[0], home: mine.ts, dryRun: rest[2] === "dry", force: rest[3] === "force" }));
  if (ask === "skills") return plain(() => skills.listSkills(rest[0]));
  if (ask === "front") return plain(() => skills.parseSkillFrontmatter("nf-x", readFileSync(rest[0], "utf8")));
  if (ask === "page") return shown(bundle.shippedBoardPage(rest[0]));
  if (ask === "embed") return JSON.stringify(page.renderBoardSnapshot(rest[0], rest[1]));
  if (ask === "t3") return shown(t3.initBoardScript({ root: rest[0].replace("t3-bl", "t3-ts"), command: rest[1], port: Number(rest[2]), prefix: rest[3] }));
  if (ask === "text") return JSON.stringify(readFileSync(rest[0].replace("t3-bl", "t3-ts"), "utf8"));
  if (ask === "home") return JSON.stringify([home.nfHome(), home.t3StatePath(), home.pricesPath(), String(home.backupKeep())]);
  throw new Error(ask);
};
const normal = (text) => stamps(unworded(swap(text)));

const questions = [
  ...homes.flatMap((folder) => [["machine", folder], ["project", folder, "AB"]]),
  ...fronts.map((file) => ["front", file]),
  ["skills", skillsDir], ["skills", join(root, "skills")],
  ...readdirSync(join(root, "skills")).filter((name) => name.startsWith("nf-")).map((name) => ["front", join(root, "skills", name, "SKILL.md")]),
  ["link", skillsDir, mine.blood, "dry", "-"], ["link", skillsDir, mine.blood, "dry", "force"], ["link", skillsDir, mine.blood, "-", "-"], ["link", skillsDir, mine.blood, "-", "-"], ["link", skillsDir, mine.blood, "-", "force"], ["link", skillsDir, mine.blood, "-", "force"],
  ["artifact", big], ["artifact", image], ["artifact", join(base, "none.gif")], ["artifact", base], ["artifact", pages.good],
  ["page", pages.good], ["page", pages.bad], ["page", join(base, "none.html")],
  ["embed", `x${page.BOARD_DATA_MARKER}y$&${page.BOARD_DATA_MARKER}`, "</script> $& ñ"], ["embed", "nothing", "x"],
  ...roots.blood.flatMap((folder, at) => [["t3", folder, "nf serve", "4646", "AB"], ["t3", folder, "nf serve", "4646", "AB"], ...(existsAfter(at) ? [["text", join(folder, "t3.json")]] : [])]),
  ["home"],
];
function existsAfter(at) {
  return [0, 1, 4, 5, 6, 12].includes(at);
}

const good = await compare(probe, "system", questions, answer, {}, normal);
const trees = [tree(mine.ts), tree(mine.blood)].map((names) => JSON.stringify(names));
console.log(trees[0] === trees[1] ? `linked folders equal: ${JSON.parse(trees[0]).length} entries` : `DIFFERENT linked folders\n${trees.join("\n")}`);
const environments = [{ NF_HOME: "x:/y", NF_T3_STATE: "s", NF_PRICES: "p", NF_BACKUP_KEEP: "3" }, ...["0", "-1", "1.5", " 12 ", "0x10", "1e1", "", "x", "1_0", "Infinity", "+4", "9007199254740993"].map((n) => ({ NF_BACKUP_KEEP: n, NF_HOME: "" }))];
let same = true;
for (const env of environments) {
  const kept = { ...process.env };
  Object.assign(process.env, env);
  same = (await compare(probe, "system", [["home"]], answer, env, normal, true)) && same;
  process.env = kept;
}
console.log(`home: ${same ? "equal" : "DIFFERENT"} under ${environments.length} environments`);
console.log(`files kept in ${base}`);
process.exit(good && same && trees[0] === trees[1] ? 0 : 1);
