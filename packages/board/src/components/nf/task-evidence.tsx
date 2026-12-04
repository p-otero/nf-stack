import type { TaskView } from "@/lib/agent-task-types";
import { agentTaskBoardLabels } from "@/lib/agent-task-board-labels";
import { AttachmentStrip, type Attachment } from "@/components/ui/attachments";
import {
  Collapsible,
  CollapsibleIcon,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { ReviewActions, awaitsApproval, type ReviewLive } from "@/components/nf/review-actions";

/** NF's `uiChange`; the board's own view type predates the field. */
const uiChangeOf = (task: TaskView): string | null =>
  "uiChange" in task && typeof task.uiChange === "string" ? task.uiChange : null;

const attemptOf = (attachment: Attachment): string | null =>
  "attempt" in attachment && typeof attachment.attempt === "string" ? attachment.attempt : null;

type AttemptAttachments = {
  /** The attempt key, or null for a view recorded before attachments carried one. */
  attempt: string | null;
  attachments: Attachment[];
};

/** One group per attempt, in attempt order, so the last group is the one to show by default. */
const groupByAttempt = (task: TaskView): AttemptAttachments[] => {
  const groups = new Map<string, Attachment[]>();
  for (const attachment of task.attachments ?? []) {
    const key = attemptOf(attachment) ?? "";
    groups.set(key, [...(groups.get(key) ?? []), attachment]);
  }
  const attemptKeys = task.attempts.flatMap((attempt) =>
    groups.has(attempt.id) ? [attempt.id] : [],
  );
  const unrecorded = [...groups.keys()].filter((key) => !attemptKeys.includes(key));
  return [...attemptKeys, ...unrecorded].map((key) => ({
    attempt: key === "" ? null : key,
    attachments: groups.get(key) ?? [],
  }));
};

const attachmentsLabel = (attempt: string | null, count: number): string =>
  `${attempt ?? "Earlier"} · ${count} attachment${count === 1 ? "" : "s"}`;

function AttemptStrip({ group, taskId }: { group: AttemptAttachments; taskId: string }) {
  return (
    <AttachmentStrip
      attachments={group.attachments}
      aria-label={agentTaskBoardLabels.panel.attachmentsOf(group.attempt ?? taskId)}
      labels={agentTaskBoardLabels.components.attachments}
    />
  );
}

function LatestAttempt({ group, taskId }: { group: AttemptAttachments; taskId: string }) {
  return (
    <div
      data-slot="nf-attachment-group"
      data-attempt={group.attempt ?? undefined}
      className="flex min-w-0 flex-col gap-inline"
    >
      {group.attempt !== null && (
        <p
          data-slot="nf-attachment-attempt"
          className="font-mono text-caption text-muted-foreground"
        >
          {group.attempt}
        </p>
      )}
      <AttemptStrip group={group} taskId={taskId} />
    </div>
  );
}

function EarlierAttempt({ group, taskId }: { group: AttemptAttachments; taskId: string }) {
  return (
    <Collapsible
      render={<div data-slot="nf-attachment-group" data-attempt={group.attempt ?? undefined} />}
      className="gap-inline"
    >
      <CollapsibleTrigger className="-ms-control-x self-start">
        <span data-slot="nf-attachment-attempt" className="font-mono">
          {attachmentsLabel(group.attempt, group.attachments.length)}
        </span>
        <CollapsibleIcon />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <AttemptStrip group={group} taskId={taskId} />
      </CollapsiblePanel>
    </Collapsible>
  );
}

/**
 * The detail's evidence block: the size of a UI change, the latest attempt's attachments with the
 * earlier attempts' collapsed below, and the verdict under them once the task waits for a person.
 */
function TaskEvidence({ task, live }: { task: TaskView; live?: ReviewLive | undefined }) {
  const groups = groupByAttempt(task);
  const latest = groups.at(-1);
  const earlier = groups.slice(0, -1).toReversed();
  const uiChange = uiChangeOf(task);
  const review = awaitsApproval(task) ? <ReviewActions taskId={task.id} live={live} /> : null;
  const attachments =
    latest === undefined ? null : (
      <div data-slot="nf-attachments" className="flex min-w-0 flex-col gap-items">
        <LatestAttempt group={latest} taskId={task.id} />
        {earlier.map((group) => (
          <EarlierAttempt key={group.attempt ?? "unrecorded"} group={group} taskId={task.id} />
        ))}
      </div>
    );
  if (review === null && attachments === null && uiChange === null) return null;
  return (
    <div className="flex min-w-0 flex-col gap-inline">
      {uiChange === null ? null : (
        <p data-slot="nf-ui-change" className="text-sm text-muted-foreground">
          UI change: {uiChange}
        </p>
      )}
      {attachments}
      {review}
    </div>
  );
}

export { TaskEvidence };
