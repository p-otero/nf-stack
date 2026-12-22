# nf-meta: ask through the Inbox (patch for NF-137)

`skills/` was frozen while NF-137 was built, so the skill still tells the coordinator nothing about
`nf question`. These are the exact lines to add to `skills/nf-meta/SKILL.md` once the freeze lifts.
Nothing else in the skill changes.

## 1. In "Intake", after the line that starts `- **Question:** answer; no task.`

```md
- **You need the user's decision:** ask once with `nf question ask --title "<question>" --context - --option "<label>" --recommend <n> --why "<reason>" --blocks <KEY>` (context on stdin), name the key in one line and end the turn; never repeat a waiting question in later turns (`nf question list` shows them). A decision the user gives in chat: `nf question answered <Q> --text "<answer>"`. One you no longer need: `nf question withdraw <Q> --reason "<why>"`.
```

## 2. In "Board messages", after the paragraph about `<KEY> approved on the board`

```md
`N answers from the board.` lists `<title> (<Q>) → <answer>`, with `Note:` lines: act on each as the user's decision for the tasks it blocks, in the order given.
```

## Word budget

`nf-meta/SKILL.md` is at its budget in `packages/cli/test/skills.test.ts` (1290 words). The two
additions are 103 words; raise `"nf-meta/SKILL.md"` to 1393 in `WORD_BUDGETS` in the same change, or
shorten other lines by as much.

Every command and flag above exists in `nf help` (`question ask`, `question list`, `question answered`,
`question withdraw`; `--title`, `--context`, `--option`, `--recommend`, `--why`, `--blocks`, `--text`,
`--reason`), so the skills test's mention check passes once the lines are in.
