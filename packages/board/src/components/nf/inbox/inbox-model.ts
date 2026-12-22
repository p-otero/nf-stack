import type { CoordinatorView, InboxView, MessageView, QuestionView } from "@nf/contracts";
import type { AnswerDraft } from "@/board-data";
import type { Writable } from "@/contract";

type Inbox = Writable<InboxView>;
type Question = Writable<QuestionView>;
type Message = Writable<MessageView>;
type Coordinator = Writable<CoordinatorView>;

/** What the person picked or wrote for one question, before Send. */
interface Draft {
  readonly option?: string;
  readonly text: string;
}

type Drafts = Readonly<Record<string, Draft>>;

const isReady = (draft: Draft | undefined): boolean =>
  draft !== undefined && (draft.option !== undefined || draft.text.trim().length > 0);

/** A sent message and the answers it carried, shown in place of the cards that were answered. */
interface SentGroup {
  readonly message: Message;
  readonly questions: readonly Question[];
}

/** One asking thread: its waiting cards, what it was sent, and what closed without the board. */
interface CoordinatorGroup {
  readonly key: string;
  readonly coordinator: Coordinator;
  readonly waiting: readonly Question[];
  readonly sent: readonly SentGroup[];
  readonly closed: readonly Question[];
}

const groupKey = (project: string, thread: string): string => `${project}\u0000${thread}`;

/** What blocks the most tasks first, then the oldest. */
const byUrgency = (a: Question, b: Question): number =>
  b.blocks.length - a.blocks.length || a.askedAt.localeCompare(b.askedAt);

const fallbackCoordinator = (project: string, thread: string): Coordinator => ({
  thread,
  project,
  title: "Coordinator",
});

/**
 * The inbox as the page lays it out, one group per asking thread. Messages sent from this page,
 * and any not delivered, stay with their answers; a question closed elsewhere while it was on
 * screen stays as "no longer needed" until the next visit.
 */
function inboxGroups(
  inbox: Inbox,
  sentHere: ReadonlySet<string>,
  seenWaiting: ReadonlySet<string>,
): CoordinatorGroup[] {
  const coordinators = new Map(
    inbox.coordinators.map((coordinator) => [
      groupKey(coordinator.project, coordinator.thread),
      coordinator,
    ]),
  );
  const groups = new Map<string, { waiting: Question[]; sent: SentGroup[]; closed: Question[] }>();
  const groupOf = (project: string, thread: string) => {
    const key = groupKey(project, thread);
    let group = groups.get(key);
    if (group === undefined) {
      group = { waiting: [], sent: [], closed: [] };
      groups.set(key, group);
    }
    return group;
  };
  const shownMessages = new Set(
    inbox.messages
      .filter((message) => sentHere.has(message.id) || message.state === "failed")
      .map((message) => message.id),
  );
  for (const question of inbox.questions) {
    if (question.state === "waiting") {
      groupOf(question.project, question.thread).waiting.push(question);
    } else if (question.message === undefined || !shownMessages.has(question.message)) {
      if (seenWaiting.has(question.id) && question.message === undefined) {
        groupOf(question.project, question.thread).closed.push(question);
      }
    }
  }
  for (const message of inbox.messages) {
    if (!shownMessages.has(message.id)) continue;
    const answered = inbox.questions.filter((question) => question.message === message.id);
    const project = answered[0]?.project;
    if (project === undefined) continue;
    groupOf(project, message.thread).sent.push({ message, questions: answered });
  }
  const out: CoordinatorGroup[] = [];
  for (const [key, group] of groups) {
    const [project = "", thread = ""] = key.split("\u0000");
    out.push({
      key,
      coordinator: coordinators.get(key) ?? fallbackCoordinator(project, thread),
      waiting: group.waiting.toSorted(byUrgency),
      sent: group.sent,
      closed: group.closed,
    });
  }
  return out.toSorted((a, b) => {
    const left = a.waiting[0];
    const right = b.waiting[0];
    if (left === undefined || right === undefined) return left === undefined ? 1 : -1;
    return byUrgency(left, right);
  });
}

/** The answers a Send carries, in the order the cards show. */
function readyAnswers(groups: readonly CoordinatorGroup[], drafts: Drafts): AnswerDraft[] {
  return groups.flatMap((group) =>
    group.waiting.flatMap((question): AnswerDraft[] => {
      const draft = drafts[question.id];
      if (draft === undefined || !isReady(draft)) return [];
      const text = draft.text.trim();
      return [
        {
          question: question.id,
          ...(draft.option === undefined ? {} : { option: draft.option }),
          ...(text.length === 0 ? {} : { text }),
        },
      ];
    }),
  );
}

/** "2 for Checkout relaunch", one entry per coordinator that gets answers. */
function readyPerCoordinator(groups: readonly CoordinatorGroup[], drafts: Drafts): string[] {
  return groups.flatMap((group) => {
    const count = group.waiting.filter((question) => isReady(drafts[question.id])).length;
    return count === 0 ? [] : [`${count} for ${group.coordinator.title}`];
  });
}

const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

/** What waits in the inbox's projects: all of them, or the one selected. */
function waitingCount(inbox: Inbox, project: string | null): number {
  if (project !== null) return inbox.waiting[project] ?? 0;
  return Object.values(inbox.waiting).reduce((sum, count) => sum + count, 0);
}

/** The other projects with something waiting, while one project is selected. */
function waitingElsewhere(inbox: Inbox, project: string | null): [string, number][] {
  if (project === null) return [];
  return Object.entries(inbox.waiting).filter(([prefix, count]) => prefix !== project && count > 0);
}

export {
  groupKey,
  inboxGroups,
  isReady,
  plural,
  readyAnswers,
  readyPerCoordinator,
  waitingCount,
  waitingElsewhere,
};
export type { CoordinatorGroup, Draft, Drafts, Inbox, Message, Question, SentGroup };
