/** The `task_events` kind that records a worker brief checked against its definer's brief. */
export const BRIEF_LINT_EVENT = "brief_lint";

export interface AddedConstraint {
  /** 1-based line number in the worker brief. */
  readonly line: number;
  readonly text: string;
}

export interface BriefLintResult {
  /** Prohibition lines the worker brief has. */
  readonly checked: number;
  /** Those the definer's brief does not carry. */
  readonly added: readonly AddedConstraint[];
}

const PREFIX = /^(?:[>#]+|[-*+]|\d+[.)])\s*/;
const CHECKBOX = /^\[[ xX]\]\s*/;
const PROHIBITION = /\b(?:never|do not|don['’]t|must not|may not|forbidden|prohibited)\b/i;
const NO_BEYOND = /\bno\b[^.]*\bbeyond\b/i;

function stripPrefixes(line: string): string {
  let text = line.trim();
  for (;;) {
    const next = text.replace(PREFIX, "").replace(CHECKBOX, "");
    if (next === text) return text;
    text = next;
  }
}

function normalise(line: string): string {
  return stripPrefixes(line)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const isProhibition = (line: string): boolean => PROHIBITION.test(line) || NO_BEYOND.test(line);

/** Worker brief lines that forbid something the definer's brief never forbids. */
export function lintBrief(source: string, worker: string): BriefLintResult {
  const sourceLines = source.split("\n").map(normalise);
  let checked = 0;
  const added: AddedConstraint[] = [];
  for (const [index, line] of worker.split("\n").entries()) {
    if (!isProhibition(stripPrefixes(line))) continue;
    checked += 1;
    const text = normalise(line);
    if (sourceLines.some((fromSource) => fromSource.includes(text))) continue;
    added.push({ line: index + 1, text: line.trim() });
  }
  return { checked, added };
}
