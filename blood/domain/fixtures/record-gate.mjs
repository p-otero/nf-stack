// Writes the tests of review_gate and ui_change from the TS answers.
// Run from the repository root: node --no-warnings blood/domain/fixtures/record-gate.mjs
import { domainImport, list, lit, opt, read, shown, suite, variant } from "./blood-test.mjs";

const rules = await domainImport("review-gate.ts");
const ui = await domainImport("ui-change.ts");
const type = (name) => `nf.contracts.${name}`;

const r = suite("review_gate");
const item = (evidence, extra = {}) => ({ position: 1, text: "it works", result: evidence === null ? "unverified" : "pass", evidence, ...extra });
const facts = (over = {}) => ({ key: "NF-001", kind: "implementation", strategy: "direct", acceptance: [], changed_paths: [], created_paths: [], module_collisions: [], manifest_changes: [], diff_lines: 0, ...over });
const judge = (gate, given) => {
  const verdict = rules.evaluateReviewGate(gate, given);
  return [`verdict_line(${gate === null ? ".None" : `.Some(${read(type("ReviewGate"), gate)})`}, ${read("ReviewGateFacts", given)})`, `${verdict.review} ${verdict.rule} ${verdict.reason}`];
};
const always = (when, given) => judge({ default: "never", always_when: when }, facts(given));
const collisions = rules.moduleCollisions(["src/members.ts", "src/members.tsx"]);
r.test("always_when applies its rules in order", [
  judge(null, facts()),
  judge({}, facts()),
  always({ kinds: ["design"] }, { kind: "design" }),
  always({ kinds: ["design"] }),
  always({ strategy: ["review", "plan"] }, { strategy: "plan" }),
  always({ strategy: ["review"] }, { strategy: null }),
  always({ paths: ["**/migrations/**", "**/package.json"] }, { changed_paths: ["src/index.ts", "apps/web/package.json"] }),
  always({ paths: ["src/**"] }, { changed_paths: ["src/a", "src/b", "src/c", "src/d", "src/e"] }),
  always({ paths: [] }, { changed_paths: ["src/index.ts"] }),
  always({ lockfile_changed: true }, { changed_paths: ["bun.lock"] }),
  always({ lockfile_changed: false }, { changed_paths: ["bun.lock"] }),
  always({ lockfile_changed: true }, { changed_paths: ["bun.lock"], created_paths: ["bun.lock"] }),
  always({ lockfile_changed: "created_too" }, { changed_paths: ["bun.lock"], created_paths: ["bun.lock"] }),
  always({ lockfile_changed: "created_too" }, { changed_paths: ["bun.lock", "a/yarn.lock"], created_paths: ["bun.lock"] }),
  always({ module_collision: true }, { module_collisions: collisions }),
  always({ module_collision: false }, { module_collisions: collisions }),
  always({ diff_lines_over: 400 }, { diff_lines: 401 }),
  always({ diff_lines_over: 400 }, { diff_lines: 400 }),
  always({ diff_lines_over: 0 }, { diff_lines: 1 }),
  always({ unverified_acceptance: true }, { acceptance: [item("ran the suite")] }),
  always({ unverified_acceptance: true }, { acceptance: [item(null), item("cmd: x"), item("cmd: x", { stale_since: "NF-001-A2" })] }),
  always({ unverified_acceptance: true }, { acceptance: [item("  cmd: bun test")] }),
]);
r.test("never_when and the default come after", [
  judge({ default: "always", never_when: { diff_lines_under: 40 } }, facts({ diff_lines: 39 })),
  judge({ default: "always", never_when: { diff_lines_under: 40 } }, facts({ diff_lines: 40 })),
  judge({ default: "always", never_when: { all_acceptance_by_command: true } }, facts({ acceptance: [item("cmd: a"), item("cmd: b")] })),
  judge({ default: "always", never_when: { all_acceptance_by_command: true } }, facts({ acceptance: [item("cmd: a"), item("by hand")] })),
  judge({ default: "always", never_when: { all_acceptance_by_command: true } }, facts()),
  judge({ always_when: { kinds: ["design"] }, never_when: { diff_lines_under: 40 } }, facts({ kind: "design", diff_lines: 1 })),
  ...["NF-001", "NF-002", " nf-001 ", "ß-1", ""].flatMap((key) => [0.25, 0, 1, 0.5].map((rate) => judge({ default: "sample", sample_rate: rate }, facts({ key })))),
  judge({ default: "sample" }, facts()),
]);
const manifest = (base, head, unreadable = false) => always({ manifest_changed: "non_registry" }, { changed_paths: ["package.json"], manifest_changes: [{ path: "package.json", base, head, unreadable }] });
const specifiers = ["^1.2.3", "~1.2", ">=1.2.3 <2", "1.2.3", "*", "latest", "1 || 2", "git+https://example.test/lib.git#v1", "github:acme/lib", "file:../lib", "https://example.test/lib-1.0.0.tgz", "workspace:*", "npm:@acme/lib@^1.0.0", "acme/lib", "lib.TGZ", "lib.tar", "x.zip", "1.0\n", ""];
r.test("manifest changes beyond the registry name their fields", [
  ...specifiers.map((s) => manifest('{"dependencies":{"lib":"^1.0.0"}}', JSON.stringify({ dependencies: { lib: s } }))),
  manifest('{"name":"app","dependencies":{"effect":"4.1.2"}}', '{"name":"app","dependencies":{"effect":"4.1.3","@nf/contracts":"^0.4.0"}}'),
  manifest('{"scripts":{"build":"tsc"},"overrides":{"a":"1"}}', '{"scripts":{"build":"vite build"},"overrides":{"a":"2"},"exports":{".":"./b.ts"}}'),
  manifest('{"dependencies":{"a":"1"},"x":{"p":1,"q":[1,{"r":null}]}}', '{"x":{"q":[1.0,{"r":null}],"p":1},"dependencies":{"a":"1"}}'),
  manifest('{"x":[1,2]}', '{"x":[2,1]}'),
  manifest('{"x":[1,2]}', '{"x":[1]}'),
  manifest('{"x":null}', "{}"),
  manifest('{"x":1}', '{"x":"1"}'),
  manifest('{"dependencies":{"a":"file:x"}}', '{"dependencies":{"a":"file:x"}}'),
  manifest('{"dependencies":{"a":"file:x"}}', '{"dependencies":{}}'),
  manifest('{"dependencies":{"a":"1"}}', '{"dependencies":["a"]}'),
  manifest('{"devDependencies":{"a":1}}', '{"devDependencies":{"a":2}}'),
  manifest('{"name":"ui"}', "not json"),
  manifest('{"name":"ui"}', "[]"),
  manifest(null, '{"dependencies":{"effect":"4.1.2"}}'),
  manifest(null, '{"name":"app","dependencies":{}}'),
  manifest('{"name":"app"}', null),
  manifest(null, null, true),
  always({ manifest_changed: "any" }, { changed_paths: ["src/app.ts", "apps/web/package.json"] }),
  always({ manifest_changed: "any" }, { changed_paths: ["src/app.ts", "bun.lock"] }),
]);
const paths = ["package-lock.json", "bun.lock", "app/pnpm-lock.yaml", "packages/app/dist/bundle.js", "BUILD/out.js", ".next/server/page.js", "src/schema.gen.ts", "docs/guide.md", "vendor/lib.ts", "src/index.ts", "src/lock.ts", "distribution/index.js", "a/package.json", "package.json5"];
const DIFF_GATE = { ignore_paths: ["**/*.md", "vendor/**"], note_paths: ["src/**", "!src/lock.ts"] };
r.test("paths are told apart", [
  ...paths.map((p) => [`path_line(${lit(p)}, ${read(type("ReviewGate"), DIFF_GATE)})`, `${rules.isLockfilePath(p)} ${rules.isManifestPath(p)} ${rules.isBuildOutputPath(p)} ${rules.countsTowardDiff(p, DIFF_GATE, new Set(["src/schema.gen.ts"]))}`]),
  [`std.text.join(touched_note_paths(${list(paths)}, ${read(type("ReviewGate"), DIFF_GATE)}), " ")`, rules.touchedNotePaths(paths, DIFF_GATE).join(" ")],
  [`std.text.join(touched_note_paths(${list(paths)}, ${read(type("ReviewGate"), {})}), " ")`, rules.touchedNotePaths(paths, {}).join(" ")],
]);
const heads = [
  ["src/members.tsx", "src/members.ts"],
  ["src/foo/index.ts", "src/helper.js", "src/foo.ts"],
  ["src/foo.d.ts", "src/foo.ts", "src/app.css", "src/app.ts"],
  ["b.ts", "B.ts", "a.TS", "a.js", "B.mjs", "b.cjs", "index.ts", "index.js", "src/Zoo.ts", "src/Zoo.js", "src/añil.ts", "src/añil.js", "src/alto.ts", "src/alto.js"],
  [],
];
r.test("files that answer one specifier collide", heads.map((h) => [`nf.contracts.encode(module_collisions(${list(h)}))`, JSON.stringify(rules.moduleCollisions(h))]));
r.test("the sample bucket of a key", ["NF-001", " nf-001 ", "NF-002", "ñ-1", ""].map((k) => [`nf.contracts.number_text(gate_sample_bucket(${lit(k)}))`, String(rules.gateSampleBucket(k))]));
r.write([
  'priv fn verdict_line(gate: Option<nf.contracts.ReviewGate>, facts: ReviewGateFacts) -> str {\n    let verdict = evaluate_review_gate(gate, facts)\n    "${verdict.review} ${verdict.rule.text()} ${verdict.reason}"\n}',
  'priv fn path_line(path: str, gate: nf.contracts.ReviewGate) -> str {\n    let generated: Set<str> = Set.new()\n    generated.insert("src/schema.gen.ts")\n    "${is_lockfile_path(path)} ${is_manifest_path(path)} ${is_build_output_path(path)} ${counts_toward_diff(path, gate, generated)}"\n}',
]);

