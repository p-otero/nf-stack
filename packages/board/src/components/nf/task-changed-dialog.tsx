import type { ReviewDecision } from "@/board-data";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";

/** A decision the server refused because the task had moved on since the board showed it. */
interface RefusedDecision {
  readonly taskId: string;
  readonly decision: ReviewDecision;
  /** The rejection comment, kept for the next try; empty for an approval. */
  readonly comment: string;
}

const NOTHING_RECORDED = {
  accept: "nothing was approved",
  reject: "nothing was rejected",
} satisfies Record<ReviewDecision, string>;

function TaskChangedDialog({
  refused,
  open,
  onClose,
  onLook,
}: {
  refused: RefusedDecision;
  open: boolean;
  onClose: () => void;
  onLook: () => void;
}) {
  const { taskId, decision, comment } = refused;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogBackdrop />
      <DialogContent size="md" maximizable={false}>
        <DialogTitle>{taskId} changed</DialogTitle>
        <DialogDescription>
          It changed after this page showed it, so {NOTHING_RECORDED[decision]}. The board now has
          the latest version: look at it before you decide.
        </DialogDescription>
        {comment.length === 0 ? null : (
          <div className="flex min-w-0 flex-col gap-inline text-sm">
            <p className="text-muted-foreground">
              Your comment was not sent. It is kept for when you reject {taskId}:
            </p>
            <p
              data-slot="nf-kept-comment"
              className="rounded-control border px-inset-item py-inset-item whitespace-pre-line"
            >
              {comment}
            </p>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button onClick={onLook}>Open {taskId}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export { TaskChangedDialog };
export type { RefusedDecision };
