# Configuration

NF works without any of these files. `NF_HOME` is the folder that holds everything NF writes,
`~/.nf` by default.

## Files in `NF_HOME`

| Path | What it is |
| --- | --- |
| `nf.db` | The [store](tasks.md#store) |
| `policy.yaml` | The [routing policy](policy.md) of this machine |
| `policy.proposal.json` | The last proposal of `nf policy propose` |
| `projects/<prefix>.yaml` | [Project config](#project-config), one file per project |
| `config.yaml` | [Machine config](#machine-config) |
| `backups/` | Snapshots from `nf backup` and the copies made before a migration; [`nf clean`](tasks.md#cleaning-up) keeps the newest 5 and the newest pre-migration copy |
| `boards/` | Snapshots from `nf board`; [`nf clean`](tasks.md#cleaning-up) keeps the newest 10 per project |
| `serve/` | The [background board](board.md#in-the-background): its port, log and whether you stopped it |
| `artifacts/` | Screenshots, recordings and files attached to attempts; [`nf clean`](tasks.md#cleaning-up) removes those of tasks closed over 30 days ago |
| `openrouter-models.json` | The cached OpenRouter [prices](usage.md#prices) |
| `machine-id` | Names this machine in the store |

## Environment variables

| Variable | Default | Meaning |
| --- | --- | --- |
| `NF_HOME` | `~/.nf` | Where NF keeps its files |
| `NF_PROJECT` | the current Git checkout | The project a command acts on, like `--project` |
| `NF_BACKUP_KEEP` | `10` | How many backups to keep |
| `NF_OFFLINE` | unset | Any value skips the network and uses cached prices |
| `NF_T3_STATE` | `~/.t3/userdata/statev2.sqlite` | T3's state database, read-only |
| `NF_PI_SESSIONS` | `~/.pi/agent/sessions` | Pi's sessions, read-only |
| `NF_PRICES` | `~/.t3/userdata/usage-model-rates.json` | T3's cached LiteLLM rates, read-only |
| `NF_T3_CLI` | `T3CODE_CLI_PATH`, else `~/.t3/bin/t3` (`t3.cmd` on Windows) | The `t3` command the live board uses to [notify the coordinator](board.md#review-decisions) |
| `NF_DEBUG` | unset | Any value prints the full cause of an unexpected error |

## Project config

`$NF_HOME/projects/<prefix>.yaml` (for example `~/.nf/projects/NF.yaml`) is per-project, untracked,
optional and validated with Effect Schema:

```yaml
t3DeepLinks: true
defaultBranch: main
ui:
  themes: [light, dark]
  review:
    paths: ['packages/board/src/**', '!packages/board/src/components/ui/**']
    maxChangedLines: 150
    maxChangedFiles: 6
    newScreens: human
    themeOrTokens: human
stages:
  dev:
    branch: develop
  prod:
    branch: main
    label: Production
    tone: success
  release:
    tag: "v*"
```

Unknown keys and invalid values are rejected with the path of the problem.

### `defaultBranch`

Optional. Without it NF detects the branch from `origin/HEAD`, `main` or `master`.

### `t3DeepLinks`

`true` (the default) makes an attempt's thread link `t3code://threads/<environmentId>/<threadId>`,
using the attempt's environment and falling back to the project's coordinator environment. The thread
id is URL-encoded. `false` keeps the attempt's recorded thread link instead. T3's in-app browser asks
"Open this t3code link?" on every click; an external browser asks once per origin.

### `ui`

`ui.themes` lists the themes a `ui` task captures: `light` and/or `dark`, at most once each. Without it
the evidence needs a light and a dark screenshot. `--theme` refuses a theme the project does not
declare, and `nf task accept` requires one screenshot per declared theme.

`ui.review` decides who accepts a `ui` task's change ([how](ui-review.md#when-a-ui-change-needs-the-user)).
Without it every `ui` change needs the user.

- `paths` are globs matched against the changed paths in order, so a `!` glob removes what an earlier
  one matched. The default is `["**"]`.
- `maxChangedLines` (default 150) and `maxChangedFiles` (default 6) are the thresholds.
- `newScreens` and `themeOrTokens` name who decides those two kinds of change. `human` (the default)
  always needs the user's approval; `coordinator` leaves the change to the thresholds.

An empty `paths` list, a negative threshold and an unknown key are rejected.

### `stages`

The environments your code reaches, in the file's order. Each stage needs exactly one of `branch` or
`tag`. It may set a `label` (the id otherwise) and a `tone` (`neutral`, `info`, `success`, `warning`,
`destructive`). Stage ids are lowercase and may not reuse the built-in `branch`, `pr`, `merged` or
`none`. Both or neither selectors, duplicate selectors and empty values are rejected.

Without the file the stages are `branch`, `pr` and `merged`. With environments they become `branch`,
`pr` followed by the environments. [Attempts](attempts.md#branch-commits-and-pull-request) explains
how a task's stage is found.

## Machine config

`$NF_HOME/config.yaml` holds settings of this machine's store rather than of one project. It is
optional and validated with Effect Schema:

```yaml
sync:
  intervalMinutes: 10
serve:
  autoStart: true
```

An unknown key or an invalid value is rejected with the path of the problem. A running server reads
the file when it starts.

### `sync.intervalMinutes`

`sync.intervalMinutes` is how often `nf serve` [syncs telemetry](board.md#telemetry-sync) while it
runs. The default is 10. `0` turns the timer off; a finished attempt and the board's Refresh still
sync. Undelivered messages to coordinators have [their own timer](board.md#review-decisions).

### `serve.autoStart`

Whether the commands that write a coordinator's work start the board
[in the background](board.md#in-the-background) when it is not running. Without the key it is on for the
default home (`~/.nf`) and off when `NF_HOME` is set, so tests, CI and scratch homes never start a
server. `true` or `false` decides for that home either way. `false` does not stop a running server:
use `nf serve stop`.
