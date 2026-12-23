// Writes `issues_tests.blood`: the line the TS schemas report for wrong values of the contracts people write.
// Run from the repository root: node blood/contracts/fixtures/record-issues.mjs
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const root = pathToFileURL(`${process.cwd()}/`);
const require = createRequire(new URL("packages/contracts/package.json", root));
const Schema = await import(pathToFileURL(require.resolve("effect/Schema")).href);
const contracts = await import(new URL("packages/contracts/src/index.ts", root).href);
const { formatIssuePaths } = await import(new URL("packages/core/src/domain/schema-errors.ts", root).href);

const cand = { provider: "p", model: "m" };
const policy = { version: 1, analysis_mode: "review", profiles: { a: [cand] }, disabled: [], context_transfer: { default: "fresh", never_reuse_for: [] }, recovery: { pi_usage_limit_with_reset: "x", max_repair_cycles: 1, reasoning_escalations: 1 } };
const recovery = (more) => ({ ...policy, recovery: { ...policy.recovery, ...more } });
const profile = (a) => ({ ...policy, profiles: { a } });
const gate = (review_gate) => ({ ...policy, review_gate });
const values = {
  PolicyFile: [
    policy, null, [], "x", { ...policy, version: 2 }, { ...policy, version: "1" }, { ...policy, analysis_mode: "zz" }, { ...policy, analysis_mode: null }, { version: 1 }, {},
    profile(3), { ...policy, profiles: null }, profile([{ provider: "p" }]), profile([cand, { provider: 1, model: "m" }]), profile({ candidates: [{ provider: "p" }] }), profile({}), profile({ candidates: [cand], max_input_per_m: "x" }),
    profile([{ ...cand, options: { x: null } }]), profile([{ ...cand, options: null }]), profile([{ ...cand, pinned: "y" }]), profile([{ ...cand, options: { thinking: "max", n: 2, on: true } }]),
    { ...policy, disabled: "x" }, { ...policy, disabled: ["a", 1] }, { ...policy, profiles: { 12: 3 } }, { ...policy, unknown: 1 },
    recovery({ max_repair_cycles: 1.5 }), recovery({ max_repair_cycles: "1" }), recovery({ max_repair_cycles: 1e300 }), recovery({ quota_block_minutes: 0 }), recovery({ quota_block_minutes: 0.5 }), recovery({ quota_block_minutes: null }), recovery({ quota_block_minutes: 5 }),
    gate({ always_when: { lockfile_changed: "x" } }), gate({ always_when: { lockfile_changed: 3 } }), gate({ always_when: { lockfile_changed: "created_too", manifest_changed: "any" } }), gate({ always_when: { kinds: ["x"] } }), gate({ default: "x" }), gate({ default: 3 }), gate({ sample_rate: "x" }), gate([]), gate({ always_when: { manifest_changed: "all" } }),
    { ...policy, prices: { a: { input_per_m: 1 } } }, { ...policy, limits: { per_route: { "a:b": 1.5 } } }, { ...policy, limits: { max_writers: 2, per_route: { "a:b": 1 } } },
  ],
  MachineConfig: [{}, { sync: { intervalMinutes: "x" } }, { sync: null }, { serve: { autoStart: 1 } }, { sync: { intervalMinutes: 0 }, serve: { autoStart: false } }],
  ProjectConfig: [{}, { stages: { a: { branch: 1 } } }, { ui: { themes: ["x"] } }, { stages: { "a b": 3 } }, { ui: { review: { newScreens: "me" } } }, { ui: { review: { paths: ["**"], maxChangedLines: 1.5 } } }],
  CatalogProvider: [{ provider_instance_id: "a" }, { provider_instance_id: "a", display_name: 3 }, { provider_instance_id: "a", display_name: null, can_run_child_task: true, disabled: false, constraints: [], models: [{ id: "m", label: null, options: [{ id: "o", values: ["x", 1, {}] }] }] }],
  ReviewDecision: [{ review: true, rule: "r", reason: "x", diff_lines: 1, touched_note_paths: [], base: null }, { review: true, rule: "r", reason: "x", diff_lines: 1, touched_note_paths: [], base: 1 }],
  QuestionOption: [{ id: "o1", label: "x", detail: null }, { id: "o1", label: "x" }],
};
const lines = Object.entries(values).flatMap(([name, list]) =>
  list.map((value) => {
    const decoded = Schema.decodeUnknownResult(contracts[name])(value);
    const issue = decoded._tag === "Success" ? "" : formatIssuePaths(decoded.failure.issue).join("\n");
    const call = name === "ReviewDecision" ? "decision_outcome(" : `outcome<${name}>(${name}.shape(), `;
    return `    assert ${call}r##"${JSON.stringify(value)}"##) == r##"${decoded._tag === "Success" ? JSON.stringify(decoded.success) : issue}"##`;
  }),
);
writeFileSync(
  new URL("blood/contracts/issues_tests.blood", root),
  `namespace nf.contracts

priv fn decision_outcome(json: str) -> str {
    let .Some(value) = parse_json(json) else { return "not JSON" }
    try { encode(ReviewDecision.read(value)?) } catch {
        Issue { path, message } => Issue { path: path.clone(), message: message.clone() }.line(""),
    }
}

/// The value written back, or the line that says what is wrong with it.
priv fn outcome<T: std.Json>(shape: Shape, json: str) -> str {
    let .Some(value) = parse_json(json) else { return "not JSON" }
    try { encode(decode_value<T>(shape, value)?) } catch {
        Issue { path, message } => Issue { path: path.clone(), message: message.clone() }.line(""),
    }
}

test "wrong values are reported like the TS schemas" {
${lines.join("\n")}
}
`,
);
