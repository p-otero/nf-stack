import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { retryMessage, sendAnswers } from "@/board-data";
import { ClosedCard } from "@/components/nf/inbox/closed-card";
import { answerOf, HistoryRow } from "@/components/nf/inbox/inbox-history";
import { inboxGroups, readyAnswers, waitingCount, waitingElsewhere } from "@/components/nf/inbox/inbox-model";
import { ReadyBar } from "@/components/nf/inbox/inbox-tab";
import { QuestionCard } from "@/components/nf/inbox/question-card";
import { SentCard } from "@/components/nf/inbox/sent-card";
import { lit, opt, read, suite, wire } from "./blood-test.mjs";
import { seeded } from "./histories.mjs";

const { test, write } = suite("inbox");
const NOW = Date.parse("2026-05-05T10:00:00Z");
const contract = (name, value) => read(`nf.contracts.${name}`, value);
const question = (id, over = {}) => ({ id, key: `BX-${id}`, project: "BX", thread: "t1", title: `Which ${id}? ñ`, options: [], blocks: [], state: "waiting", askedAt: "2026-05-05T08:00:00.000Z", ...over });
const options = [{ id: "1", label: "Yes, año 😀", detail: "costs more" }, { id: "2", label: "No" }];
const message = (id, over = {}) => ({ id, thread: "t1", state: "sent", delivery: "started", reason: null, createdAt: "2026-05-05T09:00:00Z", ...over });
const blocks = (n) => Array.from({ length: n }, (_, i) => ({ id: `BX-0${i}`, title: "x" }));
const coordinators = [{ thread: "t1", project: "BX", title: "Checkout", href: "http://127.0.0.1/t1" }, { thread: "t2", project: "BX", title: "Shipping ñ" }];
const inbox = (questions, messages = [], waiting = { BX: 2, NF: 3, "9": 1, AA: 0 }) => ({ questions, messages, coordinators, waiting });

