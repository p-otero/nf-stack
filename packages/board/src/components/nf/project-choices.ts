import type { BoardProject } from "@/board-data";

/** The empty value stands for "every project", as the board primitive's filter uses it. */
const ALL_PROJECTS = "";
const COMMAND_PREFIX = "project:";

type ProjectChoice = { value: string; name: string };

const projectChoices = (projects: readonly BoardProject[]): ProjectChoice[] => [
  { value: ALL_PROJECTS, name: "All projects" },
  ...projects.map((project) => ({ value: project.prefix, name: project.name })),
];

const projectOf = (value: string): string | null => (value === ALL_PROJECTS ? null : value);

/** The project a palette command names; `undefined` when the command is not a project's. */
const projectOfCommand = (command: string): string | null | undefined =>
  command.startsWith(COMMAND_PREFIX) ? projectOf(command.slice(COMMAND_PREFIX.length)) : undefined;

const projectCommand = (value: string): string => `${COMMAND_PREFIX}${value}`;

export { ALL_PROJECTS, projectChoices, projectCommand, projectOf, projectOfCommand };
