import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import {
  REVIEW_RULE,
  countsTowardDiff,
  evaluateReviewGate,
  gateSampleBucket,
  isBuildOutputPath,
  isLockfilePath,
  moduleCollisions,
  parsePolicy,
  touchedNotePaths,
  verifiedByCommand,
} from "../src/index.ts";
import type { AcceptanceItem, ManifestChange, ReviewGate, ReviewGateFacts } from "../src/index.ts";
import { rejection } from "./helpers.ts";

const POLICY = `version: 1
analysis_mode: review
profiles:
  bounded:
    - { provider: pi, model: some/model }
disabled: []
context_transfer: { default: fresh, never_reuse_for: [ review ] }
recovery: { pi_usage_limit_with_reset: schedule_task, max_repair_cycles: 2, reasoning_escalations: 1 }
`;

const acceptance = (evidence: string | null, position = 1): AcceptanceItem => ({
  position,
  text: `item ${String(position)}`,
  result: evidence === null ? "unverified" : "pass",
  evidence,
});

const facts = (over: Partial<ReviewGateFacts> = {}): ReviewGateFacts => ({
  key: "NF-001",
  kind: "implementation",
  strategy: "direct",
  acceptance: [],
  changed_paths: [],
  created_paths: [],
  module_collisions: [],
  manifest_changes: [],
  diff_lines: 0,
  ...over,
});

const manifest = (
  path: string,
  base: string | null,
  head: string | null,
  unreadable = false,
): ManifestChange => ({
  path,
  base,
  head,
  unreadable,
});

const manifestFacts = (path: string, base: string | null, head: string | null): ReviewGateFacts =>
  facts({ changed_paths: [path], manifest_changes: [manifest(path, base, head)] });

const createdManifest = (head: string): ReviewGateFacts =>
  manifestFacts("package.json", null, head);

const deletedManifest = (base: string): ReviewGateFacts =>
  manifestFacts("package.json", base, null);

const gate = (over: Partial<ReviewGate> = {}): ReviewGate => ({
  default: "never",
  ...over,
});

