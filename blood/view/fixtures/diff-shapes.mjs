import { gapLines } from "@/components/ui/diff-view-model";

/** The shapes of the React board's diff as the Blood ones are written. */
export const line = ({ kind, text, oldLine, newLine, noNewline }) => ({ kind, text, old_line: oldLine ?? 0, new_line: newLine ?? 0, no_newline: noNewline === true });
export const hunk = ({ oldStart, oldLines, newStart, newLines, heading, lines }) => ({ old_start: oldStart, old_lines: oldLines, new_start: newStart, new_lines: newLines, heading: heading ?? "", lines: lines.map(line) });
export const file = ({ oldPath, newPath, status, binary, tooLarge, oldMode, newMode, similarity, hunks, additions, deletions }) => ({
  old_path: oldPath, new_path: newPath, status, binary, too_large: tooLarge === true, old_mode: oldMode ?? null, new_mode: newMode ?? null,
  similarity: similarity ?? null, hunks: hunks.map(hunk), additions, deletions,
});

/** A row as a line of text: what it is, its key and the lines it holds. */
export const rowText = (files, row) => {
  const side = (x) => (x ? `${x.kind[0]}${x.oldLine ?? 0}:${x.newLine ?? 0}` : "-");
  switch (row.kind) {
    case "gap":
      return `${row.key} gap ${row.gap.oldStart} ${row.gap.newStart} ${row.gap.count} ${row.gap.expandable}`;
    case "line":
      return `${row.key} line ${side(row.line)} ${side(row.partner)} ${row.line.text}`;
    case "pair":
      return `${row.key} pair ${side(row.left)} ${side(row.right)} ${row.left?.text ?? ""}|${row.right?.text ?? ""}`;
    case "notice":
      return `${row.key} ${row.notice}`;
    default:
      return row.key;
  }
};
export { gapLines };
