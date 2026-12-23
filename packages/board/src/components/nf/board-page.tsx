import { useCallback, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { boardHref, readBoard, refreshTelemetry } from "@/board-data";
import type { BoardAppearance } from "@/board-appearance";
import type { AnswerChannel, BoardSession, SyncChannel } from "@/board-data";
import { BoardError } from "@/components/nf/board-error";
import { BoardLoading } from "@/components/nf/board-loading";
import { BoardShell } from "@/components/nf/board-shell";
import { BoardViews } from "@/components/nf/board-views";
import { boardViewHref, parseBoardView, type BoardViewId } from "@/components/nf/git/git-model";
import { useGitLocation } from "@/components/nf/git/hooks/use-git-location";
import { useDocumentTitle } from "@/components/nf/hooks/use-document-title";
import { waitingCount } from "@/components/nf/inbox/inbox-model";
import type { ReviewLive } from "@/components/nf/review-actions";

/** The query key's stand-in for every project, since a key is `["board", project]`. */
const ALL_PROJECTS = "all";

function BoardPage({
  session,
  appearance,
}: {
  session: BoardSession;
  appearance: BoardAppearance;
}) {
  const live = session.kind === "live";
  const api = session.kind === "live" ? session.api : undefined;
  const channel = useMemo(
    () =>
      session.kind === "live" ? { actions: session.actions, token: session.token } : undefined,
    [session],
  );
  const answers = useMemo<AnswerChannel | undefined>(
    () => (session.kind === "live" ? { api: session.api, token: session.token } : undefined),
    [session],
  );
  const sync = useMemo<SyncChannel | undefined>(
    () => (session.kind === "live" ? { api: session.api, token: session.token } : undefined),
    [session],
  );
  const [project, setProject] = useState(session.kind === "live" ? session.project : null);
  const queryClient = useQueryClient();
  const { data, error, refetch } = useQuery({
    queryKey: ["board", project ?? ALL_PROJECTS],
    queryFn: api === undefined ? undefined : () => readBoard(api, project),
    initialData: session.kind === "snapshot" ? session.snapshot : undefined,
    enabled: live,
    refetchInterval: live ? 5000 : false,
    refetchIntervalInBackground: false,
  });
  const onDecided = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["board"] });
  }, [queryClient]);
  const onRefreshTelemetry = useCallback(async () => {
    if (sync === undefined) return;
    await refreshTelemetry(sync);
    await queryClient.invalidateQueries({ queryKey: ["board"] });
  }, [sync, queryClient]);
  const review = useMemo<ReviewLive | undefined>(
    () => (channel === undefined ? undefined : { channel, onDecided }),
    [channel, onDecided],
  );
  const changeProject = (next: string | null) => {
    history.replaceState(null, "", boardHref(window.location.href, next));
    setProject(next);
  };
  const git = live && api !== undefined;
  const [view, setView] = useState<BoardViewId>(() => {
    const parsed = parseBoardView(window.location.search);
    return parsed === "git" && !git ? "tasks" : parsed;
  });
  const [gitLocation, changeGitLocation] = useGitLocation(project);
  const changeView = (next: BoardViewId) => {
    history.replaceState(null, "", boardViewHref(window.location.href, next, gitLocation));
    setView(next);
  };
  const waiting = data === undefined ? 0 : waitingCount(data.inbox, project);
  useDocumentTitle(waiting > 0 ? `(${waiting}) NF board` : "NF board");

  return (
    <BoardShell
      view={view}
      onViewChange={changeView}
      project={project}
      projects={data?.projects ?? []}
      onProjectChange={live ? changeProject : undefined}
      waiting={waiting}
      git={git}
      appearance={appearance}
    >
      {data !== undefined ? (
        <BoardViews
          view={view}
          gitLocation={gitLocation}
          onGitLocationChange={changeGitLocation}
          data={data}
          project={project}
          projects={data.projects}
          live={live}
          api={api}
          review={review}
          answers={answers}
          onRefreshTelemetry={live ? onRefreshTelemetry : undefined}
          onProjectChange={live ? changeProject : undefined}
        />
      ) : error === null ? (
        <BoardLoading />
      ) : (
        <BoardError message={error.message} onRetry={() => void refetch()} />
      )}
    </BoardShell>
  );
}

export { BoardPage };
