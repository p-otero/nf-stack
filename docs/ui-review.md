# UI review and design tasks

Two flags mark tasks that need a person's eyes: `ui` for a task that changes a screen, and the
`design` kind for a task whose result is a design.

## UI tasks

```sh
nf task add --title "Redesign the checkout" --goal "The total is always visible" --acceptance "The total stays visible at phone width" --ui
nf task set NF-019 --no-ui
```

A `ui` task waits for review with evidence. The flag shows as `[ui]` in task lists, as `ui: yes` in
`nf task show`, in `--json`, and as a `UI` label on the board card.

### Attach the evidence

A worker attaches a screenshot of every screen, state and component it changed (each dialog, tab,
empty and error state), once per project theme, so you can review all of it. Evidence belongs to the
attempt that produced it:

```sh
nf attempt attach NF-019-A1 --file light.png --kind screenshot --theme light --name checkout
nf attempt attach NF-019-A1 --file dark.png  --kind screenshot --theme dark  --name checkout
nf attempt attach NF-019-A1 --file flow.webm --kind recording --name checkout-flow
nf attempt detach NF-019-A1 checkout
nf attempt show NF-019-A1 --attachments
```

`nf attempt attach` copies the file into `$NF_HOME/artifacts/<project>/<task>/<attempt>/` under a
content-hashed name (an existing file is never overwritten), and records the row and an event. It
refuses more than 15 MB, a non-image `screenshot` and a non-video `recording`.

A `screenshot` needs a `--theme` that the project declares, and captures of the same `--name` pair up
across themes. The themes default to `light` and `dark`; [`ui.themes`](configuration.md#ui) replaces
them, so a project that only ships a light theme asks for one screenshot.

`nf attempt start` on a `ui` task prints the attach commands to stderr; stdout stays the
`<attempt key>  <client request id>` line.

`nf attempt detach` takes an attachment id or a name (every theme of that screen). It removes it from
the attempt, the board and `nf attempt show --attachments`, and records an `attachment_detached`
event. The file stays in `$NF_HOME/artifacts` unless you pass `--delete-file`.

After a repair, the task dialog opens on the repaired attempt's evidence and keeps the earlier
attempts grouped under a collapsed toggle.

### Accept

`nf task accept` on a `ui` task fails until its accepted (newest writing) attempt has at least one
screenshot per configured theme, and until the user approves it when the change is large. The error
names what is missing. Tasks without the flag accept as usual.

### Reject with a comment

```sh
nf task reject NF-019 --comment "the dialog overlaps the footer"
```

This sends a task in `review` back to `working`, records one `review_rejected` event as the user and
keeps the comment as its repair note (`decision_needed`), so the next attempt's brief starts from what
the reviewer saw. Any other status is refused, on the board too. The note goes away when the repair
reaches `review` or the task is accepted, and stays in the task's history; a `decision_needed` written
after the reject is kept. The repair also makes the earlier acceptance results
[stale](tasks.md#stale-results).

The live board offers the same two decisions on a `ui` task in review: Approve runs the acceptance
gate, and Reject asks for the comment in a dialog. The page refetches once the server records either,
and a refusal from the gate stays next to the buttons. A decision on a task that changed after the page
showed it [records nothing](board.md#review-decisions). A snapshot cannot write and shows the copyable
`nf task accept` and `nf task reject` commands instead.

## When a UI change needs the user

NF measures the change in each stretch of work the task delivered: the `git diff --numstat` from the
base [`nf review decide`](review-gate.md#which-commits-it-compares) uses for that stretch to its last
recorded commit (or its branch), limited to the UI paths of [`ui.review`](configuration.md#ui). An
integration stops the review range, but it does not approve a screen, so each earlier integration that
succeeded or recorded a commit is measured too, from its own base to its own last commit, and the most
demanding stretch decides. Measuring each one on its own keeps the commits main gained in between out,
and an attempt that failed, recorded nothing or ran in parallel does not hide what an integration took
in.

An integration can fail after its work reached the target, so record its commits even then. One that
failed and recorded none is not measured: its branch is the shared target, which does not say whether
it landed anything.

After a reopen, NF does not measure again what an earlier close approved. Only a done close that
checked the interface counts: one that closed the task before it was marked `ui` approved no screen.

NF classifies each stretch as `small` or `large`:

- `small`: within `maxChangedLines` and `maxChangedFiles`, with no new screen and no theme or token
  change. The coordinator accepts it without `--approved-by-user`, after checking the screenshots.
- `large`: a new route, page, screen, tab, dialog or modal component (an added `.tsx`, `.jsx`, `.vue`
  or `.svelte` file with one of those words in its path), a theme or design-token style, or a change
  past a threshold. `nf task accept` refuses with the reason and needs `--approved-by-user`.

The size is recorded as a `ui_change` event. It shows as `ui change: small (42 lines, 2 files)` in
`nf task show`, as `ui_change` in `--json`, and as the detail's `UI change:` line on the board.

Without `ui.review`, every `ui` task needs the user. A stretch NF cannot measure (no git, no recorded
base commit or commit, a diff git refuses) counts as large, so a missing measurement never accepts a
change silently. So does a change whose last recorded commit lies behind the attempt's branch tip or
another commit it recorded: the measurement names both commits instead of passing a stale range as
small.
`nf task show`, the board and the refusal of `nf task accept` name the attempt and what is missing.
Record the base commit and the commits of every integration and repair, so that a small change stays
with the coordinator. The board's Approve and `nf task accept --approved-by-user` stay the way a
person approves it.

## Design tasks

```sh
nf task add --title "Choose a checkout layout" --goal "One layout is picked before it is built" --acceptance "Three layouts cover the empty and full cart" --kind design
nf task accept NF-001 --approved-by-user
```

A design task's deliverable is accepted by a person, never by the agent that produced it. A plain
`nf task accept` refuses it. The board's Approve, or `nf task accept --approved-by-user`, accepts it
once every criterion that describes the deliverable passes.

`nf task set --kind design|implementation` changes the kind. It shows as `kind: design` in
`nf task show`, as `kind` in `--json`, as `[design]` in task lists and as a `Design` label on the board
card.

Keep one verifiable criterion about the deliverable; the approval itself is the board action. A
criterion that asks for a person's approval ("approved by the user", "explicit human approval") does
not block that approval: accepting records it as passing with the evidence `approved by the user`.
`nf task add` and `nf task set --acceptance/--add-acceptance` warn, without failing, when a criterion
matches, and suggest the design kind. Tasks without the kind accept as usual.
