import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Draft, Question } from "@/components/nf/inbox/inbox-model";

const CLOSED_HOW: Record<string, string> = {
  answered: "answered elsewhere",
  answered_in_chat: "answered in chat",
  withdrawn: "withdrawn",
};

/** A question closed by its coordinator while it was on screen; its answer is not sent, but stays readable. */
function ClosedCard({ question, draft }: { question: Question; draft: Draft | undefined }) {
  const option = question.options.find((candidate) => candidate.id === draft?.option)?.label;
  const unsent = [option, draft?.text.trim()].filter((part) => part !== undefined && part !== "");
  const why = question.closeReason ?? CLOSED_HOW[question.state] ?? question.state;
  return (
    <Card surface="dashed" data-slot="nf-closed">
      <CardHeader>
        <CardTitle headingLevel={3} className="text-sm text-muted-foreground">
          {question.title}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-inline">
        <p className="text-sm text-muted-foreground">No longer needed: {why}</p>
        {unsent.length === 0 ? null : (
          <p data-slot="nf-unsent-answer" className="text-sm whitespace-pre-line">
            Your answer was not sent: {unsent.join("\n")}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export { ClosedCard };
