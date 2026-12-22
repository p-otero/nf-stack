import type { BriefLintResult } from "@nf/core";

export function briefLintText(lint: BriefLintResult, source: string, worker: string): string {
  const count = lint.added.length;
  if (count === 0) {
    const prohibition = `${String(lint.checked)} prohibition line${lint.checked === 1 ? "" : "s"}`;
    return `${worker}: no added constraints (${prohibition}, all quoted from ${source})`;
  }
  return [
    `${worker}: ${String(count)} added constraint${count === 1 ? "" : "s"} not in ${source}:`,
    ...lint.added.map((item) => `  line ${String(item.line)}: ${item.text}`),
  ].join("\n");
}

export function briefLintNote(lint: BriefLintResult, worker: string): string {
  const count = lint.added.length;
  if (count === 0) return `no added constraints in ${worker}`;
  const findings = lint.added
    .map((item) => `line ${String(item.line)}: ${item.text.replace(/\s+/g, " ")}`)
    .join("; ");
  return `${String(count)} added constraint${count === 1 ? "" : "s"} in ${worker}: ${findings}`;
}
