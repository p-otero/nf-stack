import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  LOCKFILE_CHANGED,
  MANIFEST_CHANGED,
  REVIEW_GATE_DEFAULT,
  REVIEW_RULE,
} from "@nf/contracts";
import type {
  AcceptanceItem,
  ModuleCollision,
  ReviewGate,
  ReviewRule,
  Strategy,
  TaskKind,
} from "@nf/contracts";
import { isStaleResult } from "./acceptance.ts";
import { listPaths, matchesPathGlobs } from "./path-globs.ts";
import { isRecord } from "./validate.ts";

/** The `task_events` kind that records each `nf review decide` outcome. */
export const REVIEW_DECISION_EVENT = "review_decision";

/** A dependency change; `lockfile_changed` reads these though diff counts leave them out. */
export const LOCKFILES: readonly string[] = [
  "package-lock.json",
  "bun.lock",
  "pnpm-lock.yaml",
  "yarn.lock",
];

/** Directories whose content is build output, never a hand-written change to review. */
export const BUILD_OUTPUT_DIRECTORIES: readonly string[] = [
  "dist",
  "build",
  "out",
  ".next",
  "coverage",
];

/** Extensions a bare specifier resolves through, so two files with one name shadow each other. */
export const MODULE_EXTENSIONS: readonly string[] = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"];

/** The package.json fields a registry install edits; every other field is a hand-made change. */
const DEPENDENCY_FIELDS: readonly string[] = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
];

/** The field list a manifest that is not a JSON object reports instead of its fields. */
const UNPARSABLE_MANIFEST = "unparsable";

/** The field list a manifest git cannot read reports instead of its fields. */
const UNREADABLE_MANIFEST = "unreadable";

/** A changed `package.json` the `non_registry` rule reads, with its content on each side. */
export interface ManifestChange {
  readonly path: string;
  /** The manifest at the base; null when the diff creates it or git cannot read it. */
  readonly base: string | null;
  /** The manifest at the head; null when the diff deletes it or git cannot read it. */
  readonly head: string | null;
  /** Git cannot read the manifest at a side it exists at (a submodule gitlink, a missing
   * object); the rule then counts the change as beyond registry dependencies. */
  readonly unreadable: boolean;
}

export interface ReviewGateFacts {
  readonly key: string;
  readonly kind: TaskKind;
  readonly strategy: Strategy | null;
  readonly acceptance: readonly AcceptanceItem[];
  /** Every path the diff changed, including the ones diff counts leave out. */
  readonly changed_paths: readonly string[];
  /** The changed paths the diff itself created; changing an existing file leaves it out. */
  readonly created_paths: readonly string[];
  /** Module specifiers a changed file shares with another file at head. */
  readonly module_collisions: readonly ModuleCollision[];
  /** The changed package.json files, with the content they had on each side of the diff. */
  readonly manifest_changes: readonly ManifestChange[];
  readonly diff_lines: number;
}

export interface ReviewVerdict {
  readonly review: boolean;
  readonly rule: ReviewRule;
  readonly reason: string;
}

const pathName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

export function isLockfilePath(path: string): boolean {
  return LOCKFILES.includes(pathName(path));
}

/** Whether `path` is a package.json the `manifest_changed` rule reads. */
export function isManifestPath(path: string): boolean {
  return pathName(path) === "package.json";
}

export function isBuildOutputPath(path: string): boolean {
  return path
    .split("/")
    .some((segment) => BUILD_OUTPUT_DIRECTORIES.includes(segment.toLowerCase()));
}

/** The module specifier `path` answers: its path without the extension and a trailing `/index`. */
export const moduleOf = (path: string): string | null => {
  const dot = path.lastIndexOf(".");
  if (dot === -1 || !MODULE_EXTENSIONS.includes(path.slice(dot).toLowerCase())) return null;
  const named = path.slice(0, dot);
  return named.endsWith("/index") ? named.slice(0, -"/index".length) : named;
};

/** Module specifiers two or more of `headPaths` share, sorted by specifier. */
export function moduleCollisions(headPaths: readonly string[]): ModuleCollision[] {
  const byModule = new Map<string, string[]>();
  for (const path of headPaths) {
    const module = moduleOf(path);
    if (module === null) continue;
    byModule.set(module, [...(byModule.get(module) ?? []), path]);
  }
  return [...byModule.entries()]
    .filter(([, paths]) => paths.length > 1)
    .map(([module, paths]) => ({ module, paths: paths.toSorted() }))
    .toSorted((a, b) => a.module.localeCompare(b.module));
}

/** An acceptance item is verified by command only when its evidence is one, prefixed `cmd:`, and
 * still about the current work. */
export function verifiedByCommand(item: AcceptanceItem): boolean {
  return !isStaleResult(item) && (item.evidence ?? "").trim().startsWith("cmd:");
}

