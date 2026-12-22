import { useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { retryMessage, type AnswerChannel } from "@/board-data";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import {
  deliveryLineTone,
  deliveryText,
  isWaiting,
  mayRetry,
} from "@/components/nf/notice-wording";
import { plural, type Question, type SentGroup } from "@/components/nf/inbox/inbox-model";

/** The words of an answer as the person gave it: the option's label, then any note. */
function AnswerText({ question }: { question: Question }) {
  const option = question.options.find((candidate) => candidate.id === question.answer?.option);
  const text = question.answer?.text;
  if (option === undefined) return <p className="text-sm whitespace-pre-line">{text}</p>;
  return (
    <>
      <p className="text-sm">{option.label}</p>
      {text === undefined ? null : <p className="text-sm whitespace-pre-line">Note: {text}</p>}
    </>
  );
}

/**
 * What one Send gave a coordinator: its answers and whether they arrived. One that did not
 * arrive stays saved and can be sent again.
 */
function SentCard({
  group,
  channel,
  onRetried,
}: {
  group: SentGroup;
  channel: AnswerChannel | undefined;
  onRetried: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const retry = useMutation({
    mutationFn: (id: string) => {
      if (channel === undefined) throw new Error("this board cannot send");
      return retryMessage(channel, id);
    },
    onMutate: () => setError(null),
    onSuccess: onRetried,
    onError: (failure) => setError(failure.message),
  });
  const shown = retry.isPending
    ? { ...group.message, state: "pending" as const, reason: null }
    : group.message;
  const failed = group.message.state === "failed";
  const count = group.questions.length;
  const title = failed
    ? `${plural(count, "answer", "answers")} saved, not delivered`
    : `${plural(count, "answer", "answers")} sent`;
  return (
    <Card surface="dashed" data-slot="nf-sent" data-state={shown.state}>
      <CardHeader>
        <CardTitle headingLevel={3} className="text-sm">
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-items">
        <div className="flex flex-wrap items-center gap-items">
          <p
            className={cn("flex min-w-0 items-center gap-inline text-sm", deliveryLineTone(shown))}
          >
            {isWaiting(shown) ? <Spinner size="sm" /> : null}
            <span className="min-w-0">{deliveryText(shown)}</span>
          </p>
          {channel !== undefined && mayRetry(group.message) ? (
            <Button
              variant="outline"
              size="sm"
              loading={retry.isPending}
              onClick={() => retry.mutate(group.message.id)}
            >
              Notify again
            </Button>
          ) : null}
        </div>
        {error === null ? null : (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <ul className="flex flex-col gap-items">
          {group.questions.map((question) => (
            <li key={question.id} className="flex flex-col">
              <p className="text-sm text-muted-foreground">{question.title}</p>
              <AnswerText question={question} />
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

export { SentCard };
