import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { readHistory } from "@/board-data";
import { formatRelative } from "@/lib/time";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { SearchField } from "@/components/ui/search-field";
import { Spinner } from "@/components/ui/spinner";
import type { Question } from "@/components/nf/inbox/inbox-model";

/** History marks only what differs from a plain answer on the board. */
const MARK: Record<string, string | undefined> = {
  answered_in_chat: "Answered in chat",
  withdrawn: "Withdrawn",
};

function answerOf(question: Question): string {
  const option = question.options.find((candidate) => candidate.id === question.answer?.option);
  const text = question.answer?.text;
  if (option === undefined) return text ?? question.closeReason ?? "";
  return text === undefined ? option.label : `${option.label}. Note: ${text}`;
}

function HistoryRow({ question, now }: { question: Question; now: number }) {
  const mark = MARK[question.state];
  return (
    <Card>
      <CardHeader>
        <CardTitle headingLevel={3} className="text-sm">
          {question.title}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-inline">
        <p className="text-sm whitespace-pre-line">{answerOf(question)}</p>
        <p className="flex flex-wrap items-center gap-inline text-sm text-muted-foreground">
          {mark === undefined ? null : <Badge tone="neutral">{mark}</Badge>}
          <span>
            {question.key} · closed{" "}
            {formatRelative(question.closedAt ?? question.askedAt, { now, locale: "en" })}
          </span>
        </p>
      </CardContent>
    </Card>
  );
}

/** Answered, withdrawn and answered-in-chat questions, newest first, with a search. */
function InboxHistory({
  api,
  project,
  now,
}: {
  api: string | undefined;
  project: string | null;
  now: number;
}) {
  const [search, setSearch] = useState("");
  const { data, error, isPending } = useQuery({
    queryKey: ["questions", project ?? "all", search],
    queryFn: () => readHistory(api ?? "/api/board", project, search),
    enabled: api !== undefined,
  });
  if (api === undefined) {
    return <p className="text-sm text-muted-foreground">History needs the live board.</p>;
  }
  return (
    <div className="flex flex-col gap-group">
      <SearchField
        label="Search answers"
        className="max-w-md"
        onSearch={(value) => setSearch(value)}
      />
      {isPending ? <Spinner label="Loading history" /> : null}
      {error === null ? null : (
        <p role="alert" className="text-sm text-destructive">
          {error.message}
        </p>
      )}
      {data !== undefined && data.length === 0 ? (
        <Empty size="inline">
          <EmptyHeader>
            <EmptyTitle>No answers yet</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : null}
      <div className="grid gap-items md:grid-cols-2">
        {(data ?? []).map((question) => (
          <HistoryRow key={question.id} question={question} now={now} />
        ))}
      </div>
    </div>
  );
}

export { InboxHistory };