const next = seeded(12);
const mixed = (size) => {
  const questions = Array.from({ length: size }, (_, i) => {
    const state = ["waiting", "waiting", "waiting", "answered", "withdrawn", "answered_in_chat"][next(6)];
    const over = state === "waiting" ? {} : next(2) === 0 ? { message: `m${next(3)}`, answer: { option: "1" } } : {};
    return question(`q${i}`, { state, thread: `t${next(4)}`, project: ["BX", "NF"][next(2)], blocks: blocks(next(3)), askedAt: `2026-05-0${1 + next(3)}T08:00:00.000Z`, options, ...over });
  });
  return inbox(questions, ["m0", "m1", "m2"].map((id, i) => message(id, { state: ["sent", "failed", "pending"][i], thread: `t${next(3)}` })));
};
const boxes = [inbox([]), inbox([question("a"), question("b", { thread: "t2", blocks: blocks(1) })]), ...[4, 9, 14, 20, 25, 30].map(mixed)];
const drafts = { q0: { text: "  why not \n" }, q1: { text: "", option: "2" }, q2: { text: "note 😀", option: "1" }, q3: { text: " \n" }, q5: { text: "\u00a0x\u00a0" }, a: { text: "yes" }, q7: { text: "z" }, q9: { text: "", option: "1" } };
{
  const [groups, answers, bars, counts] = [[], [], [], []];
  for (const box of boxes) for (const [sent, seen] of [[[], []], [["m0", "m2"], box.questions.filter((_, i) => i % 2 === 0).map((x) => x.id)]]) {
    const found = inboxGroups(box, new Set(sent), new Set(seen));
    const blood = `groups(${contract("InboxView", box)}, ${wire(sent)}, ${wire(seen)})`;
    groups.push([`groups_text(${blood})`, found.map((g) => `${g.coordinator.project} ${g.coordinator.thread} ${g.coordinator.title}: ${g.waiting.map((x) => x.id)} / ${g.sent.map((x) => `${x.message.id}(${x.questions.map((y) => y.id)})`)} / ${g.closed.map((x) => x.id)}`).join("\n")]);
    answers.push([`json(ready_answers(${blood}, AnswerDrafts.parse(.Some(${lit(JSON.stringify(drafts))}))))`, wire(readyAnswers(found, drafts))]);
    for (const [kept, error] of [[drafts, null], [{}, null], [{}, "no server"], [{ a: { text: "1" } }, "no server"]]) {
      const bar = await globalThis.draw(createElement(ReadyBar, { groups: found, drafts: kept, sending: false, error, onSend() {} }), 500);
      const button = bar.querySelector("button");
      bars.push([`bar_text(ReadyBar.of(${blood}, AnswerDrafts.parse(.Some(${lit(JSON.stringify(kept))})), ${opt(error)}), ${opt(error)})`, `${bar.textContent} ${button ? !button.disabled : ""}`]);
    }
  }
  for (const project of [null, "BX", "NF", "ZZ"]) counts.push([`counts(${contract("InboxView", { ...boxes[1], waiting: { BX: 2, NF: 3, AA: 0, B: 7 } })}, ${opt(project)})`, wire([waitingCount({ waiting: { BX: 2, NF: 3, AA: 0, B: 7 } }, project), waitingElsewhere({ waiting: { BX: 2, NF: 3, AA: 0, B: 7 } }, project)])]);
  test("the questions by who asked", groups);
  test("the answers that are sent", answers);
  test("the bar that sends them", bars);
  test("how many wait", counts);
}
{
  const [cards, closed, history] = [[], [], []];
  const several = [
    question("a"), question("b", { options, blocks: blocks(2), context: "x".repeat(280) }), question("c", { options, recommended: "1", recommendationReason: "it is «cheap»", context: `${"ñ".repeat(279)}😀` }), question("d", { context: "short", askedAt: "2026-02-01T08:00:00Z" }),
  ];
  for (const one of several) for (const draft of [undefined, { text: "" , option: "1" }, { text: " " }, { text: "note" }]) {
    const node = await globalThis.draw(createElement(QuestionCard, { question: one, coordinator: "Checkout", draft, now: NOW, readOnly: false, onDraftChange() {} }), 500);
    const spans = [...node.querySelectorAll("span, p")].map((x) => x.textContent);
    const ready = [...node.querySelectorAll("*")].map((x) => x.textContent).find((x) => /^Ready for [^]*$/.test(x) && !x.includes("Clear"));
    cards.push([`json(QuestionCard.of(${contract("QuestionView", one)}, "Checkout", ${draft ? `.Some(${read("AnswerDraft", draft)})` : ".None"}, ${NOW}))`, wire({
      blocks: one.blocks.map((x) => x.id), asked: spans.find((x) => x.startsWith("Asked ")), folds: node.textContent.includes("Show all"), why: spans.find((x) => x.startsWith("Why: ")), placeholder: node.querySelector("textarea").placeholder, ready,
    })]);
  }
  const ends = [
    question("a", { state: "withdrawn", closeReason: "decided\nin chat", closedAt: "2026-05-05T09:30:00Z" }), question("b", { state: "answered", options, answer: { option: "1" }, closedAt: "2026-05-01T09:30:00Z" }), question("c", { state: "answered", options, answer: { option: "2", text: "but later" } }),
    question("d", { state: "answered_in_chat" }), question("e", { state: "answered", answer: { text: "words 😀" } }), question("f", { state: "answered", options, answer: { option: "gone" }, closeReason: "why" }),
  ];
  for (const one of ends) {
    for (const draft of [undefined, { text: "" , option: "1" }, { text: " a\nb " , option: "1" }, { text: " x " }, { text: " ", option: "gone" }]) {
      const node = await globalThis.draw(createElement(ClosedCard, { question: one, draft }), 500);
      closed.push([`json(ClosedCard.of(${contract("QuestionView", one)}, ${draft ? `.Some(${read("AnswerDraft", draft)})` : ".None"}))`, wire({ why: [...node.querySelectorAll("p")].map((x) => x.textContent).find((x) => x.startsWith("No longer")), unsent: node.querySelector("[data-slot=nf-unsent-answer]")?.textContent })]);
    }
    const row = await globalThis.draw(createElement(HistoryRow, { question: one, now: NOW }), 500);
    const [first, second] = row.querySelectorAll("p");
    history.push([`history_text(HistoryEntry.of(${contract("QuestionView", one)}, ${NOW}))`, `${first.textContent}|${second.textContent}`]);
  }
  test("a question's card", cards);
  test("a question closed while it was on screen", closed);
  test("a question of the history", history);
  const sents = [];
  for (const state of ["pending", "sending", "sent", "failed"]) for (const some of [ends.slice(1, 2), ends.slice(1, 5)]) for (const [delivery, reason] of [["queued", null], [null, "the thread ended"]]) {
    const group = { message: message("m1", { state, delivery, reason }), questions: some };
    const node = await globalThis.draw(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(SentCard, { group, channel: { api: "/api/board", token: "t" }, onRetried() {} })), 500);
    const button = node.querySelector("button");
    button?.remove();
    sents.push([`sent_text(${read("SentGroup", group)})`, `${node.textContent} ${button !== null}`]);
  }
  test("what was sent", sents);
}
{
  const calls = [];
  let answer;
  globalThis.fetch = async (href, init) => {
    calls.push(`${href} ${init.body}`);
    return new Response(answer[1], { status: answer[0] });
  };
  const asked = async (run, status, body) => {
    answer = [status, body];
    calls.length = 0;
    return run().then((x) => [x, null], (error) => [null, error.message]);
  };
  const sent = [{ question: "a", option: "1" }, { question: "b", text: "ñ «x»" }];
  const outcomes = { answers: [{ question: "a", key: "k", outcome: "answered" }, { question: "b", outcome: "refused", reason: "b was withdrawn" }, { question: "c", outcome: "odd" }, 3], messages: [{ id: "m1" }, { id: 4 }, null] };
  const rows = [];
  for (const [status, body] of [[200, JSON.stringify(outcomes)], [409, JSON.stringify({ error: "none", ...outcomes })], [409, `{"error":"too late"}`], [500, JSON.stringify(outcomes)], [200, "x"], [200, "[]"], [403, "x"]]) for (const api of ["/api/board", "/x/api/board"]) {
    const [found, error] = await asked(() => sendAnswers({ api, token: "t" }, sent), status, body);
    const kept = found === null ? ["a", "b", "z"] : ["a", "b", "z"].filter((x) => !found.answers.some((y) => y.question === x && y.outcome === "answered"));
    rows.push([`sent_answers(answers_request(${lit(api)}, ${read("Vec<Answer>", sent)}), ${status}, ${lit(body)})`, `${calls[0]} ${wire([error, found?.messages ?? [], found?.answers.filter((x) => x.outcome === "refused").map((x) => `Not sent: ${x.reason}`) ?? [], kept])}`]);
    const [, failed] = await asked(() => retryMessage({ api, token: "t" }, "m/1"), status, body);
    rows.push([`"\${message_retry_request(${lit(api)}, "m/1").href} \${message_retry_request(${lit(api)}, "m/1").body} \${json(message_retry_outcome(${status}, ${lit(body)}))}"`, `${calls[0]} ${failed === null ? `"Done"` : wire({ Failed: { 0: failed } })}`]);
  }
  test("answers sent and what came back", rows);
}