describe("review gate rules", () => {
  test("no review_gate reviews every task with rule default", () => {
    expect(evaluateReviewGate(null, facts())).toEqual({
      review: true,
      rule: "default",
      reason: "no review_gate in the policy",
    });
  });

  test("always_when matches kinds, then strategy, paths, lockfiles, size and acceptance", () => {
    const kinds = gate({ default: "never", always_when: { kinds: ["design"] } });
    expect(evaluateReviewGate(kinds, facts({ kind: "design" })).rule).toBe(
      REVIEW_RULE.ALWAYS_KINDS,
    );
    expect(evaluateReviewGate(kinds, facts({ kind: "implementation" })).rule).toBe(
      REVIEW_RULE.DEFAULT,
    );

    const strategy = gate({ always_when: { strategy: ["review"] } });
    expect(evaluateReviewGate(strategy, facts({ strategy: "review" })).rule).toBe(
      REVIEW_RULE.ALWAYS_STRATEGY,
    );
    expect(evaluateReviewGate(strategy, facts({ strategy: null })).rule).toBe(REVIEW_RULE.DEFAULT);

    const paths = gate({
      always_when: { paths: ["**/migrations/**", "**/auth/**", "**/package.json"] },
    });
    const protectedFacts = facts({ changed_paths: ["src/index.ts", "apps/web/package.json"] });
    const pathVerdict = evaluateReviewGate(paths, protectedFacts);
    expect(pathVerdict.rule).toBe(REVIEW_RULE.ALWAYS_PATHS);
    expect(pathVerdict.review).toBe(true);
    expect(pathVerdict.reason).toContain("apps/web/package.json");
    expect(evaluateReviewGate(paths, facts({ changed_paths: ["src/index.ts"] })).rule).toBe(
      REVIEW_RULE.DEFAULT,
    );

    const lockfiles = gate({ always_when: { lockfile_changed: true } });
    expect(
      evaluateReviewGate(lockfiles, facts({ changed_paths: ["bun.lock"], diff_lines: 0 })),
    ).toEqual({
      review: true,
      rule: REVIEW_RULE.ALWAYS_LOCKFILE_CHANGED,
      reason: "lockfile changed bun.lock",
    });

    const size = gate({ always_when: { diff_lines_over: 400 } });
    expect(evaluateReviewGate(size, facts({ diff_lines: 401 })).rule).toBe(
      REVIEW_RULE.ALWAYS_DIFF_LINES_OVER,
    );
    expect(evaluateReviewGate(size, facts({ diff_lines: 400 })).rule).toBe(REVIEW_RULE.DEFAULT);

    const unverified = gate({ always_when: { unverified_acceptance: true } });
    expect(
      evaluateReviewGate(unverified, facts({ acceptance: [acceptance("ran the suite")] })).rule,
    ).toBe(REVIEW_RULE.ALWAYS_UNVERIFIED_ACCEPTANCE);
    expect(
      evaluateReviewGate(unverified, facts({ acceptance: [acceptance("cmd: bun test")] })).rule,
    ).toBe(REVIEW_RULE.DEFAULT);
  });

  test("a lockfile the change creates only fires when created_too asks for it", () => {
    const existing = gate({ always_when: { lockfile_changed: true } });
    expect(
      evaluateReviewGate(
        existing,
        facts({ changed_paths: ["bun.lock"], created_paths: ["bun.lock"] }),
      ),
    ).toEqual({ review: false, rule: REVIEW_RULE.DEFAULT, reason: "default never" });

    const both = gate({ always_when: { lockfile_changed: "created_too" } });
    expect(
      evaluateReviewGate(both, facts({ changed_paths: ["bun.lock"], created_paths: ["bun.lock"] })),
    ).toEqual({
      review: true,
      rule: REVIEW_RULE.ALWAYS_LOCKFILE_CHANGED,
      reason: "lockfile created bun.lock",
    });
    expect(
      evaluateReviewGate(
        both,
        facts({ changed_paths: ["bun.lock"], created_paths: [], diff_lines: 2 }),
      ),
    ).toEqual({
      review: true,
      rule: REVIEW_RULE.ALWAYS_LOCKFILE_CHANGED,
      reason: "lockfile changed bun.lock",
    });
    expect(evaluateReviewGate(both, facts({ changed_paths: ["src/app.ts"] })).rule).toBe(
      REVIEW_RULE.DEFAULT,
    );
  });

  test("module_collision forces a review only when the gate asks for it", () => {
    const collisions = moduleCollisions(["src/members.ts", "src/members.tsx"]);
    const forcing = gate({ always_when: { module_collision: true } });
    expect(evaluateReviewGate(forcing, facts({ module_collisions: collisions }))).toEqual({
      review: true,
      rule: REVIEW_RULE.ALWAYS_MODULE_COLLISION,
      reason: "module collision src/members",
    });
    expect(evaluateReviewGate(forcing, facts({ changed_paths: ["src/members.tsx"] })).rule).toBe(
      REVIEW_RULE.DEFAULT,
    );
    expect(evaluateReviewGate(gate({}), facts({ module_collisions: collisions })).review).toBe(
      false,
    );
  });

  test("manifest_changed: non_registry ignores registry-only dependency edits", () => {
    const manifests = gate({ always_when: { manifest_changed: "non_registry" } });
    const registryOnly = facts({
      changed_paths: ["packages/app/package.json", "bun.lock"],
      manifest_changes: [
        manifest(
          "packages/app/package.json",
          '{"name":"app","dependencies":{"effect":"4.1.2"},"devDependencies":{"typescript":"5.9.0"}}',
          '{"name":"app","dependencies":{"effect":"4.1.3","@nf/contracts":"^0.4.0"},"devDependencies":{"typescript":"5.9.0"}}',
        ),
      ],
    });
    expect(evaluateReviewGate(manifests, registryOnly)).toEqual({
      review: false,
      rule: REVIEW_RULE.DEFAULT,
      reason: "default never",
    });

    const verdictFor = (specifier: string) =>
      evaluateReviewGate(
        manifests,
        manifestFacts(
          "package.json",
          '{"dependencies":{"lib":"^1.0.0"}}',
          JSON.stringify({ dependencies: { lib: specifier } }),
        ),
      );
    for (const registry of ["^1.2.3", "~1.2", ">=1.2.3 <2", "1.2.3", "*", "latest"]) {
      expect({ specifier: registry, verdict: verdictFor(registry).rule }).toEqual({
        specifier: registry,
        verdict: REVIEW_RULE.DEFAULT,
      });
    }
    for (const beyond of [
      "git+https://github.com/acme/lib.git#v1",
      "github:acme/lib",
      "file:../lib",
      "link:../lib",
      "https://example.test/lib-1.0.0.tgz",
      "workspace:*",
      "npm:@acme/lib@^1.0.0",
      "acme/lib",
    ]) {
      expect({ specifier: beyond, verdict: verdictFor(beyond).rule }).toEqual({
        specifier: beyond,
        verdict: REVIEW_RULE.ALWAYS_MANIFEST_CHANGED,
      });
    }
    expect(verdictFor("git+https://github.com/acme/lib.git#v1").reason).toBe(
      "package.json changed beyond registry dependencies: package.json (dependencies)",
    );
  });

  test("manifest_changed: non_registry names every field beyond dependencies", () => {
    const manifests = gate({ always_when: { manifest_changed: "non_registry" } });
    const ui = "packages/ui/package.json";

    expect(
      evaluateReviewGate(
        manifests,
        manifestFacts(
          ui,
          '{"name":"ui","scripts":{"build":"tsc"}}',
          '{"name":"ui","scripts":{"build":"vite build"}}',
        ),
      ),
    ).toEqual({
      review: true,
      rule: REVIEW_RULE.ALWAYS_MANIFEST_CHANGED,
      reason:
        "package.json changed beyond registry dependencies: packages/ui/package.json (scripts)",
    });
    expect(
      evaluateReviewGate(
        manifests,
        manifestFacts(
          ui,
          '{"name":"ui","overrides":{"effect":"4.1.2"}}',
          '{"name":"ui","overrides":{"effect":"4.1.3"}}',
        ),
      ).reason,
    ).toContain("overrides");
    expect(
      evaluateReviewGate(
        manifests,
        manifestFacts(
          ui,
          '{"name":"ui","exports":{".":"./a.ts"}}',
          '{"name":"ui","exports":{".":"./b.ts"}}',
        ),
      ).reason,
    ).toContain("exports");
    expect(
      evaluateReviewGate(
        manifests,
        manifestFacts(
          ui,
          '{"dependencies":{"effect":"4.1.2"},"scripts":{"test":"bun test"}}',
          '{"scripts":{"test":"bun test"},"dependencies":{"effect":"4.1.2"}}',
        ),
      ).rule,
    ).toBe(REVIEW_RULE.DEFAULT);
    expect(
      evaluateReviewGate(manifests, manifestFacts(ui, '{"name":"ui"}', "not json")).reason,
    ).toContain("unparsable");
  });

  test("manifest_changed: non_registry reads a created or deleted manifest as empty", () => {
    const manifests = gate({ always_when: { manifest_changed: "non_registry" } });
    expect(
      evaluateReviewGate(manifests, createdManifest('{"dependencies":{"effect":"4.1.2"}}')).rule,
    ).toBe(REVIEW_RULE.DEFAULT);
    expect(
      evaluateReviewGate(manifests, createdManifest('{"name":"app","dependencies":{}}')).reason,
    ).toContain("name");
    expect(evaluateReviewGate(manifests, deletedManifest('{"name":"app"}')).reason).toContain(
      "name",
    );
  });

  test("manifest_changed: non_registry counts a manifest git cannot read as changed", () => {
    const manifests = gate({ always_when: { manifest_changed: "non_registry" } });
    const unreadable = facts({
      changed_paths: ["package.json"],
      manifest_changes: [manifest("package.json", null, null, true)],
    });
    expect(evaluateReviewGate(manifests, unreadable)).toEqual({
      review: true,
      rule: REVIEW_RULE.ALWAYS_MANIFEST_CHANGED,
      reason: "package.json changed beyond registry dependencies: package.json (unreadable)",
    });
  });

  test("manifest_changed: any reviews every package.json change", () => {
    const anyChanged = gate({ always_when: { manifest_changed: "any" } });
    const registryOnly = facts({
      changed_paths: ["src/app.ts", "apps/web/package.json"],
      manifest_changes: [
        manifest(
          "apps/web/package.json",
          '{"dependencies":{"effect":"4.1.2"}}',
          '{"dependencies":{"effect":"4.1.3"}}',
        ),
      ],
    });
    expect(evaluateReviewGate(anyChanged, registryOnly)).toEqual({
      review: true,
      rule: REVIEW_RULE.ALWAYS_MANIFEST_CHANGED,
      reason: "package.json changed apps/web/package.json",
    });
    expect(
      evaluateReviewGate(anyChanged, facts({ changed_paths: ["src/app.ts", "bun.lock"] })).rule,
    ).toBe(REVIEW_RULE.DEFAULT);
  });

  test("always_when is applied before never_when and default", () => {
    const both = gate({
      default: "never",
      always_when: { kinds: ["design"], diff_lines_over: 400 },
      never_when: { diff_lines_under: 40 },
    });
    expect(evaluateReviewGate(both, facts({ kind: "design", diff_lines: 1 }))).toEqual({
      review: true,
      rule: REVIEW_RULE.ALWAYS_KINDS,
      reason: "kind design",
    });
    expect(evaluateReviewGate(both, facts({ diff_lines: 39 }))).toEqual({
      review: false,
      rule: REVIEW_RULE.NEVER_DIFF_LINES_UNDER,
      reason: "39 diff lines under 40",
    });
  });

  test("never_when skips small or fully command-verified changes", () => {
    const size = gate({ default: "always", never_when: { diff_lines_under: 40 } });
    expect(evaluateReviewGate(size, facts({ diff_lines: 39 }))).toEqual({
      review: false,
      rule: REVIEW_RULE.NEVER_DIFF_LINES_UNDER,
      reason: "39 diff lines under 40",
    });
    expect(evaluateReviewGate(size, facts({ diff_lines: 40 }))).toEqual({
      review: true,
      rule: REVIEW_RULE.DEFAULT,
      reason: "default always",
    });

    const byCommand = gate({ default: "always", never_when: { all_acceptance_by_command: true } });
    expect(
      evaluateReviewGate(
        byCommand,
        facts({ acceptance: [acceptance("cmd: bun test", 1), acceptance("cmd: bun run lint", 2)] }),
      ),
    ).toEqual({
      review: false,
      rule: REVIEW_RULE.NEVER_ALL_ACCEPTANCE_BY_COMMAND,
      reason: "2 acceptance items verified by command",
    });
    expect(
      evaluateReviewGate(
        byCommand,
        facts({ acceptance: [acceptance("cmd: bun test"), acceptance("checked it by hand", 2)] }),
      ).rule,
    ).toBe(REVIEW_RULE.DEFAULT);
    expect(evaluateReviewGate(byCommand, facts({ acceptance: [] })).rule).toBe(REVIEW_RULE.DEFAULT);
  });

  test("the default samples deterministically per task key", () => {
    const sample = gate({ default: "sample", sample_rate: 0.25 });
    expect(gateSampleBucket("NF-001")).toBeCloseTo(0.0647, 4);
    expect(gateSampleBucket(" NF-001 ")).toBe(gateSampleBucket("nf-001"));
    expect(evaluateReviewGate(sample, facts({ key: "NF-001" }))).toEqual({
      review: true,
      rule: REVIEW_RULE.DEFAULT,
      reason: "sampled in (0.0647 < 0.25)",
    });
    expect(evaluateReviewGate(sample, facts({ key: "NF-002" }))).toEqual({
      review: false,
      rule: REVIEW_RULE.DEFAULT,
      reason: "sampled out (0.9730 >= 0.25)",
    });
    expect(evaluateReviewGate(gate({ default: "sample", sample_rate: 1 }), facts()).review).toBe(
      true,
    );
    expect(evaluateReviewGate(gate({ default: "sample", sample_rate: 0 }), facts()).review).toBe(
      false,
    );
    expect(evaluateReviewGate(gate({ default: "always" }), facts())).toEqual({
      review: true,
      rule: REVIEW_RULE.DEFAULT,
      reason: "default always",
    });
  });
});

