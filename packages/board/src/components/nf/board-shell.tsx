import { useMemo, type ReactNode } from "react";
import {
  ChartColumnIcon,
  GitBranchIcon,
  InboxIcon,
  LayersIcon,
  SquareKanbanIcon,
} from "lucide-react";

import type { BoardAppearance } from "@/board-appearance";
import { boardHref } from "@/board-data";
import type { BoardProject } from "@/board-data";
import { AppearanceMenu } from "@/components/nf/appearance-menu";
import { boardViewHref, NO_GIT_LOCATION, type BoardViewId } from "@/components/nf/git/git-model";
import { useWide } from "@/components/nf/git/hooks/use-wide";
import { projectOfCommand } from "@/components/nf/project-choices";
import { ProjectCommands } from "@/components/nf/project-commands";
import { ProjectMenu } from "@/components/nf/project-menu";
import { useViewportHeight } from "@/components/nf/hooks/use-viewport-height";
import { Shell } from "@/components/ui/shell";
import type { ShellRoute } from "@/components/ui/shell-routes";
import { SidebarBrand } from "@/components/ui/sidebar-brand";
import { cssVars } from "@/lib/utils";

const GROUPS = [
  { id: "work", label: "Work" },
  { id: "code", label: "Code" },
  { id: "insights", label: "Insights" },
] as const;

const VIEWS = [
  {
    id: "tasks",
    label: "Tasks",
    icon: SquareKanbanIcon,
    group: "work",
    keywords: ["board", "table", "backlog"],
  },
  {
    id: "inbox",
    label: "Inbox",
    icon: InboxIcon,
    group: "work",
    keywords: ["questions", "answers"],
  },
  {
    id: "git",
    label: "Git",
    icon: GitBranchIcon,
    group: "code",
    keywords: ["history", "commits", "branches", "worktrees", "changes"],
  },
  {
    id: "telemetry",
    label: "Telemetry",
    icon: ChartColumnIcon,
    group: "insights",
    keywords: ["cost", "tokens", "cache"],
  },
] as const;

const LABELS = { searchPlaceholder: "Go to a view or switch project" };

type BoardRoute = ShellRoute & { id: BoardViewId };

/** The page's address on `project`, so a view opened in another tab keeps it. */
const withProject = (project: string | null): string =>
  new URL(boardHref(window.location.href, project), window.location.href).href;

const boardRoutes = ({
  address,
  git,
  waiting,
  wide,
}: {
  address: string;
  git: boolean;
  waiting: number;
  wide: boolean;
}): BoardRoute[] =>
  VIEWS.filter((item) => git || item.id !== "git").map((item) => {
    const route: BoardRoute = Object.assign(
      { href: boardViewHref(address, item.id, NO_GIT_LOCATION), mobile: true },
      item,
    );
    if (item.id === "git" && wide) route.main = "fill";
    if (item.id === "inbox" && waiting > 0) {
      route.badge = (
        <>
          {waiting}
          <span className="sr-only"> waiting</span>
        </>
      );
    }
    return route;
  });

const viewLabel = (view: BoardViewId): string =>
  VIEWS.find((item) => item.id === view)?.label ?? "Tasks";

function BoardShell({
  view,
  onViewChange,
  project,
  projects,
  onProjectChange,
  waiting,
  git,
  appearance,
  children,
}: {
  view: BoardViewId;
  onViewChange: (view: BoardViewId) => void;
  project: string | null;
  projects: readonly BoardProject[];
  /** Only a live board switches projects: it refetches, while a snapshot holds one project. */
  onProjectChange?: ((project: string | null) => void) | undefined;
  waiting: number;
  /** Whether the Git view can read; a snapshot has no server behind it. */
  git: boolean;
  appearance: BoardAppearance;
  children: ReactNode;
}) {
  const wide = useWide();
  const height = useViewportHeight();
  const routes = useMemo(
    () => boardRoutes({ address: withProject(project), git, waiting, wide }),
    [git, waiting, wide, project],
  );
  const current = projects.find((item) => item.prefix === project);
  const title = current?.name ?? (project === null ? "All projects" : project);
  return (
    <Shell
      routes={routes}
      groups={GROUPS}
      currentHref={(_href, route) => route.id === view}
      onNavigate={(_href, route) => onViewChange(route.id)}
      style={cssVars({ "--shell-height": `${height}px` })}
      storageKey="nf-board-sidebar"
      sidebarShortcut="mod+b"
      labels={LABELS}
      brand={
        <SidebarBrand
          icon={<LayersIcon />}
          title={title}
          subtitle="NF-Stack"
          label={`Project: ${title}`}
          menu={
            onProjectChange === undefined ? undefined : (
              <ProjectMenu projects={projects} value={project} onChange={onProjectChange} />
            )
          }
        />
      }
      actions={<AppearanceMenu appearance={appearance} />}
      commandGroups={
        onProjectChange === undefined ? undefined : (
          <ProjectCommands projects={projects} value={project} />
        )
      }
      onCommand={(command) => {
        const next = projectOfCommand(command);
        if (next !== undefined) onProjectChange?.(next);
      }}
    >
      {children}
    </Shell>
  );
}

export { BoardShell, viewLabel };