write([
  `priv fn groups(inbox: nf.contracts.InboxView, sent: Vec<str>, seen: Vec<str>) -> Vec<CoordinatorGroup> {
    InboxState { sent_here: sent.clone(), seen_waiting: seen.clone() }.groups(inbox)
}`,
  `priv fn ids(questions: Vec<nf.contracts.QuestionView>) -> str { std.text.join([question.id.clone() for question in questions], ",") }`,
  `priv fn groups_text(groups: Vec<CoordinatorGroup>) -> str {
    let out: Vec<str> = []
    for group in groups {
        let sent = std.text.join(["\${one.message.id}(\${ids(one.questions)})" for one in group.sent], ",")
        out.push("\${group.coordinator.project} \${group.coordinator.thread} \${group.coordinator.title}: \${ids(group.waiting)} / $sent / \${ids(group.closed)}")
    }
    std.text.join(out, "\\n")
}`,
  `priv fn bar_text(bar: Option<ReadyBar>, error: Option<str>) -> str {
    let .Some(shown) = bar else { return " " }
    "\${shown.title}\${shown.detail}\${error ?? ""}\${shown.button} \${shown.can_send}"
}`,
  `priv fn counts(inbox: nf.contracts.InboxView, project: Option<str>) -> str {
    items([json(waiting_count(inbox, project)), items([items([json(one.0), json(one.1)]) for one in waiting_elsewhere(inbox, project)])])
}`,
  `priv fn history_text(entry: HistoryEntry) -> str { "\${entry.answer}|\${entry.mark ?? ""}\${entry.when}" }`,
  `priv fn sent_text(group: SentGroup) -> str {
    let card = SentCard.of(group)
    let answers = ["\${question.title}\${std.text.join(answer_lines(question), "")}" for question in group.questions]
    "\${card.title}\${card.delivery.text()}\${std.text.join(answers, "")} \${card.may_retry}"
}`,
  `priv fn sent_answers(request: PostRequest, status: i64, body: str) -> str {
    let state = InboxState {}
    InboxState.start_sending(mut state)
    let drafts = AnswerDrafts.parse(.Some(r##"{"a":{"text":"1"},"b":{"text":"2"},"z":{"text":"3"}}"##))
    let _ = InboxState.answered(mut state, mut drafts, status, body)
    let refused: Vec<str> = []
    for question in state.refused { if state.refusal(question) is .Some(text) { refused.push(text.clone()) } }
    "\${request.href} \${request.body} \${items([json(state.error), json(state.sent_here), json(refused), json(drafts.questions)])}"
}`,
]);
process.exit(0);
