# Agent chat

Part of the `eskais-ui` skill. A phone-first chat with an agent: the thread, its composer, what the agent does, what it asks to do, what it remembers and how to stop it. Every component takes its copy through `text` (and English-only accessible names through `labels`); none decides anything for the app.

## The composer while a reply arrives

```tsx
<Conversation
  label="Thread with the agent"
  composer={
    <ConversationComposer
      placement="bottom"
      status={status}
      onStop={() => api.stop(runId)}
      onSend={(text) => api.send(text)}
      value={draft}
      onValueChange={saveDraft}
      submitShortcut="auto"
      text={{ error: (error, action) => (action === "send" ? "Not sent. Your text is kept." : "Couldn't stop.") }}
    />
  }
>
  …
</Conversation>
```

- `status` is `ready`, `submitted`, `streaming` or `stopping`. While it isn't `ready` the field still takes text, nothing sends and nothing queues, and Send becomes Stop in the same element (focus stays). Escape never stops.
- Return a Promise from `onSend`: the field empties once it resolves, a rejection keeps the text and shows `text.error(error, "send")` under the field, announced. Text typed while it was pending stays.
- `value` and `onValueChange` hold the draft outside the composer: every change is reported, and again when the page hides or the composer unmounts. If `onSend` resolves after the composer left, clear your saved draft yourself.
- `submitShortcut="auto"`: Enter sends from a hardware keyboard and starts a line on a touch keyboard; Cmd/Ctrl+Enter always sends; Enter never sends while an input method composes.
- `placement="bottom"` pins the composer above the software keyboard, the home indicator and a `MobileNav`, like `MobileActionBar`. Give the page the height of the window and `pb-(--mobile-nav-offset)` when there is a `MobileNav`.

## Messages, activity and separators

- `ConversationMessage status` is `pending`, `streaming`, `complete`, `interrupted` or `failed` (`streaming` sets `aria-busy`). `statusText` is a line under it; `onRetry` with `labels={{ retry }}` offers Retry on an interrupted or failed message, busy until its Promise settles. An interrupted message keeps its partial text: don't clear it.
- Render the agent's text with `ConversationMarkdown markdown streaming`, never `MarkdownView`: images don't load, links show where they really go, only http(s) and mailto follow, raw HTML and wikilinks stay text, and while streaming nothing shown is taken back.
- `ConversationActivity kind="thinking" | "tool" state="running" | "done" | "failed" | "cancelled" title detail startedAt` is one row per step, with its details as children behind a disclosure. Keep the same element from start to end (same `key`): its start and its end are each announced once.
- `ConversationSeparator kind="date"` between days; `kind="connection" state="reconnecting" | "reconnected" | "offline"` with an optional `action` (Try now). Keep one connection separator and change its `state`; each change is announced once.

## Approving a tool call

```tsx
<ToolApproval
  request={{ id, revision, tool: { name, title }, risk: { tone, label, description }, argumentsJson, rows }}
  state={approval.state}
  expiresAt={approval.expiresAt}
  onApprove={({ id, revision }) => api.approve(id, revision)}
  onReject={({ id, revision }) => api.reject(id, revision)}
  text={…}
/>
```

- `argumentsJson` is shown byte for byte: pass the exact text that is signed, not `JSON.stringify` of a parsed object. `rows` are a readable summary above it, under `text.summary`, which should say it is one.
- `revision` is the server's digest. Send it back with the decision and refuse a decision whose revision isn't current: the component turns Approve off when anything it shows changes until the person presses Review again, but only the server can be sure.
- Presses in the half second after the request appears, moves or comes out from under a dialog are ignored. `state` comes from the server: after `onApprove` resolves, the buttons stay busy until it changes.
- Agents read it and can't decide it. `agentApproval="confirm"` lets them, with each decision waiting for their person (`approveAgentConfirm`, `rejectAgentConfirm`). There is no "always allow".
- `VisibleText text` (item `visible-text`) shows any other untrusted string the same way: hidden characters as `U+202E`.

## Memory

- `MemoryCard memory={{ id, text, status, paused, source, quote }}`: `status` (`proposed`, `unreviewed`, `reviewed`) and `paused` are separate. Pass only the callbacks you support; each one's `text` is required only then.
- `onForget(id, { deleteConversations })` runs after a confirmation whose switch is off by default; `text.forgetWarning` says what the agent's current work loses. There is no undo. Resolve to `{ related }` and render `MemoryForgetResult related title actions` where the card was: it takes focus.
- Agents can pause and reject; accept, edit, mark reviewed, resume and forget wait for a person.

## Stopping the agent

- `KillSwitch state onStop onResume text`: the first press calls `onStop`, with no confirmation, never twice at once. Resolve once the server has the order. A rejection, or a press offline, shows `text.status.unsent`, which must say the stop has not arrived; it is sent again when the network returns, only while the switch is mounted.
- It shows `stopped` only when your `state` says so. Resume asks first and agents can't reach it; agents can call `stop`.

## The list of conversations

- `ConversationList label conversations current onSelect onRename onDelete text now locale` (the `conversation-list` block): rows with title, time, running and unread, a menu per row to rename in place or delete after a confirmation. There is no swipe or long press: the menu works the same everywhere.
