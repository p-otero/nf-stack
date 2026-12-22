import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Question } from "@/components/nf/inbox/inbox-model";

const CLOSED_HOW: Record<string, string> = {
  answered: "answered elsewhere",
  answered_in_chat: "answered in chat",
  withdrawn: "withdrawn",
};

/** A question closed by its coordinator while it was on screen; its answer is not sent. */
function ClosedCard({ question }: { question: Question }) {
  const why = question.closeReason ?? CLOSED_HOW[question.state] ?? question.state;
  return (
    <Card surface="dashed" data-slot="nf-closed">
      <CardHeader>
        <CardTitle headingLevel={3} className="text-sm text-muted-foreground">
          {question.title}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <p className="text-sm text-muted-foreground">No longer needed: {why}</p>
      </CardContent>
    </Card>
  );
}

export { ClosedCard };