/** Stable per task key and platform: the first 32 bits of its SHA-256, in `[0, 1)`. */
export function gateSampleBucket(key: string): number {
  const digest = createHash("sha256").update(key.trim().toUpperCase()).digest();
  return digest.readUInt32BE(0) / 0x1_0000_0000;
}

/** Characters a plain registry specifier writes: a version, a range or a dist-tag. */
const REGISTRY_SPECIFIER = /^[0-9A-Za-z.^~*<>=+| -]+$/;

/** Markers of a path, protocol, git ref, npm alias or tarball instead of a registry version. */
const NON_REGISTRY_MARKERS: readonly RegExp[] = [
  /^[a-z][a-z0-9+.-]*:/i,
  /^[./]/,
  /#/,
  /\.(?:tgz|tar|tar\.gz|zip)$/i,
];

const isRegistrySpecifier = (specifier: unknown): boolean =>
  typeof specifier === "string" &&
  REGISTRY_SPECIFIER.test(specifier) &&
  !NON_REGISTRY_MARKERS.some((marker) => marker.test(specifier));

type JsonObject = Record<string, unknown>;

const asObject = (value: unknown): JsonObject | null =>
  isRecord(value) && !Array.isArray(value) ? value : null;

/** A side's top-level fields; a side the diff creates or deletes reads as an empty manifest. */
function manifestFields(text: string | null): JsonObject | null {
  if (text === null) return {};
  try {
    return asObject(JSON.parse(text));
  } catch {
    return null;
  }
}

function dependencyFieldBeyondRegistry(before: unknown, after: unknown): boolean {
  const from = before === undefined ? {} : asObject(before);
  const to = after === undefined ? {} : asObject(after);
  if (from === null || to === null) return true;
  return [...new Set([...Object.keys(from), ...Object.keys(to)])].some((name) => {
    const [fromSpecifier, toSpecifier] = [from[name], to[name]];
    if (isDeepStrictEqual(fromSpecifier, toSpecifier)) return false;
    return [fromSpecifier, toSpecifier].some(
      (specifier) => specifier !== undefined && !isRegistrySpecifier(specifier),
    );
  });
}

/** The fields a manifest change edits beyond registry-only dependency installs, sorted. */
function manifestChangedFields(change: ManifestChange): string[] {
  if (change.unreadable) return [UNREADABLE_MANIFEST];
  const base = manifestFields(change.base);
  const head = manifestFields(change.head);
  if (base === null || head === null) return [UNPARSABLE_MANIFEST];
  const changed = new Set<string>();
  for (const field of DEPENDENCY_FIELDS) {
    if (dependencyFieldBeyondRegistry(base[field], head[field])) changed.add(field);
  }
  for (const field of new Set([...Object.keys(base), ...Object.keys(head)])) {
    if (DEPENDENCY_FIELDS.includes(field)) continue;
    if (!isDeepStrictEqual(base[field], head[field])) changed.add(field);
  }
  return [...changed].toSorted();
}

/** Whether a changed path's lines count: lockfiles, build output, generated files and ignores do not. */
export function countsTowardDiff(
  path: string,
  gate: ReviewGate,
  generated: ReadonlySet<string>,
): boolean {
  return (
    !isLockfilePath(path) &&
    !isBuildOutputPath(path) &&
    !generated.has(path) &&
    !matchesPathGlobs(path, gate.ignore_paths ?? [])
  );
}

/** Changed paths the gate reports as touched notes; they never change the decision. */
export function touchedNotePaths(paths: readonly string[], gate: ReviewGate): string[] {
  const notePaths = gate.note_paths ?? [];
  return paths.filter((path) => matchesPathGlobs(path, notePaths));
}

const plural = (count: number, word: string): string =>
  `${String(count)} ${word}${count === 1 ? "" : "s"}`;

function defaultVerdict(gate: ReviewGate, key: string): ReviewVerdict {
  const mode = gate.default ?? REVIEW_GATE_DEFAULT.ALWAYS;
  if (mode === REVIEW_GATE_DEFAULT.NEVER) {
    return { review: false, rule: REVIEW_RULE.DEFAULT, reason: "default never" };
  }
  if (mode === REVIEW_GATE_DEFAULT.SAMPLE) {
    const rate = gate.sample_rate ?? 0;
    const bucket = gateSampleBucket(key);
    const sampled = bucket < rate;
    return {
      review: sampled,
      rule: REVIEW_RULE.DEFAULT,
      reason: sampled
        ? `sampled in (${bucket.toFixed(4)} < ${String(rate)})`
        : `sampled out (${bucket.toFixed(4)} >= ${String(rate)})`,
    };
  }
  return { review: true, rule: REVIEW_RULE.DEFAULT, reason: "default always" };
}

