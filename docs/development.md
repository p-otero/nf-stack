# Development

Set up a checkout as in [Getting started](getting-started.md#install-from-a-checkout).
[`AGENTS.md`](../AGENTS.md) holds the working rules, and [Architecture](architecture.md) the schema and
the Effect conventions.

## Repository layout

| Path | What it is |
| --- | --- |
| `skills/nf-meta`, `skills/nf-worker`, `skills/nf-review`, `skills/nf-direct`, `skills/nf-autoconfigure` | The coordination, direct-work and policy-setup skills |
| `packages/contracts` (`@nf/contracts`) | Effect Schemas for tasks, attempts, usage and board views |
| `packages/core` (`@nf/core`) | Effect services over the SQLite store, migrations, import, usage sync and stats, backup, skills linking |
| `packages/cli` (`@nf/cli`) | The `nf` command |
| `packages/board` (`@nf/board`) | The Eskais UI Agent Task Board and the prebuilt page `nf board` fills with a snapshot |
| `packages/nf` (`@p.otero/nf-stack`) | The published package: the CLI and `@nf/*` as one Node bundle, the prebuilt board and the `nf-*` skills, installed with `npm i -g` |
| `.agents/skills` | The installed board UI skills `eskais-ui`, `eskais-perf`, `eskais-mockup` and `ui-sdk`; [`AGENTS.md`](../AGENTS.md#agent-skills) holds the commands that refresh them after a re-pin |

## Commands

```sh
bun run verify
bun run fmt
bun run board:build
```

- `bun run verify` runs lint (oxlint and the Effect rules, see [Lint](lint.md)), the format check, the
  type check, the board's type check and the tests.
- `bun run fmt` formats.
- `bun run board:build` rebuilds the board bundle after changing `packages/board` or a view type.

Without linking the command, run the CLI from the checkout with
`node packages/cli/bin/nf.js <args>`.

Tests always use a temporary `NF_HOME`; the CLI smoke test executes `nf` with `node`. TypeScript is
limited to erasable syntax (no enums, namespaces or parameter properties) and `.ts` import extensions so
Node can strip types. `@nf/core` must not use Bun-only APIs.

YAML is read with `yaml` 2.9.1, pinned in `@nf/core`: it has no transitive dependencies, ships ESM
types, and covers the hand-edited flow mappings of the policy better than a subset parser would.

## The board page

`bun install` builds the bundle into `packages/board/dist/index.html` (gitignored) through
`bun run board:build`, which needs no network. `nf board` rebuilds it with the same script when it is
missing or older than `packages/board/src`, `components.json` or `package.json`, and fails with the
build's output instead of writing a snapshot of a stale bundle.

React, the board components, the compiled Tailwind stylesheet, the Geist font (base64 in the
`@font-face` rules) and the data JSON are inlined; `page-checks.mjs` fails the build on any `url()` that
is not a `data:` URI.

### Data

The NF → view mapping is `boardViews` in `packages/core/src/board/board-view.ts`. The embedded JSON
carries the `TelemetryView` for each grouping the tab offers (strategy, model and coordinator), computed
by `telemetryView` in `packages/core/src/usage/telemetry.ts`.

- `TaskView.attachments` has the shape the registry's `attachments` item takes
  (`{ id, attempt?, name, kind: "image" | "file", src, srcDark?, thumbnail?, thumbnailDark?, alt,
  href? }`). `attempt` is the attempt key that recorded it, a light and a dark screenshot of the same
  name on that attempt become one item with `src`/`srcDark`, and `href` always points at the full-size
  file.
- `TaskView.location` is the derived stage (`{ stage, href? }`) and `TaskView.links` the pull requests,
  branches and commits (`{ kind, href, label, state? }`), on GitHub when the remote is a GitHub one. The
  snapshot also carries the project's `stages` (`{ id, label, tone? }[]`). Both are derived by
  `code-location.ts`.

The page's data comes from TanStack Query (`@tanstack/react-query`, pinned to an exact version). A
snapshot boots it with the embedded payload as `initialData` and never refetches. `nf serve` answers the
same shape, and the page polls `["board", project]` every 5 s (`refetchInterval: 5000`, not in a
background tab). The project choice is kept in the URL with `history.replaceState`.

### Components

The components come from the public `p-otero/eskais-ui` registry pinned to the Eskais UI v0.5.0 tag
(`refs/tags/v0.5.0`) in `packages/board/components.json`. They are installed with shadcn: `theme`,
`theme-glass`, `theme-liquid`, `font-geist`, `floating`, `card`, `liveness-indicator`, `appearance`,
`agent-task-board`, `badge`, `chart`, `data-table`, `meter`, `stat`, `tabs`, `attachments`, `lightbox`,
`stage-track`, `list-item`, `textarea`, `radio-group`, `repository-select`, `commit-history`, `git-diff` and
`git-tree`.

The `shadcn` devDependency stays on the exact version that wrote them, and `@ui-sdk/*` on
`0.1.0-beta.25`, the exact beta the board was checked against. `bun run board:install` re-installs from
that shadcn and re-pins the betas. The component files are generated, so the repo formatter and linter
skip them.

The entry builds its look with the installed `createAppearance` (`src/board-appearance.ts`): glass or
liquid, the colour scheme and the density, each kept in `localStorage` (`nf-board.color-scheme`,
`nf-board.density`, `nf-board.theme`) and set from the Appearance menu. `bun run board:build` writes
`appearanceScript` for that appearance into the page's `<head>`, so a kept choice is on `<html>`
before the first paint.

The board uses the generated built-ins instead of patching or filling slots:

- `TaskView.attachments` renders through the registry's `attachments` strip (with its `lightbox`) in the
  detail and as a paperclip count on the card.
- `stages` with `TaskView.location` gives the card's `StagePill`, the detail's `StageTrack` and the
  toolbar's `StageFilter` with a count per stage. `filters.stage` is the board's own filter state, and
  `labels.filters.noStage` reads **No code**.
- `filterControls` leaves out the generated project picker, because NF renders its selector above the
  tabs.
- `view: "backlog"` is the board's own proposed and not-ready view, and `renderBacklogActions` adds the
  approve command to each row.

The only code NF owns in the board is the checked entry (`src/main.tsx`, `src/contract.ts`) and the NF
components around it in `src/components/nf`: the page with its views and filters, the approve command in
each backlog row, the review actions with their reject dialog, and the telemetry tab with its chart
files, `ShareBar` and `SampleSizeBadge`, whose thresholds live in
`src/components/nf/telemetry-config.ts`.

The provider and model-vendor marks are SVG data URIs from `src/components/nf/provider-logo.tsx`, copied
from T3 Code (MIT) and LobeHub Icons (MIT). The T3 app mark of the Open in T3 button sits in
`src/components/nf/t3-logo.tsx`. Each notice sits next to that data.

## Releasing

The published package is `packages/nf` (`@p.otero/nf-stack`); a `v*` tag publishes it from GitHub
Actions. Set the version's date in [`CHANGELOG.md`](../CHANGELOG.md), and bump
`packages/nf/package.json` and `packages/cli/package.json` to the same version (a test keeps them equal,
and `nf --version` reports the published one). Then tag and push, for example:

```sh
git commit -am "Release 0.1.1"
git tag v0.1.1
git push origin main v0.1.1
```

`release.yml` runs `bun run verify`, refuses a tag that does not name the package version, builds and
publishes with `--provenance --access public`.

The first release authenticated with an `NPM_TOKEN` repository secret (passed to npm as `_authToken`).
Now that the package exists on npm, it can be configured as a trusted publisher for this repository's
`release.yml` and the secret deleted: the workflow then publishes through the OIDC token with no secret
at all.

`packages/nf/scripts/build.mjs` copies the root `README.md` into the package, and npm shows that copy.
npm does not serve the repository's other files, so links and images in the README must be absolute.

`bun run package:clean-install` packs the tarball, installs it into a temporary prefix and runs it with a
temporary home, without touching your own.

## License

NF-Stack is MIT licensed (see [`LICENSE`](../LICENSE)). The repository and the npm package redistribute
third-party work: the board's bundled libraries and fonts, the CLI's bundle and the vendored `ui-sdk`
skill. Their licenses and copyright lines are in
[`THIRD-PARTY-NOTICES.md`](../THIRD-PARTY-NOTICES.md), which ships in the package.
