export interface HelpEntry {
  readonly path: string;
  readonly summary: string;
  readonly usage: string;
  /** Options registry key when this page documents another command's flags. */
  readonly spec?: string;
  readonly flags?: readonly (readonly [string, string])[];
  readonly notes?: readonly string[];
}

export interface HelpPage {
  readonly entry: HelpEntry;
  readonly children: readonly HelpEntry[];
}

const WIDTH = 100;
const FLAG_COLUMN = 32;

const GLOBAL_OPTIONS =
  "global options: --json  --project <name|id|path>  " +
  "--actor coordinator|worker|reviewer|user|system  --help";

const shrink = (words: readonly string[], room: number): string[] => {
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if (line.length === 0) line = word;
    else if (line.length + 1 + word.length <= room) line += ` ${word}`;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line.length > 0) lines.push(line);
  return lines;
};

const paragraph = (text: string, indent: number): string =>
  shrink(text.split(/\s+/).filter(Boolean), WIDTH - indent)
    .map((line) => " ".repeat(indent) + line)
    .join("\n");

const row = (label: string, text: string, column: number): string => {
  const lead = label.length >= column ? `  ${label} ` : `  ${label.padEnd(column)}`;
  const room = Math.max(20, WIDTH - lead.length);
  return shrink(text.split(/\s+/).filter(Boolean), room)
    .map((line, index) => (index === 0 ? lead + line : " ".repeat(lead.length) + line))
    .join("\n");
};

const columnOf = (labels: readonly string[]): number =>
  Math.min(FLAG_COLUMN, Math.max(...labels.map((label) => label.length)) + 2);

const title = (entry: HelpEntry): string => `nf ${entry.path} - ${entry.summary}`;

const more = (entry: HelpEntry, children: readonly HelpEntry[]): string => {
  const parent = entry.path.split(" ").slice(0, -1).join(" ");
  const up = children.length > 0 ? `nf help ${entry.path} <subcommand>` : `nf help ${parent}`;
  return `more: ${up.trimEnd()}   nf help --all`;
};

export const renderPage = (page: HelpPage): string => {
  const { entry, children } = page;
  const lines = [title(entry), "", `usage: ${entry.usage}`, ""];
  if (children.length > 0) {
    lines.push("subcommands:");
    const column = columnOf(children.map((child) => child.path.split(" ").at(-1) ?? child.path));
    for (const child of children) {
      lines.push(row(child.path.split(" ").at(-1) ?? child.path, child.summary, column));
    }
    lines.push("");
  }
  if (entry.flags !== undefined && entry.flags.length > 0) {
    lines.push("flags:");
    const column = columnOf(entry.flags.map(([name]) => name));
    for (const [name, text] of entry.flags) lines.push(row(name, text, column));
    lines.push("");
  }
  if (entry.notes !== undefined && entry.notes.length > 0) {
    lines.push("notes:", entry.notes.map((note) => paragraph(note, 2)).join("\n\n"), "");
  }
  lines.push(GLOBAL_OPTIONS, more(entry, children));
  return lines.join("\n");
};

export const renderIndex = (topLevel: readonly HelpEntry[]): string => {
  const column = columnOf(topLevel.map((entry) => entry.path));
  return [
    "nf - task and attempt state for NF-Stack (SQLite store in $NF_HOME, default ~/.nf)",
    "",
    "usage: nf <command> [options]      add --json for machine output",
    "",
    ...topLevel.map((entry) => row(entry.path, entry.summary, column)),
    "",
    GLOBAL_OPTIONS,
    "more: nf help <command> [subcommand] explains one command   nf help --all prints everything",
  ].join("\n");
};

const flagSection = (entry: HelpEntry): string[] => {
  if (entry.flags === undefined || entry.flags.length === 0) return [];
  const column = columnOf(entry.flags.map(([name]) => name));
  return ["", "flags:", ...entry.flags.map(([name, text]) => row(name, text, column))];
};

const noteSection = (entry: HelpEntry): string[] =>
  entry.notes === undefined || entry.notes.length === 0
    ? []
    : ["", "notes:", entry.notes.map((note) => paragraph(note, 2)).join("\n\n")];

export const renderAll = (entries: readonly HelpEntry[]): string =>
  [
    ...entries.flatMap((entry) => [
      title(entry),
      "",
      `usage: ${entry.usage}`,
      ...flagSection(entry),
      ...noteSection(entry),
      "",
    ]),
    GLOBAL_OPTIONS,
  ].join("\n");
