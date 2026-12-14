import { useCallback, useState } from "react";

import type { TaskNoticeView, TaskView as NfTaskView } from "@nf/contracts";
import { retryNotice } from "@/board-data";
import type { Tone } from "@/lib/tone";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { ReviewLive } from "@/components/nf/review-actions";

const NOTIFIED = "Coordinator notified";
const NOTIFIED_QUEUED = "Coordinator notified (queued after its current turn)";
const NOTIFYING = "Notifying coordinator…";
const NO_COORDINATOR = "no coordinator registered — run `nf coordinator register`";
const MISSED_DEADLINE = "it was not delivered within 24 hours";

/** NF's `notice`; the board's own view type doesn't declare the field. */
const noticeOf = (task: Pick<NfTaskView, "id" | "notice">): TaskNoticeView | undefined =>
  task.notice;

const waiting = (notice: TaskNoticeView): boolean =>
  notice.state === "pending" || notice.state === "sending";

/** A failed or expired notice is the only one a person sends again; the rest are on their way. */
const mayRetry = (notice: TaskNoticeView): boolean =>
  notice.state === "failed" || notice.state === "expired";

const notNotifiedReason = (notice: TaskNoticeView): string => {
  if (notice.reason !== null) return notice.reason;
  return notice.state === "no_coordinator" ? NO_COORDINATOR : MISSED_DEADLINE;
};

/** The one line the board shows for a notice, in the design's wording. */
function noticeText(notice: TaskNoticeView): string {
  if (notice.state === "sent") return notice.delivery === "queued" ? NOTIFIED_QUEUED : NOTIFIED;
  if (waiting(notice)) return NOTIFYING;
  return `Not notified: ${notNotifiedReason(notice)}`;
}

function noticeTone(notice: TaskNoticeView): Tone {
  if (notice.state === "sent") return "success";
  return waiting(notice) ? "info" : "warning";
}

/** The detail's line is plain text, so its state shows in the text's own colour. */
const lineTone = (notice: TaskNoticeView): string | undefined => {
  if (notice.state === "sent") return undefined;
  return waiting(notice) ? "text-muted-foreground" : "text-warning";
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * The notice's state and, for a failed or expired one, the press that sends it again. Until the
 * board answers with the refetched notice, the press reads as waiting, so a retry never looks
 * like it did nothing.
 */
function useNoticePress(taskId: string, notice: TaskNoticeView, live: ReviewLive | undefined) {
  const [pressed, setPressed] = useState<TaskNoticeView | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (pressed !== null && pressed !== notice) setPressed(null);
  const retry = useCallback(() => {
    if (live === undefined) return;
    setPressed(notice);
    setError(null);
    void retryNotice(live.channel, taskId, notice.id)
      .then(() => live.onDecided())
      .catch((failure: unknown) => {
        setPressed(null);
        setError(messageOf(failure));
      });
  }, [live, taskId, notice]);
  const refetched = pressed === null || pressed !== notice;
  const shown = refetched ? notice : { ...notice, state: "pending" as const, reason: null };
  return { shown, retryable: mayRetry(notice), pressing: !refetched, error, retry };
}

function NotifyAgain({
  notice,
  live,
  retryable,
  pressing,
  retry,
}: {
  notice: TaskNoticeView;
  live: ReviewLive | undefined;
  /** The notice a press would send again; it keeps the button while the press is in flight. */
  retryable: boolean;
  pressing: boolean;
  retry: () => void;
}) {
  if (live === undefined || !retryable) return null;
  return (
    <Button
      variant="outline"
      size="sm"
      aria-label={`Notify again for ${notice.id}`}
      aria-busy={pressing}
      disabled={pressing}
      onClick={retry}
      className="h-control-sm shrink-0"
    >
      {pressing && <Spinner size="sm" />}
      Notify again
    </Button>
  );
}

function NoticeError({ error }: { error: string | null }) {
  if (error === null) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  );
}

/**
 * What became of the message that should wake the task's coordinator thread: a chip at the end of
 * a decided card, or a line under the task detail's header when a failed or expired notice can be
 * sent again.
 */
function TaskNotice({
  taskId,
  notice,
  live,
  variant = "chip",
  className,
}: {
  taskId: string;
  notice: TaskNoticeView;
  live: ReviewLive | undefined;
  variant?: "chip" | "line";
  className?: string;
}) {
  const { shown, retryable, pressing, error, retry } = useNoticePress(taskId, notice, live);
  const copy = noticeText(shown);
  return (
    <div
      data-slot="nf-task-notice"
      data-state={shown.state}
      className={cn("flex min-w-0 flex-wrap items-center gap-inline", className)}
    >
      {variant === "chip" ? (
        <Badge tone={noticeTone(shown)} className="min-w-0 whitespace-normal">
          {waiting(shown) && <Spinner size="sm" />}
          {copy}
        </Badge>
      ) : (
        <p className={cn("flex min-w-0 items-center gap-inline text-sm", lineTone(shown))}>
          {waiting(shown) && <Spinner size="sm" />}
          <span className="min-w-0">{copy}</span>
        </p>
      )}
      <NotifyAgain
        notice={notice}
        live={live}
        retryable={retryable}
        pressing={pressing}
        retry={retry}
      />
      <NoticeError error={error} />
    </div>
  );
}

export { TaskNotice, noticeOf };