function alwaysVerdict(gate: ReviewGate, facts: ReviewGateFacts): ReviewVerdict | null {
  const always = gate.always_when ?? {};
  if (always.kinds?.includes(facts.kind)) {
    return { review: true, rule: REVIEW_RULE.ALWAYS_KINDS, reason: `kind ${facts.kind}` };
  }
  if (facts.strategy !== null && always.strategy?.includes(facts.strategy)) {
    return {
      review: true,
      rule: REVIEW_RULE.ALWAYS_STRATEGY,
      reason: `strategy ${facts.strategy}`,
    };
  }
  const protectedPaths = facts.changed_paths.filter((path) =>
    matchesPathGlobs(path, always.paths ?? []),
  );
  if (protectedPaths.length > 0) {
    return {
      review: true,
      rule: REVIEW_RULE.ALWAYS_PATHS,
      reason: `changed path ${listPaths(protectedPaths)}`,
    };
  }
  if (always.manifest_changed === MANIFEST_CHANGED.ANY) {
    const manifests = facts.changed_paths.filter(isManifestPath);
    if (manifests.length > 0) {
      return {
        review: true,
        rule: REVIEW_RULE.ALWAYS_MANIFEST_CHANGED,
        reason: `package.json changed ${listPaths(manifests)}`,
      };
    }
  }
  if (always.manifest_changed === MANIFEST_CHANGED.NON_REGISTRY) {
    const beyondRegistry = facts.manifest_changes
      .map((change) => ({ path: change.path, fields: manifestChangedFields(change) }))
      .filter((change) => change.fields.length > 0)
      .map((change) => `${change.path} (${change.fields.join(", ")})`);
    if (beyondRegistry.length > 0) {
      return {
        review: true,
        rule: REVIEW_RULE.ALWAYS_MANIFEST_CHANGED,
        reason: `package.json changed beyond registry dependencies: ${listPaths(beyondRegistry)}`,
      };
    }
  }
  if (
    always.lockfile_changed === LOCKFILE_CHANGED.EXISTING ||
    always.lockfile_changed === LOCKFILE_CHANGED.CREATED_TOO
  ) {
    const created = new Set(facts.created_paths);
    const lockfiles = facts.changed_paths.filter(
      (path) =>
        isLockfilePath(path) &&
        (always.lockfile_changed === LOCKFILE_CHANGED.CREATED_TOO || !created.has(path)),
    );
    if (lockfiles.length > 0) {
      const how = lockfiles.every((path) => created.has(path)) ? "created" : "changed";
      return {
        review: true,
        rule: REVIEW_RULE.ALWAYS_LOCKFILE_CHANGED,
        reason: `lockfile ${how} ${listPaths(lockfiles)}`,
      };
    }
  }
  if (always.module_collision === true && facts.module_collisions.length > 0) {
    return {
      review: true,
      rule: REVIEW_RULE.ALWAYS_MODULE_COLLISION,
      reason: `module collision ${listPaths(facts.module_collisions.map((item) => item.module))}`,
    };
  }
  if (always.diff_lines_over !== undefined && facts.diff_lines > always.diff_lines_over) {
    return {
      review: true,
      rule: REVIEW_RULE.ALWAYS_DIFF_LINES_OVER,
      reason: `${plural(facts.diff_lines, "diff line")} over ${String(always.diff_lines_over)}`,
    };
  }
  if (always.unverified_acceptance === true) {
    const unverified = facts.acceptance.filter((item) => !verifiedByCommand(item)).length;
    if (unverified > 0) {
      return {
        review: true,
        rule: REVIEW_RULE.ALWAYS_UNVERIFIED_ACCEPTANCE,
        reason: `${plural(unverified, "acceptance item")} not verified by command`,
      };
    }
  }
  return null;
}

function neverVerdict(gate: ReviewGate, facts: ReviewGateFacts): ReviewVerdict | null {
  const never = gate.never_when ?? {};
  if (never.diff_lines_under !== undefined && facts.diff_lines < never.diff_lines_under) {
    return {
      review: false,
      rule: REVIEW_RULE.NEVER_DIFF_LINES_UNDER,
      reason: `${plural(facts.diff_lines, "diff line")} under ${String(never.diff_lines_under)}`,
    };
  }
  if (
    never.all_acceptance_by_command === true &&
    facts.acceptance.length > 0 &&
    facts.acceptance.every(verifiedByCommand)
  ) {
    return {
      review: false,
      rule: REVIEW_RULE.NEVER_ALL_ACCEPTANCE_BY_COMMAND,
      reason: `${plural(facts.acceptance.length, "acceptance item")} verified by command`,
    };
  }
  return null;
}

/** Apply `always_when`, then `never_when`, then `default`; no gate always reviews. */
export function evaluateReviewGate(gate: ReviewGate | null, facts: ReviewGateFacts): ReviewVerdict {
  if (gate === null) {
    return {
      review: true,
      rule: REVIEW_RULE.DEFAULT,
      reason: "no review_gate in the policy",
    };
  }
  return alwaysVerdict(gate, facts) ?? neverVerdict(gate, facts) ?? defaultVerdict(gate, facts.key);
}