const u = suite("ui_change");
const file = (path, lines, added = false) => ({ path, lines, added });
const changes = [
  [],
  [file("web/src/app.tsx", 40), file("web/src/app.css", 2)],
  [file("web/src/app.tsx", 151)],
  [file("web/src/app.tsx", 1)],
  Array.from({ length: 7 }, (_, i) => file(`web/src/f${i}.tsx`, 1)),
  [file("web/src/routes/settings.tsx", 9, true), file("web/src/confirm-dialog.tsx", 9, true), file("web/src/Tabs.JSX", 1, true)],
  [file("web/src/confirm-dialog.tsx", 9), file("web/src/table.tsx", 9, true), file("web/src/routes.ts", 9, true), file("web/src/page", 1, true), file("web/src/.tsx", 1, true)],
  [file("web/src/my.page/x.tsx", 1, true), file("web/src/homepage.tsx", 1, true), file("web/src/modal.v2.vue", 1, true)],
  [file("web/src/styles/Theme.css", 3), file("web/src/globals.css", 3), file("web/themes/x.ts", 3), file("web/src/design-tokens.css", 1)],
  [file("README.md", 400), file("web/gen/page.tsx", 400, true)],
  [file("web/src/theme.css", 200), file("web/src/screens/a.svelte", 1, true)],
];
const policies = [
  [null, ui.DEFAULT_UI_REVIEW],
  [{ paths: ["web/**", "!web/gen/**"], maxChangedLines: 10, maxChangedFiles: 1, newScreens: "coordinator", themeOrTokens: "coordinator" }],
  [{ paths: ["web/**", "!web/gen/**"] }],
];
const full = (review) => ({ ...ui.DEFAULT_UI_REVIEW, ...review });
u.test("a UI change is small or large", changes.flatMap((files) => policies.map(([review]) => {
  const found = ui.classifyUiChange(files, full(review));
  return [`change_line(classify_ui_change(${read("Vec<ChangedFile>", files)}, ui_review_policy(${review === null ? ".None" : `.Some(${read(type("UiReview"), review)})`})))`, `${found.size} ${found.lines} ${found.files} [${found.reasons.join(" / ")}] ${found.text}`];
})));
const lost = ui.unmeasuredUiChange("git is missing");
u.test("an unmeasured change is large", [['change_line(unmeasured_ui_change("git is missing"))', `${lost.size} ${lost.lines} ${lost.files} [${lost.reasons.join(" / ")}] ${lost.text}`]]);
u.write(['priv fn change_line(change: UiChange) -> str { "${change.size.text()} ${change.lines} ${change.files} [${std.text.join(change.reasons, " / ")}] ${change.text}" }']);
