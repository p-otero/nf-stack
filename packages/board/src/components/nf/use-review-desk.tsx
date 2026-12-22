import { useMemo, useState, type ReactNode } from "react";

import { revisionOf } from "@/board-data";
import { RejectDialog, type Rejection } from "@/components/nf/reject-dialog";
import type { ReviewDesk, ReviewLive } from "@/components/nf/review-actions";
import { TaskChangedDialog, type RefusedDecision } from "@/components/nf/task-changed-dialog";
import { useRejectDrafts } from "@/components/nf/use-reject-drafts";

/**
 * The dialogs of a review decision, held by the board and not by a card: a refetch that moves the
 * task to another column takes neither the open dialog nor its comment with it.
 */
function useReviewDesk(
  live: ReviewLive | undefined,
  onOpenTask: (taskId: string) => void,
): { desk: ReviewDesk | undefined; dialogs: ReactNode } {
  const { drafts, setDraft } = useRejectDrafts();
  const [rejection, setRejection] = useState<{ press: number; of: Rejection } | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [refused, setRefused] = useState<RefusedDecision | null>(null);
  const [changedOpen, setChangedOpen] = useState(false);

  const desk = useMemo<ReviewDesk | undefined>(
    () =>
      live === undefined
        ? undefined
        : {
            ...live,
            onReject: (task) => {
              setRejection((last) => ({
                press: (last?.press ?? 0) + 1,
                of: { taskId: task.id, shown: revisionOf(task) },
              }));
              setRejecting(true);
            },
            onChanged: (decision) => {
              setRejecting(false);
              setRefused(decision);
              setChangedOpen(true);
              live.onDecided();
            },
          },
    [live],
  );

  const comment = rejection === null ? "" : (drafts[rejection.of.taskId] ?? "");
  const dialogs = (
    <>
      {desk === undefined || rejection === null ? null : (
        <RejectDialog
          key={rejection.press}
          rejection={rejection.of}
          open={rejecting}
          live={desk}
          comment={comment}
          onCommentChange={(next) => setDraft(rejection.of.taskId, next)}
          onClose={() => setRejecting(false)}
          onChanged={() =>
            desk.onChanged({ taskId: rejection.of.taskId, decision: "reject", comment })
          }
        />
      )}
      {refused === null ? null : (
        <TaskChangedDialog
          refused={refused}
          open={changedOpen}
          onClose={() => setChangedOpen(false)}
          onLook={() => {
            setChangedOpen(false);
            onOpenTask(refused.taskId);
          }}
        />
      )}
    </>
  );
  return { desk, dialogs };
}

export { useReviewDesk };
