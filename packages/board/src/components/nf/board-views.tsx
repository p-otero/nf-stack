import { useState, type ReactNode } from "react";

import type { TaskFilters } from "@/lib/agent-task-board-model";
import type { BoardView } from "@/components/ui/agent-task-board-primitive";
import { PageHeader } from "@/components/ui/page-header";
import type { AnswerChannel, BoardData, BoardProject } from "@/board-data";
import { viewLabel } from "@/components/nf/board-shell";
import { InboxTab } from "@/components/nf/inbox/inbox-tab";
import type { BoardViewId, GitTabLocation } from "@/components/nf/git/git-model";
import { GitTab } from "@/components/nf/git/git-tab";
import type { ReviewLive } from "@/components/nf/review-actions";
import { TaskBoard } from "@/components/nf/task-board";
import { TelemetryTab } from "@/components/nf/telemetry-tab";
import { cn } from "@/lib/utils";

function ViewPage({
  view,
  fill = false,
  titleBeside = false,
  children,
}: {
  view: BoardViewId;
  fill?: boolean;
  /** Puts the title in the empty start of the view's first row instead of a row of its own. */
  titleBeside?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      data-slot="nf-view"
      className={cn(
        "relative flex min-w-0 flex-col gap-group p-inset-surface",
        fill && "min-h-full flex-1",
      )}
    >
      <PageHeader title={viewLabel(view)} className={cn(titleBeside && "absolute")} />
      {children}
    </div>
  );
}

function BoardViews({
  view,
  gitLocation,
  onGitLocationChange,
  data,
  project,
  projects,
  live,
  api,
  review,
  answers,
  onRefreshTelemetry,
  onProjectChange,
}: {
  view: BoardViewId;
  gitLocation: GitTabLocation;
  onGitLocationChange: (location: GitTabLocation) => void;
  data: BoardData;
  project: string | null;
  projects: readonly BoardProject[];
  live: boolean;
  /** The live board API's address; the Git view reads the git routes beside it. */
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
  const [boardView, setBoardView] = useState<BoardView>("board");
  const [filters, setFilters] = useState<TaskFilters>({});

  if (view === "inbox") {
    return (
      <ViewPage view={view}>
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
      </ViewPage>
    );
  }
  if (view === "telemetry") {
    return (
      <ViewPage view={view}>
        <TelemetryTab telemetry={data.telemetry} sync={data.sync} onRefresh={onRefreshTelemetry} />
      </ViewPage>
    );
  }
  if (view === "git" && api !== undefined) {
    return (
      <ViewPage view={view} fill>
        <GitTab
          api={api}
          project={project}
          timeZone={data.timeZone}
          location={gitLocation}
          onLocationChange={onGitLocationChange}
        />
      </ViewPage>
    );
  }
  return (
    <ViewPage view="tasks" titleBeside={live}>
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
    </ViewPage>
  );
}

export { BoardViews };
