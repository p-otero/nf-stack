const quantity = (value, quality = "measured", source) => ({ value, quality, ...(source === undefined ? {} : { source }) });
const none = quantity(null, "unknown");
export const usage = (cost, tokens = 1234, over = {}) => ({
  inputTokens: quantity(tokens), outputTokens: quantity(tokens * 3), cacheReadTokens: quantity(250_000), cacheWriteTokens: quantity(12), reasoningTokens: none,
  costUsd: cost === null ? none : quantity(cost), durationMs: quantity(754_000), ...over,
});
const agent = (model, effort, over = {}) => ({ provider: "pi", model, ...(effort ? { effort: { name: "thinking", value: effort } } : {}), ...over });

export const attempts = {
  plain: { id: "BX-014-A1", kind: "implementation", status: "succeeded", configured: agent("north/alpha-2", "high"), executed: agent("north/alpha-2", "high"), startedAt: "2026-05-05T06:00:00Z", endedAt: "2026-05-05T07:10:00Z", contextMode: "fresh", commits: ["9be07d2aa01", "17c0ffee"], usage: usage(1.234) },
  rerouted: {
    id: "BX-014-A2", kind: "integration", status: "active", configured: agent("north/alpha-2", "high"), executed: agent("north/alpha-2", "low", { environment: "office" }), startedAt: "2026-05-05T09:59:50Z", contextMode: "reuse", repairOf: "BX-014-A1",
    sourceThread: { id: "t-9", title: "First try" }, fallbacks: [{ agent: agent("south/beta"), reason: "limit" }, { agent: agent("east/gamma"), reason: "down" }], reason: "The previous one left the año out 😀",
    checks: [{ name: "bun test", result: "pass" }, { name: "lint", result: "fail", note: "2 errors" }, { name: "build", result: "not_run" }], thread: { id: "t-10", title: "Second", href: "http://127.0.0.1:9000/t-10" },
  },
  blocked: { id: "odd-id-B2", kind: "spike", status: "failed", configured: agent("m"), executed: agent("n"), startedAt: "2026-04-05T09:00:00Z", endedAt: "2026-04-06T09:00:00Z", contextMode: "fork", sourceThread: { id: "t-1" }, fallbacks: [{ agent: agent("x"), reason: "r" }], blocker: { kind: "usage_limit", summary: "Wait for the reset", retryAt: "2026-05-05T23:30:00Z" }, thread: { id: "t-2" }, usage: usage(null) },
  bare: { id: "A1", kind: "review", status: "unknown", configured: agent("m", undefined, { effort: { name: "effort", value: "max" } }), startedAt: "2026-05-05T10:00:10Z", contextMode: "compact", blocker: { kind: "decision", summary: "Which one?" }, repairOf: "BX-2-A10", checks: [], commits: [] },
};
const attachment = (id, attempt) => ({ id, ...(attempt ? { attempt } : {}), name: `${id}.png`, kind: "image", src: `/api/attachments/${id}`, alt: id });
export const task = (over = {}) => ({ id: "BX-014", title: "A task", status: "review", dependsOn: [], acceptance: [], attempts: [], updatedAt: "2026-05-05T09:00:00Z", ...over });
const criterion = (text, result, over = {}) => ({ text, result, ...over });
export const tasks = [
  task(),
  task({ attempts: [attempts.plain], acceptance: [criterion("a", "pass", { evidence: "seen" }), criterion("b", "fail"), criterion("c", "unverified")], acceptedFirstPass: true, uiChange: "small", awaitingApproval: true }),
  task({ attempts: [attempts.plain, attempts.rerouted], attachments: [attachment("one", "BX-014-A2"), attachment("two"), attachment("three", "BX-014-A1"), attachment("four", "BX-014-A2"), attachment("five", "gone-A9")], counts: { attempts: 4, repairs: 1, reviews: 2, humanInterventions: 0 }, acceptedFirstPass: false }),
  task({ attempts: [attempts.plain, attempts.blocked], attachments: [attachment("only", "BX-014-A1")], usage: usage(12.5, 2_400_000, { costUsd: quantity(12.5, "estimated", "price list") }) }),
  task({ attempts: [attempts.plain, { ...attempts.plain, id: "BX-014-A2", usage: usage(0.5) }], attachments: [attachment("old")], uiChange: "large" }),
  task({ attempts: [{ ...attempts.plain, usage: usage(0.02, 0, { costUsd: quantity(0.02, "derived") }) }], acceptance: [criterion("a", "pass", { staleSince: "BX-014-A3" }), criterion("b", "fail", { staleSince: "BX-014-A3", attempt: "BX-014-A1", evidence: "it broke" }), criterion("c", "unverified", { staleSince: "BX-014-A3" }), criterion("d", "pass", { attempt: "BX-014-A1" })] }),
  task({ attempts: [{ ...attempts.plain, usage: usage(0.02, 5, { cacheWriteTokens: none }) }] }),
];
