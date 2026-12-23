import { CheckIcon, FolderIcon } from "lucide-react";

import type { BoardProject } from "@/board-data";
import { ALL_PROJECTS, projectChoices, projectCommand } from "@/components/nf/project-choices";
import {
  CommandGroup,
  CommandGroupLabel,
  CommandItem,
  CommandItemIcon,
} from "@/components/ui/command";

function ProjectCommands({
  projects,
  value,
}: {
  projects: readonly BoardProject[];
  value: string | null;
}) {
  return (
    <CommandGroup>
      <CommandGroupLabel>Switch project</CommandGroupLabel>
      {projectChoices(projects).map((choice) => (
        <CommandItem
          key={choice.value}
          value={projectCommand(choice.value)}
          label={choice.name}
          keywords={[choice.value, "project"]}
        >
          <CommandItemIcon>
            <FolderIcon />
          </CommandItemIcon>
          <span className="min-w-0 flex-1 truncate">{choice.name}</span>
          {choice.value === (value ?? ALL_PROJECTS) ? <CheckIcon aria-label="Current" /> : null}
        </CommandItem>
      ))}
    </CommandGroup>
  );
}

export { ProjectCommands };
