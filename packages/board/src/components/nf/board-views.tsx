import { useState, type ReactNode } from "react";

import type { TaskFilters } from "@/lib/agent-task-board-model";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import type { BoardView } from "@/components/ui/agent-task-board-primitive";
import type { BoardAppearance } from "@/board-appearance";
import type { AnswerChannel, BoardData, BoardProject } from "@/board-data";
import { Badge } from "@/components/ui/badge";
import { InboxTab } from "@/components/nf/inbox/inbox-tab";
import { waitingCount } from "@/components/nf/inbox/inbox-model";
import { AppearanceMenu } from "@/components/nf/appearance-menu";
import { boardViewHref, parseBoardView, type BoardViewId } from "@/components/nf/git/git-model";
import { GitTab } from "@/components/nf/git/git-tab";
import { useGitLocation } from "@/components/nf/git/hooks/use-git-location";
import { useDocumentTitle } from "@/components/nf/hooks/use-document-title";
import { ProjectSelect } from "@/components/nf/project-select";
import type { ReviewLive } from "@/components/nf/review-actions";
import { TaskBoard } from "@/components/nf/task-board";
import { TelemetryTab } from "@/components/nf/telemetry-tab";

/** The page's views: the board with its own board/table/backlog switch, and its telemetry. */
const VIEWS = [
  { id: "tasks", label: "Tasks" },
  { id: "inbox", label: "Inbox" },
  { id: "telemetry", label: "Telemetry" },
  { id: "git", label: "Git" },
] as const;

function BoardViews({
  data,
  project,
  projects,
  appearance,
  live,
  api,
  review,
  answers,
  onRefreshTelemetry,
  onProjectChange,
}: {
  data: BoardData;
  project: string | null;
  projects: readonly BoardProject[];
  appearance: BoardAppearance;
  live: boolean;
  /** The live board API's address; the Git tab reads the git routes beside it. */
  api?: string | undefined;
  /** Where a live board records a review decision; a snapshot has none. */
  review?: ReviewLive | undefined;
  /** Where a live board sends the inbox's answers; a snapshot has none. */
  answers?: AnswerChannel | undefined;
  /** Runs a telemetry sync through the server; a snapshot has none. */
  onRefreshTelemetry?: (() => Promise<void>) | undefined;
  /** Only a live board switches projects: it refetches, while a snapshot holds one project. */
  onProjectChange?: ((project: string | null) => void) | undefined;
}) {
  const git = live && api !== undefined ? api : null;
  const views = git === null ? VIEWS.filter((item) => item.id !== "git") : VIEWS;
  const [view, setView] = useState<BoardViewId>(() => {
    const parsed = parseBoardView(window.location.search);
    return parsed === "git" && git === null ? "tasks" : parsed;
  });
  const [gitLocation, changeGitLocation] = useGitLocation(project);
  const [boardView, setBoardView] = useState<BoardView>("board");
  const [filters, setFilters] = useState<TaskFilters>({});

  const waiting = waitingCount(data.inbox, project);
  useDocumentTitle(waiting > 0 ? `(${waiting}) NF board` : "NF board");

  const changeView = (next: BoardViewId) => {
    history.replaceState(null, "", boardViewHref(window.location.href, next, gitLocation));
    setView(next);
  };

  const appearanceMenu = <AppearanceMenu appearance={appearance} />;
  const pageCorner = (content: ReactNode) => (
    <div className="flex items-end justify-between gap-items">
      {content}
      {appearanceMenu}
    </div>
  );
  const tabs = (
    <TabsList aria-label="Board views">
      {views.map((item) => (
        <TabsTab key={item.id} value={item.id}>
          {item.label}
          {item.id === "inbox" && waiting > 0 ? (
            <Badge variant="secondary" aria-label={`${waiting} waiting`}>
              {waiting}
            </Badge>
          ) : null}
        </TabsTab>
      ))}
    </TabsList>
  );

  return (
    <div className="flex flex-col gap-group">
      {onProjectChange === undefined
        ? null
        : pageCorner(
            <ProjectSelect projects={projects} value={project} onChange={onProjectChange} />,
          )}
      <Tabs
        value={view}
        onValueChange={(next) => {
          const known = views.find((item) => item.id === next);
          if (known !== undefined) changeView(known.id);
        }}
      >
        {onProjectChange === undefined ? pageCorner(tabs) : tabs}
        <TabsPanel value="tasks" className="flex flex-col gap-group pt-group">
          <TaskBoard
            tasks={data.tasks}
            stages={data.stages}
            view={boardView}
            filters={filters}
            onViewChange={setBoardView}
            onFiltersChange={setFilters}
            generatedAt={data.generatedAt}
            timeZone={data.timeZone}
            live={live}
            review={review}
          />
        </TabsPanel>
        <TabsPanel value="inbox" className="pt-group">
          <InboxTab
            inbox={data.inbox}
            project={project}
            projects={projects}
            generatedAt={data.generatedAt}
            api={api}
            channel={answers}
            onChanged={() => review?.onDecided()}
            onProjectChange={onProjectChange}
          />
        </TabsPanel>
        <TabsPanel value="telemetry" className="pt-group">
          <TelemetryTab
            telemetry={data.telemetry}
            sync={data.sync}
            onRefresh={onRefreshTelemetry}
          />
        </TabsPanel>
        {git === null ? null : (
          <TabsPanel value="git" className="pt-group">
            <GitTab
              api={git}
              project={project}
              timeZone={data.timeZone}
              location={gitLocation}
              onLocationChange={changeGitLocation}
            />
          </TabsPanel>
        )}
      </Tabs>
    </div>
  );
}

export { BoardViews };
