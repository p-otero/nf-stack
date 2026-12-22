import { useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { sendAnswers, type AnswerChannel, type BoardProject } from "@/board-data";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Floating, FloatingContent } from "@/components/ui/floating";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@/components/ui/segmented-control";
import { InboxHistory } from "@/components/nf/inbox/inbox-history";
import {
  inboxGroups,
  plural,
  readyAnswers,
  readyPerCoordinator,
  waitingElsewhere,
  type CoordinatorGroup,
  type Drafts,
  type Inbox,
} from "@/components/nf/inbox/inbox-model";
import { CoordinatorColumn } from "@/components/nf/inbox/coordinator-column";
import { useDrafts } from "@/components/nf/inbox/use-drafts";

type InboxView = "waiting" | "history";

function ReadyBar({
  groups,
  drafts,
  sending,
  error,
  onSend,
}: {
  groups: readonly CoordinatorGroup[];
  drafts: Drafts;
  sending: boolean;
  error: string | null;
  onSend: () => void;
}) {
  const ready = readyAnswers(groups, drafts).length;
  if (ready === 0 && error === null) return null;
  return (
    <Floating side="bottom" align="start">
      <FloatingContent className="flex-wrap" data-slot="nf-ready-bar">
        <div className="flex min-w-0 flex-col">
          <span className="font-medium">{plural(ready, "answer ready", "answers ready")}</span>
          <span className="text-muted-foreground">
            {readyPerCoordinator(groups, drafts).join(" · ")}
          </span>
          {error === null ? null : (
            <span role="alert" className="text-destructive">
              {error}
            </span>
          )}
        </div>
        <Button loading={sending} disabled={ready === 0} onClick={onSend}>
          {ready > 1 ? "Send all" : "Send"}
        </Button>
      </FloatingContent>
    </Floating>
  );
}

function Elsewhere({
  inbox,
  project,
  projects,
  onProjectChange,
}: {
  inbox: Inbox;
  project: string | null;
  projects: readonly BoardProject[];
  onProjectChange?: ((project: string | null) => void) | undefined;
}) {
  const others = waitingElsewhere(inbox, project);
  if (others.length === 0) return null;
  return (
    <p className="flex flex-wrap items-center gap-inline text-sm text-muted-foreground">
      {others.map(([prefix, count]) => {
        const name = projects.find((candidate) => candidate.prefix === prefix)?.name;
        const label = name === undefined ? prefix : `${prefix} · ${name}`;
        return (
          <span key={prefix} className="flex items-center gap-inline">
            {count} waiting in
            {onProjectChange === undefined ? (
              <span className="text-foreground">{label}</span>
            ) : (
              <Button
                variant="link"
                size="sm"
                className="h-auto px-0"
                onClick={() => onProjectChange(prefix)}
              >
                {label}
              </Button>
            )}
          </span>
        );
      })}
    </p>
  );
}

function NothingWaiting() {
  return (
    <Empty size="panel" data-slot="nf-inbox-empty">
      <EmptyHeader>
        <EmptyTitle>Nothing is waiting for you</EmptyTitle>
        <EmptyDescription>
          Coordinators ask here with nf question ask; a new question shows up as it comes.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/**
 * The questions coordinators asked, grouped by the thread that asked, answered in place and sent
 * together: each coordinator gets one message with its own answers.
 */
function InboxTab({
  inbox,
  project,
  projects,
  generatedAt,
  api,
  channel,
  onChanged,
  onProjectChange,
  onOpenTask,
}: {
  inbox: Inbox;
  project: string | null;
  projects: readonly BoardProject[];
  generatedAt: string;
  api: string | undefined;
  /** Where a live board sends answers; a snapshot has none and only shows the questions. */
  channel: AnswerChannel | undefined;
  onChanged: () => void;
  onProjectChange?: ((project: string | null) => void) | undefined;
  onOpenTask?: ((key: string) => void) | undefined;
}) {
  const [view, setView] = useState<InboxView>("waiting");
  const { drafts, setDraft, clear } = useDrafts();
  const [sentHere, setSentHere] = useState<ReadonlySet<string>>(new Set());
  const [seenWaiting, setSeenWaiting] = useState<ReadonlySet<string>>(new Set());
  const [refusals, setRefusals] = useState<Readonly<Record<string, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const waitingIds = inbox.questions.filter((q) => q.state === "waiting").map((q) => q.id);
  if (waitingIds.some((id) => !seenWaiting.has(id))) {
    setSeenWaiting(new Set([...seenWaiting, ...waitingIds]));
  }
  const groups = inboxGroups(inbox, sentHere, seenWaiting);
  const now = Date.parse(generatedAt);
  const send = useMutation({
    mutationFn: () => {
      if (channel === undefined) throw new Error("this board cannot send answers");
      return sendAnswers(channel, readyAnswers(groups, drafts));
    },
    onMutate: () => setError(null),
    onSuccess: (result) => {
      setSentHere(new Set([...sentHere, ...result.messages]));
      clear(result.answers.flatMap((a) => (a.outcome === "answered" ? [a.question] : [])));
      setRefusals(
        Object.fromEntries(
          result.answers.flatMap((a) => (a.outcome === "refused" ? [[a.question, a.reason]] : [])),
        ),
      );
      onChanged();
    },
    onError: (failure) => setError(failure.message),
  });
  const showProject = project === null;
  return (
    <div className="flex flex-col gap-group" data-slot="nf-inbox">
      <div className="flex flex-wrap items-center gap-group">
        <SegmentedControl
          aria-label="Inbox view"
          value={view}
          onValueChange={(next) => setView(next === "history" ? "history" : "waiting")}
        >
          <SegmentedControlIndicator />
          <SegmentedControlItem value="waiting">Waiting</SegmentedControlItem>
          <SegmentedControlItem value="history">History</SegmentedControlItem>
        </SegmentedControl>
        <Elsewhere
          inbox={inbox}
          project={project}
          projects={projects}
          onProjectChange={onProjectChange}
        />
      </div>
      {view === "history" ? (
        <InboxHistory api={api} project={project} now={now} />
      ) : groups.length === 0 ? (
        <NothingWaiting />
      ) : (
        <>
          <div className="grid items-start gap-group md:grid-cols-2">
            {groups.map((group) => (
              <CoordinatorColumn
                key={group.key}
                group={group}
                drafts={drafts}
                refusals={refusals}
                now={now}
                showProject={showProject}
                channel={channel}
                onDraftChange={setDraft}
                onChanged={onChanged}
                onOpenTask={onOpenTask}
              />
            ))}
          </div>
          {channel === undefined ? null : (
            <ReadyBar
              groups={groups}
              drafts={drafts}
              sending={send.isPending}
              error={error}
              onSend={() => send.mutate()}
            />
          )}
        </>
      )}
    </div>
  );
}

export { InboxTab };