describe("module collisions", () => {
  test("files that answer one specifier collide, with index variants", () => {
    expect(moduleCollisions(["src/members.tsx", "src/members.ts"])).toEqual([
      { module: "src/members", paths: ["src/members.ts", "src/members.tsx"] },
    ]);
    expect(moduleCollisions(["src/foo/index.ts", "src/helper.js", "src/foo.ts"])).toEqual([
      { module: "src/foo", paths: ["src/foo.ts", "src/foo/index.ts"] },
    ]);
  });

  test("one file per specifier, declarations and other extensions never collide", () => {
    expect(moduleCollisions(["src/app.ts", "src/app.css", "src/other.tsx"])).toEqual([]);
    expect(moduleCollisions(["src/foo.d.ts", "src/foo.ts"])).toEqual([]);
    expect(moduleCollisions(["src/foo/index.ts", "src/bar/index.ts"])).toEqual([]);
  });
});

describe("review gate diff paths", () => {
  const reviewGate = gate({
    ignore_paths: ["**/*.md", "vendor/**"],
    note_paths: ["components/ui/**"],
  });
  const generated = new Set(["src/schema.gen.ts"]);

  test("lockfiles, build output, generated paths and ignores leave the diff count", () => {
    for (const path of [
      "package-lock.json",
      "bun.lock",
      "app/pnpm-lock.yaml",
      "yarn.lock",
      "packages/app/dist/bundle.js",
      "build/out.js",
      "out/index.js",
      ".next/server/page.js",
      "coverage/lcov.info",
      "src/schema.gen.ts",
      "docs/guide.md",
      "vendor/lib.ts",
    ]) {
      expect({ path, counted: countsTowardDiff(path, reviewGate, generated) }).toEqual({
        path,
        counted: false,
      });
    }
    expect(countsTowardDiff("src/index.ts", reviewGate, generated)).toBe(true);
    expect(isLockfilePath("packages/app/yarn.lock")).toBe(true);
    expect(isLockfilePath("src/lock.ts")).toBe(false);
    expect(isBuildOutputPath("packages/app/dist/bundle.js")).toBe(true);
    expect(isBuildOutputPath("distribution/index.js")).toBe(false);
  });

  test("note paths are reported and never force a review", () => {
    const touched = touchedNotePaths(
      ["components/ui/button.tsx", "src/index.ts", "components/ui/card.tsx"],
      reviewGate,
    );
    expect(touched).toEqual(["components/ui/button.tsx", "components/ui/card.tsx"]);
    expect(
      evaluateReviewGate(reviewGate, facts({ changed_paths: touched, diff_lines: 3 })),
    ).toEqual({ review: false, rule: REVIEW_RULE.DEFAULT, reason: "default never" });
  });

  test("an acceptance item is verified by command only through cmd: evidence", () => {
    expect(verifiedByCommand(acceptance("cmd: bun test"))).toBe(true);
    expect(verifiedByCommand(acceptance("  cmd: bun test"))).toBe(true);
    expect(verifiedByCommand(acceptance("ran cmd: bun test"))).toBe(false);
    expect(verifiedByCommand(acceptance(null))).toBe(false);
  });
});

