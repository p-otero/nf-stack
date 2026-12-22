import type { AnswerChannel } from "@/board-data";
import { Button } from "@/components/ui/button";
import { T3Logo } from "@/components/nf/t3-logo";
import { ClosedCard } from "@/components/nf/inbox/closed-card";
import type { CoordinatorGroup, Drafts } from "@/components/nf/inbox/inbox-model";
import { QuestionCard } from "@/components/nf/inbox/question-card";
import { SentCard } from "@/components/nf/inbox/sent-card";

/** One coordinator's questions: what was sent to it, what it closed, and what still waits. */
function CoordinatorColumn({
  group,
  drafts,
  refusals,
  now,
  showProject,
  channel,
  onDraftChange,
  onChanged,
  onOpenTask,
}: {
  group: CoordinatorGroup;
  drafts: Drafts;
  refusals: Readonly<Record<string, string>>;
  now: number;
  showProject: boolean;
  channel: AnswerChannel | undefined;
  onDraftChange: (question: string, draft: Drafts[string] | undefined) => void;
  onChanged: () => void;
  onOpenTask?: ((key: string) => void) | undefined;
}) {
  const { coordinator } = group;
  return (
    <section
      aria-label={`Questions from ${coordinator.title}`}
      data-slot="nf-coordinator"
      className="flex min-w-0 flex-col gap-items"
    >
      <header className="flex items-end justify-between gap-items">
        <div className="flex min-w-0 flex-col">
          <span className="text-meta text-muted-foreground">
            {showProject ? `Coordinator · ${coordinator.project}` : "Coordinator"}
          </span>
          <h2 className="truncate font-semibold">{coordinator.title}</h2>
        </div>
        {coordinator.href === undefined ? null : (
          <Button variant="outline" size="sm" render={<a href={coordinator.href} />}>
            <T3Logo />
            Open in T3
          </Button>
        )}
      </header>
      {group.sent.map((sent) => (
        <SentCard key={sent.message.id} group={sent} channel={channel} onRetried={onChanged} />
      ))}
      {group.closed.map((question) => (
        <ClosedCard key={question.id} question={question} draft={drafts[question.id]} />
      ))}
      {group.waiting.map((question) => (
        <QuestionCard
          key={question.id}
          question={question}
          coordinator={coordinator.title}
          draft={drafts[question.id]}
          refusal={refusals[question.id]}
          now={now}
          readOnly={channel === undefined}
          onDraftChange={(draft) => onDraftChange(question.id, draft)}
          onOpenTask={onOpenTask}
        />
      ))}
    </section>
  );
}

export { CoordinatorColumn };
