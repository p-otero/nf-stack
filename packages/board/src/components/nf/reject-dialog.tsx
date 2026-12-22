import { useState } from "react";

import { TaskChangedError, reviewTask, type TaskRevision } from "@/board-data";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import type { ReviewLive } from "@/components/nf/review-actions";

/** The task a rejection is written for, as the board showed it when Reject was pressed. */
interface Rejection {
  readonly taskId: string;
  readonly shown: TaskRevision;
}

/** Rejecting a review needs its reason: that comment becomes the repair note of the task. */
function RejectDialog({
  rejection,
  open,
  live,
  comment,
  onCommentChange,
  onClose,
  onChanged,
}: {
  rejection: Rejection;
  open: boolean;
  live: ReviewLive;
  comment: string;
  onCommentChange: (comment: string) => void;
  onClose: () => void;
  /** The task is no longer what was shown; the comment stays with the caller. */
  onChanged: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { taskId, shown } = rejection;

  const cancel = () => {
    onCommentChange("");
    onClose();
  };

  const submit = () => {
    const reason = comment.trim();
    if (reason.length === 0) {
      setError("A comment is required: say what the next attempt must fix.");
      return;
    }
    setPending(true);
    setError(null);
    void reviewTask(live.channel, taskId, "reject", shown, reason)
      .then(() => {
        cancel();
        live.onDecided();
      })
      .catch((failure: unknown) => {
        setPending(false);
        if (failure instanceof TaskChangedError) onChanged();
        else setError(failure instanceof Error ? failure.message : String(failure));
      });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) cancel();
      }}
    >
      <DialogBackdrop />
      <DialogContent size="md" maximizable={false}>
        <DialogTitle>Reject {taskId}?</DialogTitle>
        <DialogDescription>
          The task goes back to working, and your comment becomes its repair note.
        </DialogDescription>
        <Field invalid={error !== null}>
          <FieldLabel>Comment</FieldLabel>
          <Textarea
            value={comment}
            onChange={(event) => {
              onCommentChange(event.target.value);
              if (error !== null) setError(null);
            }}
            placeholder="What must the next attempt fix?"
          />
          <FieldError role="alert">{error}</FieldError>
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={cancel}>
            Cancel
          </Button>
          <Button variant="destructive" loading={pending} onClick={submit}>
            Send back to working
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export { RejectDialog };
export type { Rejection };
