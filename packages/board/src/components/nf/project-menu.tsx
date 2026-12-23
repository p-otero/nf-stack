import type { BoardProject } from "@/board-data";
import {
  DropdownMenuGroup,
  DropdownMenuGroupLabel,
  DropdownMenuItemIndicator,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuShortcut,
} from "@/components/ui/dropdown-menu";
import { ALL_PROJECTS, projectChoices, projectOf } from "@/components/nf/project-choices";

function ProjectMenu({
  projects,
  value,
  onChange,
}: {
  projects: readonly BoardProject[];
  value: string | null;
  onChange: (project: string | null) => void;
}) {
  return (
    <DropdownMenuRadioGroup
      aria-label="Project"
      value={value ?? ALL_PROJECTS}
      onValueChange={(next) => onChange(projectOf(next))}
    >
      <DropdownMenuGroup>
        <DropdownMenuGroupLabel>Projects</DropdownMenuGroupLabel>
        {projectChoices(projects).map((choice) => (
          <DropdownMenuRadioItem key={choice.value} value={choice.value}>
            <DropdownMenuItemIndicator />
            <span className="min-w-0 truncate">{choice.name}</span>
            {choice.value === ALL_PROJECTS ? null : (
              <DropdownMenuShortcut>{choice.value}</DropdownMenuShortcut>
            )}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuGroup>
    </DropdownMenuRadioGroup>
  );
}

export { ProjectMenu };