describe("review_gate in the policy file", () => {
  const GATE_POLICY = `${POLICY}
review_gate:
  default: sample
  sample_rate: 0.25
  ignore_paths: []
  always_when:
    kinds: [design]
    strategy: [review]
    paths: ["**/migrations/**", "**/auth/**", "**/security/**", "**/package.json"]
    lockfile_changed: true
    diff_lines_over: 400
    unverified_acceptance: true
  never_when:
    diff_lines_under: 40
    all_acceptance_by_command: true
  note_paths: ["components/ui/**"]
`;

  test("a policy without review_gate still validates", async () => {
    const policy = await Effect.runPromise(parsePolicy(POLICY, "policy.yaml"));
    expect(policy.review_gate).toBeUndefined();
  });

  test("parses review_gate as the issue writes it", async () => {
    const policy = await Effect.runPromise(parsePolicy(GATE_POLICY, "policy.yaml"));
    expect(policy.review_gate).toEqual({
      default: "sample",
      sample_rate: 0.25,
      ignore_paths: [],
      always_when: {
        kinds: ["design"],
        strategy: ["review"],
        paths: ["**/migrations/**", "**/auth/**", "**/security/**", "**/package.json"],
        lockfile_changed: true,
        diff_lines_over: 400,
        unverified_acceptance: true,
      },
      never_when: { diff_lines_under: 40, all_acceptance_by_command: true },
      note_paths: ["components/ui/**"],
    });
  });

  test("rejects a sample rate outside 0..1 and a sample default without a rate", async () => {
    const outOfRange = await rejection(
      Effect.runPromise(
        parsePolicy(`${POLICY}review_gate: { default: sample, sample_rate: 2 }\n`, "policy.yaml"),
      ),
    );
    expect(outOfRange.message).toContain("review_gate.sample_rate: must be between 0 and 1, got 2");

    const missingRate = await rejection(
      Effect.runPromise(parsePolicy(`${POLICY}review_gate: { default: sample }\n`, "policy.yaml")),
    );
    expect(missingRate.message).toContain(
      "review_gate.sample_rate: required when review_gate.default is sample",
    );

    const badStrategy = await rejection(
      Effect.runPromise(
        parsePolicy(
          `${POLICY}review_gate: { always_when: { strategy: [fastest] } }\n`,
          "policy.yaml",
        ),
      ),
    );
    expect(badStrategy.message).toContain("review_gate.always_when.strategy");
  });

  test("parses manifest_changed any and non_registry", async () => {
    for (const mode of ["any", "non_registry"] as const) {
      const policy = await Effect.runPromise(
        parsePolicy(
          `${POLICY}review_gate: { always_when: { manifest_changed: ${mode} } }\n`,
          "policy.yaml",
        ),
      );
      expect(policy.review_gate?.always_when).toEqual({ manifest_changed: mode });
    }
    const rejected = await rejection(
      Effect.runPromise(
        parsePolicy(
          `${POLICY}review_gate: { always_when: { manifest_changed: sometimes } }\n`,
          "policy.yaml",
        ),
      ),
    );
    expect(rejected.message).toContain("review_gate.always_when.manifest_changed");
  });

  test("parses lockfile_changed created_too and module_collision", async () => {
    const policy = await Effect.runPromise(
      parsePolicy(
        `${POLICY}review_gate: { always_when: { lockfile_changed: created_too, module_collision: true } }\n`,
        "policy.yaml",
      ),
    );
    expect(policy.review_gate?.always_when).toEqual({
      lockfile_changed: "created_too",
      module_collision: true,
    });

    const badMode = await rejection(
      Effect.runPromise(
        parsePolicy(
          `${POLICY}review_gate: { always_when: { lockfile_changed: sometimes } }\n`,
          "policy.yaml",
        ),
      ),
    );
    expect(badMode.message).toContain("review_gate.always_when.lockfile_changed");
  });
});
