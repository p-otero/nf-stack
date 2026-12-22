import { useId, useState } from "react";
import { CheckIcon } from "lucide-react";

import { formatRelative } from "@/lib/time";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DependencyChips } from "@/components/ui/dependency-chips";
import { Label } from "@/components/ui/label";
import { Radio, RadioGroup, RadioIndicator } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { isReady, type Draft, type Question } from "@/components/nf/inbox/inbox-model";

/** Context longer than this starts folded, with "Show all". */
const FOLDED_CONTEXT_CHARS = 280;

function Context({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > FOLDED_CONTEXT_CHARS;
  return (
    <div className="flex flex-col items-start gap-inline">
      <p className={cn("text-sm whitespace-pre-line", long && !open && "line-clamp-3")}>{text}</p>
      {long ? (
        <Button variant="link" size="sm" className="h-auto px-0" onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Show all"}
        </Button>
      ) : null}
    </div>
  );
}

function Meta({
  question,
  now,
  onOpenTask,
}: {
  question: Question;
  now: number;
  onOpenTask?: ((key: string) => void) | undefined;
}) {
  const labelId = useId();
  return (
    <div className="flex flex-wrap items-center gap-inline text-sm text-muted-foreground">
      {question.blocks.length > 0 ? (
        <>
          <span id={labelId} className="text-warning">
            Blocks
          </span>
          <DependencyChips
            aria-labelledby={labelId}
            items={question.blocks.map((task) => ({
              id: task.id,
              label: task.id,
              tone: "warning" as const,
            }))}
            onSelect={onOpenTask}
          />
        </>
      ) : null}
      <span>Asked {formatRelative(question.askedAt, { now, locale: "en" })}</span>
    </div>
  );
}

function Options({
  question,
  draft,
  disabled,
  onChange,
}: {
  question: Question;
  draft: Draft | undefined;
  disabled: boolean;
  onChange: (option: string | undefined) => void;
}) {
  return (
    <RadioGroup
      aria-label={`Answer to ${question.title}`}
      value={draft?.option ?? null}
      disabled={disabled}
      onValueChange={(value) => onChange(value ?? undefined)}
    >
      {question.options.map((option) => (
        <Label
          key={option.id}
          className={cn(
            "flex cursor-pointer items-start gap-items rounded-control border px-inset-item py-inset-item font-normal",
            draft?.option === option.id && "border-primary",
          )}
        >
          <Radio value={option.id} className="mt-0.5">
            <RadioIndicator />
          </Radio>
          <span className="flex min-w-0 flex-col gap-inline">
            <span className="flex flex-wrap items-center gap-inline font-medium">
              {option.label}
              {question.recommended === option.id ? <Badge tone="info">Recommended</Badge> : null}
            </span>
            {option.detail === undefined ? null : (
              <span className="text-sm text-muted-foreground">{option.detail}</span>
            )}
            {question.recommended === option.id && question.recommendationReason !== undefined ? (
              <span className="text-sm text-muted-foreground">
                Why: {question.recommendationReason}
              </span>
            ) : null}
          </span>
        </Label>
      ))}
    </RadioGroup>
  );
}

/**
 * One waiting question, answered in place: pick an option, write, or both. Ready answers wait
 * for the inbox's one Send.
 */
function QuestionCard({
  question,
  coordinator,
  draft,
  refusal,
  now,
  readOnly,
  onDraftChange,
  onOpenTask,
}: {
  question: Question;
  /** The coordinator's name, for "Ready for …". */
  coordinator: string;
  draft: Draft | undefined;
  /** Why the server refused this answer at the last Send. */
  refusal?: string | undefined;
  now: number;
  /** A snapshot shows the questions but cannot answer them. */
  readOnly: boolean;
  onDraftChange: (draft: Draft | undefined) => void;
  onOpenTask?: ((key: string) => void) | undefined;
}) {
  const textId = useId();
  const hasOptions = question.options.length > 0;
  const text = draft?.text ?? "";
  const placeholder = !hasOptions
    ? "Write your answer"
    : draft?.option === undefined
      ? "Or write your own answer"
      : "Add a note (optional)";
  const change = (option: string | undefined, nextText: string) =>
    onDraftChange(
      option === undefined && nextText.length === 0
        ? undefined
        : { text: nextText, ...(option === undefined ? {} : { option }) },
    );
  return (
    <Card data-slot="nf-question" data-question={question.key}>
      <CardHeader>
        <CardTitle headingLevel={3}>{question.title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-items">
        <Meta question={question} now={now} onOpenTask={onOpenTask} />
        {question.context === undefined ? null : <Context text={question.context} />}
        {hasOptions ? (
          <Options
            question={question}
            draft={draft}
            disabled={readOnly}
            onChange={(option) => change(option, text)}
          />
        ) : null}
        <Label htmlFor={textId} className="sr-only">
          {placeholder}
        </Label>
        <Textarea
          id={textId}
          value={text}
          readOnly={readOnly}
          placeholder={placeholder}
          className={hasOptions ? "min-h-control" : undefined}
          autoResize
          onValueChange={(value) => change(draft?.option, value)}
        />
        {refusal === undefined ? null : (
          <p role="alert" className="text-sm text-destructive">
            Not sent: {refusal}
          </p>
        )}
        {isReady(draft) ? (
          <div className="flex flex-wrap items-center gap-items">
            <Badge tone="success">
              <CheckIcon aria-hidden />
              Ready for {coordinator}
            </Badge>
            <Button variant="ghost" size="sm" onClick={() => onDraftChange(undefined)}>
              Clear
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export { QuestionCard };
