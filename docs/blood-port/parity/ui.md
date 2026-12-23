# Inventario de paridad: UI web del tablero de `nf` (port 1:1 a Blood/WASM)

Convenciones:
- Rutas relativas a `packages/board/src`. `ui/` = `components/ui/`, `nf/` = `components/nf/`, `lib/` = `lib/`.
- Fuente = `fichero:línea`. Las cadenas de UI van literales, en inglés, porque el producto las muestra así.
- **[NF no lo usa]** = código alcanzable por import cuya prop NF nunca pasa. Se puede omitir sin perder nada visible.
- **[ui-sdk]** = comportamiento que vive en `@ui-sdk/*`, no en el repo; inferido de `.agents/skills/ui-sdk` y del uso, no leído en su código (no hay `node_modules`).
- Versiones: React 19.3.1, `@ui-sdk/core` y `@ui-sdk/react` 0.1.0-beta.25, Tailwind 4.3.5, react-query 5.107.1, recharts 3.10.1, lucide-react 1.68.0, `@fast-link/core` 0.0.2, lezer (common 1.5.5, highlight 1.2.5, css 1.3.9, html 1.3.13, javascript 1.5.6, json 1.0.3, markdown 1.8.1), cva 0.7.1, clsx 2.1.1, tailwind-merge 3.7.0, Geist y Geist Mono 5.3.0.

## 1. Mapa de módulos alcanzables

Desde `main.tsx`: **289 ficheros y 36.513 líneas en ejecución**, más 3 ficheros solo de tipos (236 líneas), `index.css` (2.347) e `index.html` (17). Todas las cifras son `wc -l`.

### NF (código propio)

- [ ] **Arranque y datos** (3 ficheros, 441 líneas): `main.tsx` 33, `board-data.ts` 389, `board-appearance.ts` 19
- [ ] **Marco de página** (8 ficheros, 507 líneas): `components/nf/board-page.tsx` 86, `components/nf/board-views.tsx` 161, `components/nf/board-loading.tsx` 24, `components/nf/board-error.tsx` 27, `components/nf/project-select.tsx` 55, `components/nf/appearance-menu.tsx` 104, `components/nf/color-scheme-provider.tsx` 30, `components/nf/color-scheme.tsx` 20
- [ ] **Título del documento** (1 ficheros, 10 líneas): `components/nf/hooks/use-document-title.ts` 10
- [ ] **Tablero, tarjetas y revisión** (15 ficheros, 1217 líneas): `components/nf/task-board.tsx` 224, `components/nf/board-stages.ts` 16, `components/nf/stale-acceptance.ts` 29, `components/nf/approve-command.tsx` 8, `components/nf/copy-command.tsx` 73, `components/nf/review-actions.tsx` 105, `components/nf/reject-dialog.tsx` 110, `components/nf/task-changed-dialog.tsx` 76, `components/nf/use-review-desk.tsx` 79, `components/nf/use-reject-drafts.ts` 44, `components/nf/task-notice.tsx` 139, `components/nf/notice-wording.ts` 49, `components/nf/provider-logo.tsx` 200, `components/nf/agent-logos.ts` 27, `components/nf/t3-logo.tsx` 38
- [ ] **Detalle de tarea y su git** (13 ficheros, 1141 líneas): `components/nf/task-detail-dialog.tsx` 70, `components/nf/task-stats-strip.tsx` 81, `components/nf/task-evidence.tsx` 127, `components/nf/task-git-data.ts` 167, `components/nf/task-git-line.tsx` 112, `components/nf/task-git-state.ts` 136, `components/nf/task-change-list.tsx` 129, `components/nf/task-changes-body.tsx` 54, `components/nf/task-changes-diff.tsx` 96, `components/nf/task-changes-section.tsx` 100, `components/nf/branch-badges.tsx` 22, `components/nf/patch-totals.tsx` 13, `components/nf/truncation-notice.tsx` 34
- [ ] **Telemetría** (13 ficheros, 1226 líneas): `components/nf/telemetry-tab.tsx` 317, `components/nf/telemetry-sync.tsx` 90, `components/nf/telemetry-config.ts` 21, `components/nf/telemetry-context-costs.tsx` 64, `components/nf/telemetry-format.ts` 83, `components/nf/telemetry-rows.ts` 9, `components/nf/cache-chart.tsx` 118, `components/nf/cost-first-pass-chart.tsx` 196, `components/nf/cost-to-acceptance-chart.tsx` 126, `components/nf/daily-cost-chart.tsx` 93, `components/nf/group-switch.tsx` 34, `components/nf/sample-size-badge.tsx` 33, `components/nf/share-bar.tsx` 42
- [ ] **Inbox** (8 ficheros, 970 líneas): `components/nf/inbox/inbox-tab.tsx` 232, `components/nf/inbox/inbox-model.ts` 165, `components/nf/inbox/inbox-history.tsx` 97, `components/nf/inbox/coordinator-column.tsx` 75, `components/nf/inbox/question-card.tsx` 204, `components/nf/inbox/sent-card.tsx` 105, `components/nf/inbox/closed-card.tsx` 34, `components/nf/inbox/use-drafts.ts` 58
- [ ] **Pestaña Git** (19 ficheros, 1702 líneas): `components/nf/git/git-tab.tsx` 394, `components/nf/git/git-tab-frame.tsx` 42, `components/nf/git/git-model.ts` 205, `components/nf/git/git-client.ts` 134, `components/nf/git/git-commit-view.tsx` 167, `components/nf/git/commit-pane.tsx` 93, `components/nf/git/worktree-pane.tsx` 86, `components/nf/git/diff-pane.tsx` 89, `components/nf/git/diff-files.ts` 44, `components/nf/git/patch-set.ts` 46, `components/nf/git/checkout-status.tsx` 50, `components/nf/git/worktree-select.tsx` 88, `components/nf/git/pick-project.tsx` 17, `components/nf/git/git-loading.tsx` 17, `components/nf/git/git-read-error.tsx` 36, `components/nf/git/git-history-skeleton.tsx` 72, `components/nf/git/git-pane-skeleton.tsx` 90, `components/nf/git/git-tab-skeleton.tsx` 25, `components/nf/git/git-worktree-picker-skeleton.tsx` 7
- [ ] **Hooks de Git** (5 ficheros, 192 líneas): `components/nf/git/hooks/use-git-location.ts` 37, `components/nf/git/hooks/use-git-tab.ts` 126, `components/nf/git/hooks/use-media-query.ts` 14, `components/nf/git/hooks/use-narrow.ts` 8, `components/nf/git/hooks/use-wide.ts` 7

### UI (Eskais copiado) y lib

- [ ] **Tablero de tareas** (15 ficheros, 1931 líneas): `components/ui/agent-task-board.tsx` 313, `components/ui/agent-task-board-primitive.ts` 237, `components/ui/agent-task-board-root.tsx` 17, `components/ui/agent-task-board-toolbar.tsx` 200, `components/ui/agent-task-board-summary.tsx` 56, `components/ui/agent-task-board-columns.tsx` 227, `components/ui/agent-task-board-table.tsx` 184, `components/ui/agent-task-board-backlog.tsx` 153, `components/ui/agent-task-board-empty.tsx` 27, `components/ui/agent-task-board-detail.tsx` 89, `components/ui/agent-task-labels.ts` 79, `components/ui/agent-task-moves-primitive.ts` 91, `components/ui/agent-task-proposals-primitive.ts` 113, `components/ui/proposal-actions.tsx` 91, `components/ui/use-board-focus.ts` 54
- [ ] **Columnas, foco 2D y arrastre** (7 ficheros, 1056 líneas): `components/ui/board.tsx` 121, `components/ui/board-column.tsx` 295, `components/ui/board-navigation.tsx` 63, `components/ui/board-navigation-primitive.ts` 128, `components/ui/board-transfer.tsx` 123, `components/ui/board-transfer-primitive.ts` 258, `components/ui/use-flip.ts` 68
- [ ] **Tarjeta** (16 ficheros, 1758 líneas): `components/ui/task-card.tsx` 218, `components/ui/task-card-chips.tsx` 197, `components/ui/task-card-parts.tsx` 44, `components/ui/use-card-tab-stops.ts` 48, `components/ui/use-card-title.ts` 16, `components/ui/task-status.tsx` 173, `components/ui/task-status-icon.tsx` 95, `components/ui/task-location.tsx` 33, `components/ui/stage-track.tsx` 199, `components/ui/stage-filter.tsx` 84, `components/ui/dependency-chips.tsx` 100, `components/ui/task-links.tsx` 131, `components/ui/liveness-indicator.tsx` 91, `components/ui/agent-avatar.tsx` 114, `components/ui/avatar.tsx` 54, `components/ui/agent-badge.tsx` 161
- [ ] **Detalle, intentos y consumo** (15 ficheros, 2260 líneas): `components/ui/task-detail-content.tsx` 145, `components/ui/task-detail-dialog.tsx` 168, `components/ui/task-detail-panel.tsx` 131, `components/ui/task-detail-parts.tsx` 99, `components/ui/task-detail-sections.tsx` 366, `components/ui/attempt-timeline.tsx` 104, `components/ui/attempt-event.tsx` 193, `components/ui/attempt-details.tsx` 216, `components/ui/attempt-timeline-labels.ts` 130, `components/ui/acceptance-list.tsx` 242, `components/ui/usage.tsx` 231, `components/ui/usage-grid.tsx` 89, `components/ui/quantity-value.tsx` 33, `components/ui/relative-time.tsx` 60, `components/ui/use-now.ts` 53
- [ ] **Adjuntos y visor** (6 ficheros, 845 líneas): `components/ui/attachments.tsx` 179, `components/ui/attachments-primitive.ts` 65, `components/ui/attachment-thumb.tsx` 198, `components/ui/lightbox.tsx` 271, `components/ui/lightbox-primitive.ts` 84, `components/ui/themed-image.tsx` 48
- [ ] **Diálogos y flotantes** (11 ficheros, 1604 líneas): `components/ui/dialog.tsx` 349, `components/ui/dialog-window.tsx` 168, `components/ui/dialog-window-primitive.ts` 84, `components/ui/use-dialog-focus.ts` 100, `components/ui/use-dialog-viewport.ts` 110, `components/ui/confirm-dialog.tsx` 227, `components/ui/drawer.tsx` 149, `components/ui/popover.tsx` 160, `components/ui/tooltip.tsx` 140, `components/ui/floating.tsx` 64, `components/ui/collapsible.tsx` 53
- [ ] **Controles** (26 ficheros, 2732 líneas): `components/ui/button.tsx` 195, `components/ui/button-variants.ts` 38, `components/ui/link.tsx` 142, `components/ui/link-primitive.ts` 52, `components/ui/fast-link.tsx` 29, `components/ui/use-fast-link.ts` 125, `components/ui/use-link-intent.ts` 41, `components/ui/toggle.tsx` 71, `components/ui/toggle-group.tsx` 31, `components/ui/segmented-control.tsx` 91, `components/ui/tabs.tsx` 115, `components/ui/tabs-scroll.tsx` 201, `components/ui/select.tsx` 274, `components/ui/field.tsx` 245, `components/ui/label.tsx` 20, `components/ui/input.tsx` 214, `components/ui/textarea.tsx` 24, `components/ui/checkbox.tsx` 44, `components/ui/radio-group.tsx` 39, `components/ui/search-field.tsx` 70, `components/ui/search-field-primitive.ts` 57, `components/ui/pagination.tsx` 163, `components/ui/shortcuts.tsx` 131, `components/ui/shortcuts-registry.ts` 216, `components/ui/use-shortcut.ts` 76, `components/ui/kbd.tsx` 28
- [ ] **Presentación** (14 ficheros, 1046 líneas): `components/ui/alert.tsx` 104, `components/ui/badge.tsx` 53, `components/ui/card.tsx` 121, `components/ui/empty.tsx` 89, `components/ui/skeleton.tsx` 40, `components/ui/spinner.tsx` 61, `components/ui/status-pill.tsx` 136, `components/ui/stat.tsx` 136, `components/ui/stat-delta.tsx` 121, `components/ui/git-chip.tsx` 58, `components/ui/appearance.tsx` 64, `components/ui/use-appearance.ts` 10, `components/ui/use-instance-state.ts` 11, `components/ui/use-media-query.ts` 42
- [ ] **Área de scroll** (8 ficheros, 1664 líneas): `components/ui/scroll-area.tsx` 112, `components/ui/scroll-area-primitive.ts` 326, `components/ui/scroll-area-view.ts` 433, `components/ui/scroll-area-model.ts` 265, `components/ui/scroll-area-pointer.ts` 186, `components/ui/scroll-area-resize.ts` 143, `components/ui/scroll-area-tab-stop.ts` 117, `components/ui/scroll-area-layers.ts` 82
- [ ] **Lista** (20 ficheros, 2708 líneas): `components/ui/list.tsx` 402, `components/ui/list-context.ts` 48, `components/ui/list-grid.tsx` 60, `components/ui/list-grid-primitive.ts` 242, `components/ui/list-group.tsx` 76, `components/ui/list-item.tsx` 386, `components/ui/list-primitive.ts` 54, `components/ui/list-row-action-primitive.ts` 74, `components/ui/list-row-actions.tsx` 288, `components/ui/list-rows.ts` 69, `components/ui/list-sortable.tsx` 75, `components/ui/use-list-item.ts` 55, `components/ui/use-list-row-actions.tsx` 52, `components/ui/sortable.tsx` 137, `components/ui/sortable-labels.ts` 41, `components/ui/sortable-primitive.ts` 310, `components/ui/row-navigation.tsx` 36, `components/ui/row-navigation-primitive.ts` 133, `components/ui/cell-navigation.tsx` 65, `components/ui/cell-navigation-primitive.ts` 105
- [ ] **Virtualización y buscar en página** (4 ficheros, 683 líneas): `components/ui/use-virtual-rows.ts` 407, `components/ui/virtual-rows.tsx` 13, `components/ui/use-findable-rows.ts` 147, `components/ui/use-trail-rows.ts` 116
- [ ] **Historia de commits** (11 ficheros, 2177 líneas): `components/ui/commit-history.tsx` 461, `components/ui/commit-history-header.tsx` 110, `components/ui/commit-history-labels.ts` 81, `components/ui/commit-history-primitive.ts` 311, `components/ui/commit-history-row.tsx` 427, `components/ui/commit-history-rows.tsx` 117, `components/ui/commit-graph-cell.tsx` 182, `components/ui/commit-working-tree-row.tsx` 81, `components/ui/use-commit-history.ts` 123, `components/ui/commit-branch-select.tsx` 115, `components/ui/repository-select.tsx` 169
- [ ] **Diff y árbol** (18 ficheros, 3499 líneas): `components/ui/git-diff.tsx` 223, `components/ui/git-diff-tree.tsx` 188, `components/ui/use-git-diff.ts` 26, `components/ui/git-tree.tsx` 345, `components/ui/git-tree-primitive.ts` 91, `components/ui/diff-stat.tsx` 102, `components/ui/diff-labels.ts` 113, `components/ui/diff-file-header.tsx` 158, `components/ui/diff-syntax.ts` 183, `components/ui/code-highlight.ts` 240, `components/ui/diff-view.tsx` 264, `components/ui/diff-view-document.ts` 367, `components/ui/diff-view-metrics.ts` 46, `components/ui/diff-view-model.ts` 300, `components/ui/diff-view-primitive.ts` 306, `components/ui/diff-view-rows.tsx` 362, `components/ui/diff-view-scroller.ts` 83, `components/ui/diff-view-selection.ts` 102
- [ ] **Tablas de datos** (6 ficheros, 1122 líneas): `components/ui/table.tsx` 127, `components/ui/data-table.tsx` 310, `components/ui/data-table-parts.tsx` 266, `components/ui/data-table-press.ts` 45, `components/ui/data-table-primitive.ts` 173, `components/ui/data-table-row.tsx` 201
- [ ] **Gráficas** (5 ficheros, 372 líneas): `components/ui/chart.tsx` 77, `components/ui/chart-context.ts` 15, `components/ui/chart-data-table.tsx` 88, `components/ui/chart-legend.tsx` 60, `components/ui/chart-tooltip.tsx` 132
- [ ] **lib: tablero** (7 ficheros, 1304 líneas): `lib/agent-task-board-model.ts` 277, `lib/agent-task-board-labels.ts` 507, `lib/agent-task-types.ts` 154, `lib/quantity.ts` 63, `lib/time.ts` 222, `lib/tone.ts` 15, `lib/locale.ts` 66
- [ ] **lib: git y diff** (9 ficheros, 1687 líneas): `lib/commit-branches.ts` 157, `lib/commit-graph.ts` 234, `lib/commit-lanes.ts` 217, `lib/commit-message.ts` 123, `lib/git-status.ts` 47, `lib/diff-patch.ts` 239, `lib/diff-sequence.ts` 257, `lib/diff-lines.ts` 309, `lib/diff-intraline.ts` 104
- [ ] **lib: resto** (6 ficheros, 659 líneas): `lib/action-refusal.ts` 138, `lib/appearance-state.ts` 200, `lib/chart-config.ts` 74, `lib/data-table-model.ts` 93, `lib/narrow.ts` 83, `lib/utils.ts` 71

### Solo tipos, recursos y muertos

- [ ] Solo tipos (236 líneas): `components/ui/agent-task-board-props.ts` 116, `lib/diff-types.ts` 101, `contract.ts` 19 (`Writable<T>` y reexport de `@nf/contracts`)
- [ ] Recursos: `index.css` 2.347 (se reutiliza ya compilada), `index.html` 17
- **Muertos** (no portar; 8 ficheros, 961 líneas): `components/ui/button-link.tsx` 30, `code-block-primitive.ts` 62, `code-block.tsx` 259, `code-tabs.tsx` 78, `meter.tsx` 156, `progress.tsx` 99, `time-left.tsx` 131, `lib/diff-async.ts` 146
- No es muerto pero tampoco se empaqueta: `components/nf/git/git-model.test.ts` 391 (test junto al código)

### Alcanzable por import pero NF nunca lo activa (candidatos a no portar)

- [ ] Panel lateral y cajón de detalle: `AgentTaskBoard` recibe `selected={null}` siempre (`nf/task-board.tsx:195`), así que su `TaskDetailPanel`/`TaskDetailDialog` interno jamás abre; NF monta su propio diálogo (`nf/task-board.tsx:200`). `ui/task-detail-panel.tsx`, `ui/drawer.tsx` y la rama `side`/`drawer` de `ui/agent-task-board-detail.tsx:66`, `ui/task-detail-dialog.tsx:43` quedan sin uso
- [ ] Arrastrar tarjetas entre columnas: falta `onMoveTask` (`nf/task-board.tsx:173-200`), así que `movable` es falso (`ui/agent-task-board-columns.tsx:162`) → sin uso `ui/board-transfer*.ts(x)`, `ui/use-flip.ts`, `ui/agent-task-moves-primitive.ts` (solo pinta un `div` vacío sr-only)
- [ ] Botones Approve/Reject de propuestas del kit: faltan `onApproveProposal`/`onRejectProposal`, `ProposalActions` devuelve `null` (`ui/proposal-actions.tsx:37`); con él, `ui/confirm-dialog.tsx` completo (único llamante)
- [ ] `ui/sortable*.ts(x)` y `ui/list-sortable.tsx`: `List` sin `onReorder` en NF
- [ ] Traducciones `*Es` de todos los módulos de etiquetas (`ui/agent-task-labels.ts:37`, `ui/attempt-timeline-labels.ts:81`, `ui/usage.tsx:56`, `ui/task-status.tsx:28`, …): el tablero va fijo en `locale="en"` (`nf/task-board.tsx:180`)
- [ ] `ContextModePill`, `UsageStat`, `LivenessIndicator` (el componente; sus etiquetas y tonos sí se usan), `ContextMode*` (`ui/task-status.tsx:125`, `ui/usage.tsx:141`, `ui/liveness-indicator.tsx:53`)
- [ ] Capa de agente de ui-sdk (`agent: { actions }`, `definePrimitive`, `data-agent-*`, `lib/action-refusal.ts`): NF no llama a `createAgent` en ningún sitio; los `throw RangeError/TypeError` de las acciones son inalcanzables para personas
- [ ] Partes de `List` sin uso en NF: `rowActions` (`ui/list-row-actions*.ts(x)`, `ui/list-grid*.ts(x)`, `ui/cell-navigation*`), `checked`/checkbox, `sortable`, `titleEditor`, `control` (`ui/list-item.tsx:114-147`)
- [ ] `Input sensitive` y PasswordInput con sus iconos Eye/EyeOff (`ui/input.tsx:65`); etiquetas flotantes `labelPlacement="in|on"` de Field (`ui/field.tsx:69-104`); `shortcut` de Button y todo `ui/shortcuts*.ts(x)`, `ui/use-shortcut.ts`, `ui/kbd.tsx` (ningún componente NF pasa `shortcut`); `ui/use-link-intent.ts` (nadie pasa `onIntent`)

- [ ] Vista por ramas de la historia: NF no pasa `view="branches"`, `focusedBranch`, `findable`, `maxLanes`, `focusMode` ni `onOpenCommit` (`nf/git/git-tab.tsx:325-359`) → sin uso `ui/commit-branch-select.tsx`, `lib/commit-branches.ts`, `useFocusHead` (`ui/use-commit-history.ts:82`), `BranchPill` (`ui/commit-history-row.tsx:25`); `createCommitFinder` (`lib/commit-message.ts:94`) solo sirve a la capa de agente
- [ ] Comparar textos: NF solo entrega parches, nunca `oldText`/`newText` → sin uso `diffText`, `slide`, histograma y `toFileDiff` (`lib/diff-lines.ts:45-306`, `lib/diff-sequence.ts:180-241`); de `diff-sequence` solo hace falta Myers, para el resaltado intralínea
- [ ] Huecos expandibles del diff ("Expand {n} lines"): exigen el texto completo (`ui/diff-view-model.ts:72-73`), así que en NF la fila de hueco solo enseña la cabecera `@@`
- [ ] `DataTable`: NF pasa solo filas, columnas, etiquetas y `defaultSort` (`nf/telemetry-tab.tsx:304-311`) → sin uso selección, paginación (`ui/pagination.tsx`), totales, orden secundario, modo manual, carga, `onRowOpen`, navegación por celdas
- [ ] `ChartLegend`/`ChartLegendContent` (`ui/chart-legend.tsx`) y `StatDelta` (`ui/stat-delta.tsx`): nadie los monta; `stickToEnd`/`ScrollAreaScrollToEnd` del área de scroll (`ui/scroll-area-primitive.ts:301`); `activateOnPress` de Tabs y SegmentedControl (`ui/tabs.tsx:26`, `ui/segmented-control.tsx:23`); `highlight()` y el resaltado de shell (`ui/code-highlight.ts:165-240`), que solo llama el `CodeBlock` muerto

## 2. Pantallas y estados

### 2.1 Página, arranque y marco

- [ ] `<html lang="en">`, título "NF board", icono `data:,`, marcadores `<!-- nf-board-style -->`, `<!-- nf-board-appearance -->`, `<!-- nf-board-data -->`, `<!-- nf-board-script -->`, `<div id="root">`, `noscript` "The NF board needs JavaScript." (`index.html:1-17`)
- [ ] La página es un único HTML sin red: CSS, fuentes (`data:` woff2) y JS en línea; `page-checks.mjs` prohíbe scripts/hojas externas, `url()` que no sea `data:`, **y cualquier unidad `vh`/`dvh`/`h-screen` incluso dentro del JS** (`scripts/build.mjs`, `scripts/page-checks.mjs`). El cargador y el `.wasm` tendrán que ir incrustados o relajar esa regla
- [ ] Script de apariencia en `<head>` antes del primer pintado (`scripts/build.mjs`, `lib/appearance-state.ts`)
- [ ] Lee `#board-data` (JSON de la instantánea) y `#board-source` (`{kind:"live",api,actions,token}`); si falta algo lanza "nf board: the page is missing its board data or root element." (`main.tsx:11-15`); live gana a la instantánea (`board-data.ts:141`)
- [ ] Contenedor `<main class="flex flex-col gap-inset-surface bg-background p-inset-surface text-foreground">` (`main.tsx:26`)
- [ ] Dos modos: **live** (API, sondeo, acciones) e **instantánea** (sin red, "ahora" = `generatedAt`) (`nf/board-page.tsx:39-86`)
- [ ] Validación del sobre del tablero, con error "the board API answered with an unexpected shape" (`board-data.ts:50-96,163`)
- [ ] Error HTTP: `error` del servidor o "the board API answered {status}" (`board-data.ts:163`)
- [ ] Carga: `aria-busy`, sr-only "Loading the board…", esqueletos, 3 columnas desde `md` (48rem) (`nf/board-loading.tsx:1-24`)
- [ ] Error: `Empty` con `role=alert` "The board could not load", mensaje, botón "Retry" (`nf/board-error.tsx:1-27`). Con datos ya cargados, un fallo de sondeo no quita el tablero (react-query conserva `data`) (`nf/board-page.tsx:39-70`)
- [ ] Cambiar de proyecto = clave nueva → vuelve a `BoardLoading` hasta que llega (`nf/board-page.tsx:39-46`)
- [ ] Pestañas "Tasks", "Inbox", "Telemetry", "Git" con `aria-label="Board views"`; Git solo en live (`nf/board-views.tsx:58,70-111`)
- [ ] Contador en Inbox: insignia con `aria-label="{n} waiting"` si hay preguntas abiertas (`nf/board-views.tsx:88`)
- [ ] Título del documento "NF board" o "({n}) NF board" (`nf/board-views.tsx:68`, `nf/hooks/use-document-title.ts`)
- [ ] Live: selector de proyecto y botón de apariencia en la misma fila; instantánea: solo apariencia, al final de la fila de pestañas (`nf/board-views.tsx:99-111`)
- [ ] Selector "Project" con "All projects" + "{prefix} · {name}", `min-w-52 max-w-72` (`nf/project-select.tsx:1-55`)
- [ ] Sub-vista y filtros del tablero son estado de `BoardViews` (no URL): sobreviven al cambio de pestaña, no a la recarga (`nf/board-views.tsx`)
- [ ] El panel de una pestaña inactiva no se mantiene montado salvo `keepMounted` **[ui-sdk]** (`ui/tabs.tsx:102`)

### 2.2 Tasks: barra de herramientas y resumen

- [ ] Región `role=region` `aria-label="Agent tasks"`, `data-mode`, `data-view`, `data-selected`, contenedor `@container/agent-task-board` (`ui/agent-task-board.tsx:210-245`, `ui/agent-task-board-primitive.ts:216`)
- [ ] `data-board-density="auto"`: a 75rem de contenedor o menos usa forma compacta por CSS (`ui/agent-task-board.tsx:247`, `ui/agent-task-board-props.ts:97`)
- [ ] Instantánea: "Snapshot · {fecha media + hora corta}" con icono de reloj y `<time dateTime>` (`ui/agent-task-board-toolbar.tsx:121-131`); en live no aparece (`:277` de `ui/agent-task-board.tsx`)
- [ ] Segmentado "View": "Board", "Table", "Backlog" (`ui/agent-task-board-toolbar.tsx:132-142`)
- [ ] `fieldset aria-label="Filters"`: búsqueda "Search tasks" (placeholder "Search by ID, title or goal", limpiar "Clear search"), selects "Profile" ("Any profile") y "Model" ("Any model") que solo salen si hay opciones; sin filtro de proyecto porque NF lo excluye (`ui/agent-task-board-toolbar.tsx:146-166`, `nf/task-board.tsx:34`)
- [ ] "Clear filters" (ghost) solo con filtros activos; limpia solo los controles mostrados (`ui/agent-task-board-toolbar.tsx:167-173`)
- [ ] Filtro de etapa: `ToggleGroup` múltiple `aria-label="Stage"`, un toggle por etapa con punto de color y número; "No code" (`NO_STAGE = "__none__"`) con punto hueco si alguna tarea no tiene `location`; los números se cuentan con los demás filtros aplicados pero sin el de etapa (`ui/stage-filter.tsx:32-79`, `ui/agent-task-board.tsx:88-95`, `nf/task-board.tsx:25`)
- [ ] Resumen (`StatGroup aria-label="Summary"`): "Tasks", "Accepted first pass" ("{a} of {r}"), "Estimated cost", "Awaiting a decision"; se calcula sobre las tareas filtradas (`ui/agent-task-board-summary.tsx:16-48`)
- [ ] Vacío: "No tasks yet." o, si hay tareas pero ninguna pasa, "No tasks match these filters." + "Clear filters" (`ui/agent-task-board-empty.tsx:12-23`)

### 2.3 Tasks: vista Board

- [ ] Columnas en orden: To do, Working, Review, Blocked, Done; Proposed oculta por NF y Cancelled oculta por defecto (`nf/task-board.tsx:37`, `lib/agent-task-board-model.ts`, `lib/agent-task-board-labels.ts:172`)
- [ ] La fila de columnas es un `ScrollArea type="auto"` horizontal: `section` con nombre "Board" → `ul` → `li data-slot="board-column"` (`ui/board.tsx:90-105`, `ui/board-column.tsx:229`)
- [ ] Columna: borde superior y lavado con el tono (`--column-tone`), punto, `h3`, insignia de cuenta, botón plegar que solo se ve con hover o foco dentro de la cabecera (`ui/board-column.tsx:148-190,223`)
- [ ] Tonos: proposed/todo/cancelled neutral, working info, review warning, blocked destructive, done success (`ui/task-status-icon.tsx:8`)
- [ ] Plegar: "Collapse {título}"/"Expand {título}", tooltips "Collapse column"/"Expand column"; plegada pone el título en vertical y esconde el panel; el estado no se guarda (`ui/board-column.tsx:43-47,176-188`, `nf/task-board.tsx:140`)
- [ ] Cada columna tiene su propio scroll vertical con tope `--board-column-max-height` (`ui/board-column.tsx:203-220`)
- [ ] Columna vacía: "Nothing here." (`ui/agent-task-board-columns.tsx:143`)
- [ ] "To do" se parte en grupos "Ready" y "Waiting on dependencies" con `h4` y cuenta; un grupo vacío no se pinta (`ui/agent-task-board-columns.tsx:116-127`, `ui/board-column.tsx:272-290`)
- [ ] Tarjeta, fila 1: id en mono, icono de pull request (enlace, nombre "Open pull request {label}", tooltip = label), avatar del agente (imagen con nombre completo) o silueta discontinua si no hay intento (`ui/task-card.tsx:120-150`)
- [ ] Tarjeta, fila 2: icono de estado con nombre + título (2 líneas máx.) que cubre toda la tarjeta con `::after`; nombre "Open {id} {title}" (`ui/task-card.tsx:151-171`)
- [ ] `data-differs` en el avatar si el agente ejecutado no es el configurado; el título añade "— requested …" (`ui/task-card.tsx:144`, `ui/agent-badge.tsx:54`)
- [ ] Tarjeta, chips en orden: pastilla de etapa (enlace si hay `href`), señales (latido + modo de análisis), perfil, etiquetas con punto de color por hash, dependencias (1 + "+N"), "Decision needed" (title = motivo), bloqueo (resumen + "· Retry {tiempo}"), coste, adjuntos con clip, aceptación (barra + "p/t") (`ui/task-card-chips.tsx:89-191`)
- [ ] Latido: punto que late solo si `running`, y solo 3 pulsos; el texto solo se ve en `waiting_input` ("Waiting for input") y `suspect_dead` ("Possibly stuck"), en los demás es sr-only; con evidencia es un botón con tooltip (`ui/task-card-chips.tsx:69-118`, `ui/status-pill.tsx:44-57`)
- [ ] Modo de análisis: ojo "A person reviews it before agents run" / rayo "Agents run it on their own" (`ui/task-card-parts.tsx:7-12`)
- [ ] Coste solo si hay intentos o `usage`; "Cost " sr-only (`ui/task-card-chips.tsx:160-167`)
- [ ] Pie: "Updated {hace…}" en estilo corto y "{n} attempts"/"1 attempt" (`ui/task-card.tsx:186-193`)
- [ ] Acciones NF en la tarjeta: aprobar/rechazar si `awaitingApproval===true` y aviso al coordinador si hay `notice` (`nf/task-board.tsx:143-159`)
- [ ] Live: botones "Approve"/"Reject" (`aria-label` "Approve {id}"/"Reject {id}"), pendiente, error `role=alert`; instantánea: dos comandos copiables `nf task accept {id} --approved-by-user` y `nf task reject {id} --comment "<what to fix>"` (`nf/review-actions.tsx:1-105`)
- [ ] Aviso al coordinador en chip: textos "Coordinator notified", "Coordinator notified (queued after its current turn)", "Notifying coordinator…", "Not notified: {motivo}"; botón "Notify again" (`aria-label` "Notify again for {noticeId}") solo en live y si falló o caducó (`nf/task-notice.tsx:1-139`, `nf/notice-wording.ts:1-49`)
- [ ] Motivos: "no coordinator registered — run `nf coordinator register`", "it was not delivered within 24 hours", "it was not delivered" (`nf/notice-wording.ts`)

### 2.4 Tasks: vistas Table y Backlog

- [ ] Tabla "Agent tasks table": ID, Title, Status, Profile, Agent, Attempts, Cost, Updated; orden inicial Status ascendente (`ui/agent-task-board-table.tsx:33-41,117`)
- [ ] Ordenables: id, title, status, attempts, cost, updatedAt; botón "Sort by {columna}", `aria-sort`, iconos arriba/abajo/ambos; mismo clic alterna asc/desc (`ui/agent-task-board-table.tsx:44-50,126-157`)
- [ ] Celda de título: botón de texto subrayado al hover; perfil o agente ausentes "—"; una celda truncada pone su texto en `title` al entrar el puntero (`ui/agent-task-board-table.tsx:66-110`, `ui/table.tsx:92`)
- [ ] La tabla ocupa todo el ancho con scroll horizontal siempre que desborde; no se virtualiza (`ui/table.tsx:12-32`)
- [ ] Backlog: lista "Backlog" con grupos "Proposed" y "Not ready" (con cuenta), o "Nothing in the backlog." (`ui/agent-task-board-backlog.tsx:113-148`)
- [ ] Fila de backlog: icono de estado + id mono, título, pastilla de etapa, etiquetas, avatar o hora de actualización, y al final el comando copiable `nf task approve {id}` en **todas** las filas (`ui/agent-task-board-backlog.tsx:61-108`, `nf/approve-command.tsx`, `nf/task-board.tsx:40`)

### 2.5 Detalle de tarea (diálogo)

- [ ] Diálogo modal `size="xl"` (72rem), maximizable y con cierre "Close task details"; en estrecho es hoja inferior; `data-task-detail="dialog"`, `data-dialog-flush`, `data-task-id` (`ui/task-detail-dialog.tsx:110-128`)
- [ ] Foco inicial en el contenido, no en un botón; al cerrar vuelve a lo que tenía el foco (`ui/task-detail-dialog.tsx:114`, `ui/dialog.tsx:159-178`)
- [ ] Conserva la última tarea mientras dura la animación de cierre (`nf/task-detail-dialog.tsx:32-34`, `ui/task-detail-dialog.tsx:96`)
- [ ] Si la tarea abierta desaparece de los datos, el diálogo se cierra (`nf/task-board.tsx:201`)
- [ ] Cabecera fija: "{id} {título}", tira de datos y línea de git (`ui/task-detail-dialog.tsx:133-148`, `nf/task-detail-dialog.tsx`)
- [ ] Tira de datos (`dl`): Status, Cost, Tokens, Attempts, Repairs, Reviews, People, First pass (Yes/No/—) y Acceptance con popover (`nf/task-stats-strip.tsx:1-81`)
- [ ] Tokens = suma de partes; si falta una, desconocido "—" (`nf/task-stats-strip.tsx:26`)
- [ ] Popover de aceptación: se abre con hover (300 ms) sin mover el foco, se cierra a los 200 ms; con clic/Enter entra el foco; barra pass/fail/unverified, "p/t"; nombre "Acceptance: 1 of 3 passed, 1 failed" (`ui/acceptance-list.tsx:189-222`)
- [ ] Criterio pasado de fecha: "Stale: passed|failed|not verified on {intento}, before {since} started. {evidencia}" y resultado sin verificar (`nf/stale-acceptance.ts:1-29`)
- [ ] Cuerpo antes de las secciones: aviso al coordinador en variante línea y sección Changes (`nf/task-detail-dialog.tsx`)
- [ ] NF oculta las secciones `status`, `cost`, `attemptsSummary`, `acceptance` (ya están en la cabecera) (`nf/task-detail-dialog.tsx`)
- [ ] Columna principal: Goal (respeta saltos de línea), Decision needed, Attachments, Activity; columna lateral: Details, Dependencies, Usage, Links, Location (`ui/task-detail-sections.tsx:22-24`)
- [ ] Dos columnas (`--task-detail-columns`) desde 56rem de contenedor `@4xl/task-detail`; por debajo, una sola (`ui/task-detail-content.tsx:107`)
- [ ] Details: Profile, Project, Updated, Labels (lista de chips) (`ui/task-detail-sections.tsx:163-216`)
- [ ] Dependencies: pastillas con tono del estado, pulsables si la tarea está en el tablero; pulsar cambia la tarea abierta (`ui/task-detail-sections.tsx:220-243`, `nf/task-board.tsx:215`)
- [ ] Usage compacto: 8 filas en orden Input tokens, Output tokens, Cache read, Reasoning tokens, Cost, Duration, Cache write, Active time (`ui/usage-grid.tsx:8-16`)
- [ ] Links: icono por tipo, `title="{kind}: {href}"`, pestaña nueva, pastilla Draft/Open/Merged/Closed (`nf/task-board.tsx:46-59`, `ui/task-links.tsx:68-98`)
- [ ] Location: pista de etapas (alcanzada con marca, actual con anillo, futura hueca), en columna por debajo de `@sm` (24rem de contenedor); la etapa actual es enlace si hay `href`; si la etapa no está en la lista, solo su pastilla (`ui/stage-track.tsx:118-191`, `ui/task-location.tsx:18-33`)
- [ ] Activity: "No attempts yet." o línea de tiempo ordenada por `startedAt`; se ven los 5 últimos y "Show N earlier attempts"/"Hide N earlier attempts" (`ui/attempt-timeline.tsx:31-99`)
- [ ] Intento: "{A1} · {Implementation|Integration|Research|Design|Review|kind}", pastilla de estado, "Usage" plegado siempre (`usageOpenUpTo={0}`), Started/Ended relativos, ruta del agente con flecha si difiere, "{n} earlier routes" en popover, contexto ("Fresh context", "Reused context", "Forked context", "Compacted context" + "from" hilo), "Repairs A1", motivo, checks (Passed/Failed/Not run), commits a 7 caracteres, bloqueo "Blocked: {kind}" + "Retry at", botón de hilo (`ui/attempt-event.tsx:75-187`, `ui/attempt-details.tsx`)
- [ ] Id corto de intento: `/-(A\d+)$/` → "A1" (`ui/attempt-timeline.tsx:27`)
- [ ] Hilo: con `href`, enlace "Open in T3" sin `target` (para que T3 pregunte); sin `href`, botón "Copy thread id" → "Thread id copied" 1.600 ms, `title`=id, `aria-live` "Copied thread id" (`nf/task-board.tsx:66-114`)
- [ ] Tabla de consumo por intento "{A1} tokens and cost": Metric/Value, 8 filas con valor compacto y exacto en `title` (`ui/usage.tsx:191-226`)
- [ ] Evidencias: agrupadas por intento, el último abierto; "Earlier"/intentos anteriores plegados, "{intento} · N attachment(s)"; "UI change: {x}"; debajo, las acciones de revisión (`nf/task-evidence.tsx:1-127`)
- [ ] Miniaturas `h-20` 4:3 (`object-cover`, `loading=lazy`); fichero como ficha con extensión y tamaño (`ui/attachment-thumb.tsx:58-193`)
- [ ] Visor: "Image viewer", título, contador "2 / 5" (`aria-live`), "Actual size", "Open original" (pestaña nueva), "Close viewer", "Previous image"/"Next image", pie con el `alt` si difiere del nombre; ampliar se olvida al cambiar de imagen (`ui/lightbox.tsx:45-202`)

### 2.6 Git dentro del detalle

- [ ] Sin datos: "No branch data: this board is a snapshot" / "Reading this task's branch…" / "No branch: this task's attempts haven't created one" / "Couldn't read git: {msg}" + Retry (`nf/task-git-state.ts:16-136`)
- [ ] Línea: base → rama (flecha `aria-label="into"`), "{a} ahead · {b} behind", "Local only"/"Pushed", "{n} files +a −d" (U+2212), "{n} not pushed", "{n}{+} uncommitted", "Couldn't read uncommitted work" + "Retry uncommitted", "No pull request"/"Pull request #n", "Branch history" (`nf/task-git-line.tsx:1-112`, `nf/patch-totals.tsx`, `nf/branch-badges.tsx`)
- [ ] "Changes" plegado por defecto (no lee nada pesado hasta abrir) (`nf/task-changes-section.tsx:1-100`)
- [ ] Vacío "No changes to show" / "This task has no branch. When an attempt creates one, its commits, uncommitted work and diff against the base show here." (`nf/task-changes-section.tsx`)
- [ ] Lista: "All changes vs {base}", "Uncommitted in worktree" con insignias staged/unstaged/untracked, grupo "Commits" con "not pushed" y "Only the newest commits are listed" (`nf/task-change-list.tsx:1-129`)
- [ ] Lista de 20rem a la izquierda; a 47.5rem o menos, a todo el ancho y apilada; panel de diff `h-160` (`h-120` en estrecho) (`nf/task-changes-body.tsx:1-54`)
- [ ] Cargando: "Reading commit {sha7}", "Reading the uncommitted work", "Reading the changes"; "No diff against the base."; "Couldn't read {qué}: {msg}" + Retry (`nf/task-changes-diff.tsx:1-96`)
- [ ] Si el elemento elegido desaparece, vuelve a "All changes" (`nf/task-changes-section.tsx`)
- [ ] Recorte: `role=status` "{qué} stops at the git API's size limit: showing X of Y files." o "part of it is not shown."; nombra 5 y "and N more" (`nf/truncation-notice.tsx:1-34`, `nf/git/patch-set.ts:1-46`)

### 2.7 Diálogos de revisión

- [ ] Rechazar: "Reject {id}?", campo "Comment", placeholder "What must the next attempt fix?", error "A comment is required: say what the next attempt must fix.", "Cancel" / "Send back to working"; tamaño md, sin maximizar (`nf/reject-dialog.tsx:1-110`)
- [ ] Cerrar por cualquier vía borra el borrador; el diálogo se recrea por número de pulsación y guarda la revisión vista (`shown`) al pulsar (`nf/reject-dialog.tsx`, `nf/use-review-desk.tsx:1-79`)
- [ ] Conflicto `task_changed`: "{id} changed", "It changed after this page showed it, so nothing was approved|rejected. The board now has the latest version: look at it before you decide.", el comentario conservado, "Close" / "Open {id}" (`nf/task-changed-dialog.tsx:1-76`, `board-data.ts:216-238`)
- [ ] Los diálogos viven en el tablero, no en la tarjeta: sobreviven a un sondeo que quite la tarjeta (`nf/use-review-desk.tsx`)

### 2.8 Telemetry

- [ ] Vacío "No telemetry yet" (`nf/telemetry-tab.tsx`)
- [ ] Cabecera de sincronización (solo live): "Syncing…", texto de omitidos, "Not synced yet", "Last synced {hace…}", botón "Refresh telemetry", alerta "The telemetry sync failed" (`nf/telemetry-sync.tsx:1-90`)
- [ ] 4 cifras, 2 tarjetas en dos columnas desde `lg` (64rem) y tarjeta de caché con insignia "saved {x}" (`nf/telemetry-tab.tsx:1-317`)
- [ ] Agrupación compartida por dos gráficas: strategy (defecto) / model / coordinator; caché por contexts/models (`nf/telemetry-tab.tsx`, `nf/group-switch.tsx`)
- [ ] Vacíos: "No task cost recorded for this grouping.", "No accepted task has both a price and a first-pass verdict yet.", "No cached input recorded yet.", "No day has usage yet.", "No attempt recorded a context transfer yet." (`nf/cost-to-acceptance-chart.tsx`, `nf/cost-first-pass-chart.tsx`, `nf/cache-chart.tsx`, `nf/daily-cost-chart.tsx`, `nf/telemetry-context-costs.tsx`)
- [ ] Tabla "Telemetry per entity": Entity, Tasks, First pass, Cost, Repairs, Tokens, Cache, Spawns, Cost share; orden inicial Cost descendente (`nf/telemetry-tab.tsx`)
- [ ] Insignia de muestra: n<10 "indicative" (warning), n<30 "low" (secondary), pista "{n} of fewer than {10|30}: the rate is {nivel}"; nada con n=0 (`nf/sample-size-badge.tsx:1-33`)
- [ ] Barra de cuota con porcentaje (1 decimal por debajo del 1 %) (`nf/share-bar.tsx:1-42`)

### 2.9 Inbox

- [ ] Segmentado "Inbox view": Waiting / History (`nf/inbox/inbox-tab.tsx:1-232`)
- [ ] Vacío "Nothing is waiting for you" / "Coordinators ask here with nf question ask; a new question shows up as it comes." (`nf/inbox/inbox-tab.tsx`)
- [ ] Aviso de otros proyectos: enlace "{n} waiting in {prefijo · nombre}" (`nf/inbox/inbox-tab.tsx`)
- [ ] Una sección por coordinador, 2 columnas desde `md` (48rem): `aria-label` "Questions from {título}", "Coordinator · {proyecto}" con todos los proyectos, "Open in T3" (`nf/inbox/coordinator-column.tsx:1-75`)
- [ ] Pregunta: opciones en radio con "Recommended", "Why:", contexto de más de 280 caracteres recortado a 3 líneas con "Show all"/"Show less", textarea que crece, placeholders "Write your answer" / "Or write your own answer" / "Add a note (optional)", "Asked {hace…}", chips "Blocks" (no pulsables: NF no pasa `onOpenTask`), "Ready for {coordinador}" + "Clear", "Not sent: {motivo}" (`nf/inbox/question-card.tsx:1-204`)
- [ ] Barra flotante inferior: "N answer(s) ready", "2 for X · …", "Send"/"Send all" (`nf/inbox/inbox-tab.tsx`)
- [ ] Enviadas: "N answers sent" / "saved, not delivered" + "Notify again" (`nf/inbox/sent-card.tsx:1-105`)
- [ ] Cerradas mientras se respondía: "No longer needed: {motivo}", "Your answer was not sent: …" (`nf/inbox/closed-card.tsx:1-34`)
- [ ] Historial: búsqueda, "Loading history", "No answers yet", marcas "Answered in chat"/"Withdrawn", "{clave} · closed {hace…}"; en instantánea "History needs the live board." (`nf/inbox/inbox-history.tsx:1-97`)
- [ ] En el Inbox "ahora" = `generatedAt`, no el reloj del navegador (`nf/inbox/inbox-tab.tsx`)

### 2.10 Git (solo live)

- [ ] Ancho ≥ 75rem (1.200 px): historia `w-2/5 min-w-136` + panel, alto `h-200`; por debajo, apilado: historia `max-h-160` y panel `h-160` solo para el árbol de trabajo (`nf/git/git-tab.tsx:1-394`, `nf/git/hooks/use-wide.ts`)
- [ ] ≤ 47.5rem (760 px): árbol de ficheros plegable encima del diff (`max-h-48`) (`nf/git/diff-pane.tsx:1-89`, `nf/git/hooks/use-narrow.ts`)
- [ ] En ancho, seleccionar un commit lo muestra al lado; en no ancho, abre la vista completa (`nf/git/git-tab.tsx`)
- [ ] Selección inicial: "Uncommitted changes" si puede haber cambios; si no, el commit más nuevo (`nf/git/git-tab.tsx`, `nf/git/git-model.ts`)
- [ ] Sin proyecto elegido: selector de proyecto; "No repositories" (`nf/git/pick-project.tsx`, `nf/git/git-tab.tsx`)
- [ ] Selects de repositorio (nombre, ruta mono, rama, insignias "{n} uncommitted", "{n} ahead", "{n} behind", "No remote", "Up to date") y de worktree (insignias main worktree/locked/prunable; prunable deshabilitado; solo si hay más de uno) (`ui/repository-select.tsx:51-166`, `nf/git/worktree-select.tsx:1-88`)
- [ ] Estado del checkout: "Working tree clean on X · up to date with…/N ahead, M behind of…/no remote/no upstream", "No commit yet" (`nf/git/checkout-status.tsx:1-50`)
- [ ] Botón "Read the repositories again" (`nf/git/git-tab.tsx`)
- [ ] Error por zona "The Git tab could not read {qué}" + Retry; esqueletos propios de historia, panel, pestaña y selector (`nf/git/git-read-error.tsx`, `nf/git/*-skeleton.tsx`)
- [ ] Panel: "No commit selected", "No uncommitted changes in {ruta}.", "Uncommitted changes" con grupos Staged/Unstaged/Untracked, "Git returned no patch for these changes.", "the untracked list stops at the API's limit" (`nf/git/worktree-pane.tsx:1-86`)
- [ ] Panel de commit: "Full view", etiquetas, "Merge of …"/"Root commit"/"Parent …", copiar hash (`nf/git/commit-pane.tsx:1-93`)
- [ ] Vista completa de commit: botón History, `nav` "Location", tarjeta, árbol `w-72` + diff, "All changes", "{ruta} is unchanged in {hash}." (`nf/git/git-commit-view.tsx:1-167`)

## 3. Interacciones

### 3.1 URL
- [ ] Parámetros: `project`, `view` (se omite en `tasks`), `repo`, `branch`, `commit`, `worktree` (`nf/git/git-model.ts:26-77`, `board-data.ts:174`)
- [ ] Siempre `history.replaceState`: sin entradas nuevas ni `popstate`; Atrás no cambia de pestaña (`nf/board-page.tsx:60`, `nf/board-views.tsx:71`, `nf/git/hooks/use-git-location.ts:24-29`)
- [ ] Salir de Git o cambiar de proyecto borra `repo`/`branch`/`commit`/`worktree`; cambiar de proyecto conserva la vista (`nf/git/git-model.ts:26-77`)
- [ ] Parámetro vacío = ausente; `view` desconocida = Tasks (`nf/git/git-model.ts:26-77`)
- [ ] "Branch history" y "Full view" desde el detalle navegan con `location.assign` (recarga completa) (`nf/task-detail-dialog.tsx:28`, `nf/task-changes-diff.tsx:16`)
- [ ] La sesión lee `location.search` una vez al arrancar (`main.tsx:12`)
- [ ] El detalle abierto, los filtros, el orden, Board/Table/Backlog y las columnas plegadas NO van en la URL ni se guardan: se pierden al recargar (`nf/board-views.tsx:50-117`)

### 3.2 localStorage
- [ ] `nf-board.color-scheme` (`system` por defecto, `light`, `dark`), `nf-board.density` (`comfortable` por defecto, `compact`), `nf-board.theme` (`glass` por defecto, `liquid`) (`board-appearance.ts:1-19`)
- [ ] Un valor guardado que el menú no ofrece vuelve al valor por defecto (`lib/appearance-state.ts`, `test/appearance-menu.test.tsx:114`)
- [ ] `nf-board.reject-drafts`: `Record<taskId, string>`; se borra la clave cuando queda vacía; JSON roto = vacío; fallo de escritura ignorado (`nf/use-reject-drafts.ts:1-44`)
- [ ] `nf-board.inbox-drafts`: `Record<questionId, {option?: …, text: string}>` (`nf/inbox/use-drafts.ts:1-58`)
- [ ] Los valores deben seguir siendo legibles: el port comparte origen con los datos ya guardados del usuario

### 3.3 Sondeo, caché y mutaciones
- [ ] Tablero: clave `["board", project|"all"]`, cada 5.000 ms solo en vivo, parado con la pestaña oculta (`nf/board-page.tsx:39-46`)
- [ ] Por defecto: releer al recuperar foco o conexión, `staleTime` 0, `retry` falso (`main.tsx:21`)
- [ ] Rama, comparación y worktree de la tarea: cada 15.000 ms mientras el detalle está abierto (`nf/task-git-state.ts:16,78-120`)
- [ ] Commit suelto de la tarea: `staleTime` infinito (`nf/task-changes-diff.tsx:41`)
- [ ] Pestaña Git: sin sondeo, sin releer al enfocar, `staleTime` 15.000; historia paginada por `next`; refresco = invalidar `["git"]` (`nf/git/hooks/use-git-tab.ts:21-126`)
- [ ] Cambios del worktree solo se piden si el repo está sucio o el checkout no es el principal (`nf/git/hooks/use-git-tab.ts`)
- [ ] Historial de preguntas: `["questions", project|"all", search]`, solo con la búsqueda enviada (`nf/inbox/inbox-history.tsx`)
- [ ] Tras decidir, sincronizar o responder: invalidar `["board"]` (`nf/board-page.tsx:47-54`)
- [ ] Peticiones en curso deduplicadas por clave y resultado viejo visible mientras se relee; el error solo sustituye la página si no hay datos (`nf/board-page.tsx`)
- [ ] **Identidad estructural**: react-query conserva la identidad de los objetos sin cambios; "Notify again" muestra el estado pendiente hasta que el objeto `notice` deja de ser el mismo (`nf/task-notice.tsx:30-48`). El port necesita comparar por valor o por versión
- [ ] Sin actualizaciones optimistas y sin toasts en ningún sitio

### 3.4 Escrituras
- [ ] `POST {actions}/{id}/accept|reject`, cabecera `X-NF-Board-Token`, cuerpo `{shown}` / `{shown, comment}`; `code:"task_changed"` abre el diálogo "{id} changed" y relee (`board-data.ts:216-238`, `nf/task-changed-dialog.tsx`)
- [ ] `shown` = revisión de lo que la persona veía al abrir, no de lo último recibido (`board-data.ts:197`)
- [ ] `POST …/notices/{id}/retry`, `POST /api/sync`, `POST /api/answers` (409 con `answers` es respuesta válida, no error), `POST /api/messages/{id}/retry` (`board-data.ts:241,271,331,353`)
- [ ] `GET /api/questions?state=closed&project&search` (`board-data.ts:370`)
- [ ] Git: `/api/git/{repos,worktrees,branches,log,commit,worktree}` (`nf/git/git-client.ts`); tarea: `/api/tasks/{KEY}/branch`, `/api/git/compare`, `/api/git/worktree?task=`, `/api/git/commit` (`nf/task-git-data.ts:1-167`)
- [ ] Botones deshabilitados o en `data-pending` mientras la mutación corre; error en línea `role="alert"` con el mensaje del servidor (`nf/review-actions.tsx:96`, `nf/reject-dialog.tsx:94`, `nf/task-notice.tsx:84`)
- [ ] Reject vacío: "A comment is required", `aria-invalid`, desaparece al escribir; al cerrar, el borrador se conserva y la tarjeta lo indica (`nf/reject-dialog.tsx`, `nf-kept-comment`)
- [ ] Instantánea: ningún botón que escriba; textarea `readOnly` (`nf/inbox/question-card.tsx`)

### 3.5 Teclado y foco
- [ ] Tablero: una sola parada de tabulador; ↑/↓ y k/j en la columna; ←/→ cambia de columna conservando fila (o última tarjeta); Home/End extremos de columna; Ctrl/⌘+Home/End extremos del tablero; ignora Alt y Shift; `scrollIntoView` nearest; invierte en RTL (`ui/board-navigation-primitive.ts:25-128`)
- [ ] Controles internos de una tarjeta: `tabindex=-1` guardado en `data-board-tabindex`; vuelven cuando la tarjeta tiene la parada (`ui/use-card-tab-stops.ts:7-45`)
- [ ] Table y Backlog, telemetría: una parada; ↑/↓/k/j, Home/End, RePág/AvPág (alto visible ÷ fila − 1, o 10); Enter abre salvo sobre un control; no da la vuelta (`ui/row-navigation-primitive.ts:14-128`)
- [ ] Lista de cambios (listbox de selección única): flechas mueven y eligen; tecleo salta por nombre; opciones, no botones (`nf/task-change-list.tsx:101`, `ui/list.tsx:122-397`) [ui-sdk]
- [ ] Árboles (diff, ficheros, historia): `role=tree`, ↑/↓, →/← abren/cierran o suben al padre, Home/End, tecleo, Enter activa (`ui/git-tree.tsx`, `ui/git-diff-tree.tsx:155-186`) [ui-sdk]
- [ ] Diff: j/k bloque siguiente/anterior, n/p fichero siguiente/anterior (sin modificadores ni foco en un campo) (`ui/diff-view-primitive.ts:193-205`)
- [ ] Diff, celdas: flechas, Home/End, Ctrl/⌘+Home/End, RePág/AvPág (alto ÷ línea − 1), Enter/Espacio elige línea, Shift extiende, Escape limpia (solo entonces frena el cierre del diálogo) (`ui/diff-view-primitive.ts:69-83,206-218`)
- [ ] Diff, ratón: clic a la izquierda del código (números o signo) elige la línea; en el código no, para poder copiar (`ui/diff-view-selection.ts:34-38,94-99`)
- [ ] Rebuild del diff (layout, plegado): la celda activa sigue a su fila por clave (`ui/diff-view-document.ts:142-150`)
- [ ] Pestañas: ←/→ con vuelta, Home/End; la pestaña enfocada se hace visible (`ui/tabs.tsx`, `ui/tabs-scroll.tsx`) [ui-sdk]
- [ ] Segmentados: `radiogroup`/`radio` con `aria-checked`; flechas eligen; una parada (`ui/segmented-control.tsx`) [ui-sdk]
- [ ] Select: Enter/Espacio/↓ abre, flechas, tecleo, Escape cierra y devuelve foco; rol del disparador `combobox`, opciones `option` (`ui/select.tsx:208-247`, `test/git-tab.test.tsx:425-455`) [ui-sdk]
- [ ] Visor: ←/→ sin modificadores y según RTL, sin dar la vuelta; zoom vuelve a "ajustar" con cada imagen (`ui/lightbox-primitive.ts:67-77`)
- [ ] Búsqueda: Escape vacía y mantiene el foco solo si hay texto (si no, cierra lo de fuera); Enter envía (`ui/search-field-primitive.ts:30-50`)
- [ ] Diálogo: foco atrapado, fondo `inert`, Escape y clic fuera cierran, foco vuelve al disparador salvo que quede otro modal abierto (`ui/use-dialog-focus.ts`, `ui/dialog.tsx:142-178`) [ui-sdk]
- [ ] El detalle se abre con foco en el propio contenido (`initialFocus="content"`); los demás diálogos usan el foco inicial por defecto de ui-sdk (Reject no pasa `initialFocus`: medir cuál recibe el foco); al cerrar vuelve a la tarjeta aunque un sondeo la haya movido (`ui/task-detail-dialog.tsx:114`, `ui/dialog.tsx:142-178`)
- [ ] Un sondeo que cambia la tarea no cierra el Reject abierto ni pierde el texto (`test/task-board.test.tsx:81`)
- [ ] Zona con scroll: `tabindex=0` solo si desborda y no contiene nada enfocable; -1 detrás de un modal (`ui/scroll-area-tab-stop.ts:1-112`)

### 3.6 Puntero
- [ ] Clic en tarjeta o su título abre el detalle; chips y botones internos no (`ui/task-card.tsx:150-218`)
- [ ] Plegar columna: botón visible con hover, foco, táctil o plegada (`ui/board-column.tsx:155-190`)
- [ ] Cabecera de tabla: primera pulsación ascendente, misma columna alterna (`ui/data-table-primitive.ts:107-126`); en Table del tablero, `ui/agent-task-board-table.tsx:134-160`
- [ ] Chips de etapa: filtran en modo conmutado (`ui/stage-filter.tsx:40-84`)
- [ ] Popover de criterios: abre con hover a 300 ms, cierra a 200 ms, y con clic, Enter o toque (`ui/acceptance-list.tsx:189-206`)
- [ ] Popover: `focusout` hacia un ancestro del disparador no cierra hasta que hubo foco dentro (`ui/popover.tsx:45-77`)
- [ ] Tooltip: no en táctil; no si el elemento ya tiene descripción propia, está oculto o deshabilitado nativo; hace de nombre si el botón solo lleva icono, si no de descripción (`ui/tooltip.tsx:80-127`)
- [ ] Título de celda o de ítem solo si el texto está recortado (`ui/table.tsx:92`, `ui/use-list-item.ts:13-17`)
- [ ] Maximizar/Restaurar y Cerrar en los diálogos; Maximizar no existe a ≤47.5rem ni en Reject (`ui/dialog-window.tsx:33-168`, `test/reject-dialog.test.tsx:168`)
- [ ] Historia: clic elige; clic en la ya elegida abre sus commits (merge) o sus detalles, uno a la vez; el galón abre sin elegir (`ui/commit-history.tsx:144-455`)
- [ ] Historia: carga la página siguiente al ver el centinela del final, y botón "Load more" (`ui/use-commit-history.ts:104-120`)
- [ ] Diff: botón de árbol, Unified/Split, Wrap lines; galón por fichero; casilla "Viewed" pliega el fichero al marcar y despliega al desmarcar; no se guarda (`ui/git-diff.tsx:128-175`, `ui/diff-view-primitive.ts:156-168`, `ui/diff-file-header.tsx:117-126`)
- [ ] El fichero en vista se marca en el árbol al desplazar; elegir en el árbol abre y desplaza; el eco del scroll no vuelve a desplazar (`ui/use-git-diff.ts:9-24`)
- [ ] Barra de scroll propia: arrastrar pulgar (Escape cancela), pulsar carril = página de 0,875 del alto, repite a 400/60 ms, Alt+clic salta al punto, rueda sobre la barra (`ui/scroll-area-pointer.ts:18-183`, `ui/scroll-area-model.ts:6-60`)
- [ ] Flechas de desplazar pestañas: solo puntero, 80 % del ancho (`ui/tabs-scroll.tsx:140-196`)
- [ ] Enlaces del mismo origen se siguen en `pointerdown` con ratón, botón primario y sin modificadores; el `click` posterior se anula; excluidos `target`, `download`, controles anidados, `data-no-fast-link`, externos (`ui/use-fast-link.ts:40-125`)

### 3.7 Portapapeles
- [ ] Copiar comando y Copy thread id: "Copied" 1.600 ms, aviso `aria-live`; sin `navigator.clipboard` no hace nada (`nf/copy-command.tsx:40-66`, `nf/task-board.tsx:80-114`)
- [ ] Copiar hash en detalles de la historia: 2.000 ms con icono Check (`ui/commit-history-primitive.ts:74,225-245`)
- [ ] Copiar hash en panel de commit y vista completa: sin señal visible (`nf/git/commit-pane.tsx:10-12`, `nf/git/git-commit-view.tsx:87`)

### 3.8 Apariencia y relojes
- [ ] Menú Appearance: Colours (System/Light/Dark), Density (Comfortable/Compact), Liquid (Off/On); se aplica al instante (`nf/appearance-menu.tsx:48-104`)
- [ ] Script en línea en `<head>` antes del primer pintado: pone clase `dark`, `data-color-scheme`, `data-theme`, `data-density` (ausente si es la normal), `data-palette`; debe seguir siendo JS pequeño fuera del wasm (`lib/appearance-state.ts:155-200`, `scripts/build.mjs`)
- [ ] `system` sigue a `prefers-color-scheme` en caliente; los logotipos cambian de versión con el tema (`nf/color-scheme.tsx`, `ui/themed-image.tsx`)
- [ ] `data-appearance-switching` un fotograma al cambiar, para no animar (`lib/appearance-state.ts:49-63`, `index.css:534-548`)
- [ ] Tiempos relativos: un reloj compartido de 30 s, parado con la pestaña oculta y puesto al día al volver; fijo en instantánea (`ui/use-now.ts:14-49`)
- [ ] Título del documento: "NF board", o "({n}) NF board" con preguntas esperando (`nf/board-views.tsx:67-68`)

## 4. Accesibilidad y ganchos de los que dependen tests y estilos

### 4.1 Los que consultan los tests
- [ ] `region` "History of {repo}" con `data-branch` (`test/git-tab.test.tsx:571-572`); `region` y `group` "Uncommitted changes" (`:409-413`); `heading` con el asunto del commit (`:308`)
- [ ] `combobox` "Worktree" y "Repository" con `option` (`test/git-tab.test.tsx:318,425,451`)
- [ ] `[data-slot=nf-git-tab]` con `aria-busy="true"` cargando y sin atributo después; `git-tab-columns`, `git-history-skeleton`, `git-worktree-picker-skeleton`, `git-file-tree-skeleton`, `git-diff-text-skeleton`, `git-diff` (`test/git-tab.test.tsx:293-321`)
- [ ] Mismas clases de columnas en esqueleto y cargado, sin salto de layout (`test/git-tab.test.tsx:293-321`)
- [ ] `alert` con botón "Retry" (`test/git-tab.test.tsx:353-371`)
- [ ] `[data-slot=diff-pane]`, `diff-files`, `diff-truncated`, `diff-view-viewport[data-height=fill]`, `collapsible-trigger[aria-expanded]`, `[role=tree][aria-label="Changed files"]`, `[role=treeitem][aria-selected]`, `tree-label`, el árbol dentro de `scroll-area` propio (`test/task-changes-diff.test.tsx:183-274`, `test/task-changes-tree.test.tsx:119-182`)
- [ ] `[aria-label="Questions from {título}"]`, `radiogroup` "Answer to {título}", `nf-closed`, `nf-ready-bar`, `nf-inbox-empty` (`test/inbox-tab.test.tsx:97-315`)
- [ ] `[data-task-detail=dialog]` y botón "Close task details" (`test/task-detail-dialog.test.tsx:57,89`)
- [ ] `textbox` "Comment" con `aria-describedby`/`aria-invalid`; `dialog` "{id} changed"; botón "Close", sin "Maximize" (`test/reject-dialog.test.tsx:91-171`)
- [ ] Botón "Appearance"; `radiogroup`/`radio` con `aria-checked`; atributos en `<html>` (`test/appearance-menu.test.tsx:59-135`)

### 4.2 Roles y nombres
- [ ] `role="list"` explícito en `ul` sin viñetas (Safari) (`ui/acceptance-list.tsx:93`)
- [ ] Columna: `section` con `aria-labelledby` al título; zona con scroll con el mismo nombre (`ui/board-column.tsx:205-278`)
- [ ] Tarjeta: botón principal "abrir {id} {título}" con `aria-current` si está elegida (`ui/task-card.tsx:164`); igual en la tabla (`ui/agent-task-board-table.tsx:74`)
- [ ] Barra de criterios: `role=meter` con `aria-valuetext`, oculta dentro del botón que ya lo dice (`ui/acceptance-list.tsx:156-212`)
- [ ] `aria-sort` en cabeceras; botón "Sort by {columna}" (`ui/data-table-parts.tsx:107-120`)
- [ ] `aria-current="step"` en la etapa actual (`ui/stage-track.tsx:160`)
- [ ] Tabla virtualizada: `aria-rowcount` y `aria-rowindex`; lista: `aria-posinset`/`aria-setsize` (`ui/data-table.tsx:212`, `ui/list-item.tsx:368`)
- [ ] Diff: `role=grid` por fichero ("Changes in {ruta}"), `aria-rowcount`, `aria-colcount` 1/2, `row` con `aria-rowindex`, `gridcell` con `aria-selected`; texto oculto "Added, line n" / "Removed, line n" / "Line n" (`ui/diff-view.tsx:123-142`, `ui/diff-labels.ts:46-77`)
- [ ] Números de línea solo en `::before`/`::after` desde `data-old`/`data-new`: no se copian (`ui/diff-view-rows.tsx:50-55`)
- [ ] El diff se pinta en dos capas: la coloreada `aria-hidden` y otra transparente con el texto real para selección y buscar en página (`ui/diff-view-rows.tsx:101-119`)
- [ ] Historia: nombre de fila = asunto + tiempo + etiquetas + "not pushed"; `aria-describedby` a los detalles abiertos (`ui/commit-history-row.tsx:148-165,316`)
- [ ] Regiones vivas: `aria-live=polite` en "Copied", contador del visor; `role=status` en truncados; `<output>` en spinner con texto; `role=alert` en errores (`nf/copy-command.tsx:66`, `ui/lightbox.tsx:110`, `nf/truncation-notice.tsx:14`, `ui/spinner.tsx:53`)
- [ ] Gráficas: `figure` con `aria-label` y tabla equivalente `sr-only` siempre presente (`ui/chart.tsx:51`, `ui/chart-data-table.tsx:80`)
- [ ] Objetivo táctil de 2,75rem con `.touch-target::before` en puntero grueso (`index.css:1172-1186`)

### 4.3 Ganchos que usa el CSS (hay que emitirlos idénticos)
- [ ] En `<html>`: clase `dark`, `data-color-scheme`, `data-theme`, `data-palette`, `data-density`, `data-appearance-switching` (`index.css:534-625,936,2297`)
- [ ] En el tablero: `data-board-density="auto|compact"` y el contenedor `agent-task-board` (`index.css:629-680,1536`)
- [ ] Botón: `data-slot=button`, `data-pending`, hijos `data-show=idle|pending`, `data-variant` (`index.css:464-520,1678`)
- [ ] Alto contraste (`forced-colors`): `tabs-tab[data-selected]`, `segmented-control-item[data-checked]`, `toggle[data-pressed]`, `checkbox[data-checked]`, `radio`/`radio-indicator`, `[data-highlighted]`, `[data-disabled]`, `status-pill-dot` + `data-tone`, `status-ping` (`index.css:1677-1840`)
- [ ] Impresión: `scroll-area*`, `dialog-backdrop`, `dialog-controls`, `floating`, `tooltip-content`, `card`, `stat`, `stat-group-item`, `list-item`, `[aria-modal=true]` (`index.css:2184-2287`)
- [ ] Estados de ui-sdk en clases: `data-open`, `data-selected`, `data-checked`, `data-pressed`, `data-expanded`, `data-disabled`, `data-placeholder`, `data-highlighted`, `data-side`, `data-align`, `data-orientation`, `data-starting-style`, `data-ending-style` (`ui/dialog.tsx:59-73`, `ui/popover.tsx:24`, `ui/select.tsx:27-45`)
- [ ] Variables escritas en línea: `--tree-level`, `--commit-line`/`--commit-lane`/`--lanes`/`--lane`/`--at`/`--drawn`/`--indent`, `--diff-number`/`--diff-viewport-width`/`--diff-page-direction`, `--scroll-area-thumb-*`/`-overflow-*`/`-progress-*`/`-corner-*`, `--segmented-control-indicator-*`, `--collapsible-panel-height`, `--dialog-viewport-*`, `--anchor-width`, `--available-height`, `--transform-origin`, `--arrow-offset`, `--column-tone`, `--color-{serie}`, `--indicator-color` (`ui/commit-graph-cell.tsx:70-100`, `ui/diff-view.tsx:156-162`, `ui/scroll-area-model.ts:116-139`)
- [ ] `data-slot` de cada parte: 200 y pico nombres; copiarlos tal cual de cada componente. Raíz = nombre, parte = `{componente}-{parte}` en las de ui-sdk (`.agents/skills/ui-sdk/references/styles.md`)

## 5. Terceros que hay que reimplementar

### 5.1 `@ui-sdk/react` + `@ui-sdk/core` (0.1.0-beta.25) [ui-sdk]
El código no está en el repo. Antes de portar, leer `docs/components/*.md` y `docs/core.md` del paquete instalado y capturar el DOM real de la página actual.
- [ ] **Reglas comunes**: partes con `data-slot`, estado en atributos `data-*`, ids generados que enlazan `aria-controls`/`labelledby`/`describedby`, cambio con `details.{reason,source,cancel()}`, controlado o no (`.agents/skills/ui-sdk/SKILL.md`)
- [ ] **Presencia**: un flotante entra con `data-starting-style`, sale con `data-ending-style` y sigue montado hasta que acaban sus animaciones (`.agents/skills/ui-sdk/references/build-interface.md`)
- [ ] **Capa superior y colocación**: usa `popover` nativo (hay `[popover]` en `index.css:510-530`); ancla, volteo, `data-side`/`data-align`, `--anchor-width`, `--available-height`, `--transform-origin`, `--arrow-offset` (`ui/popover.tsx`, `ui/tooltip.tsx`, `ui/select.tsx`)
- [ ] **Dialog**: detalle, Reject, "{id} changed", visor; trampa de foco, `inert`, bloqueo de scroll, pila, Escape solo al de arriba, dismiss exterior, título y descripción enlazados (`ui/dialog.tsx:1-349`, `ui/lightbox.tsx`)
- [ ] **Popover**: apariencia y criterios; con hover opcional (`nf/appearance-menu.tsx:75`, `ui/acceptance-list.tsx:203`)
- [ ] **Tooltip**: columnas, botones de icono, chips, enlaces, ítems recortados, detalle, toggle, `dialog.tsx`; retardos por defecto de ui-sdk, no fijados en el repo → medir (`ui/tooltip.tsx:1-140`)
- [ ] **Tabs**: pestañas del tablero; al pasar el foco se activa o no según ui-sdk → medir (`nf/board-views.tsx:104`)
- [ ] **Select**: proyecto, worktree, repositorio, rama de la historia, filtros del tablero; con `emptyOption` centinela y descripción por opción (`ui/select.tsx:143-247`)
- [ ] **SegmentedControl**: Appearance ×3, agrupación de telemetría y caché, vista del Inbox, layout del diff, vista del tablero (`nf/appearance-menu.tsx:48`, `nf/group-switch.tsx:16`, `nf/cache-chart.tsx:49`, `nf/inbox/inbox-tab.tsx:179`, `ui/git-diff.tsx:138`)
- [ ] **Toggle / ToggleGroup**: filtro de etapa (múltiple o uno), árbol y ajuste de línea del diff, zoom del visor (`ui/stage-filter.tsx`, `ui/git-diff.tsx:128,155`)
- [ ] **RadioGroup**: opciones de una pregunta (`nf/inbox/question-card.tsx:78`)
- [ ] **Checkbox**: solo "Viewed" del diff (`ui/diff-file-header.tsx:118`)
- [ ] **Collapsible**: cambios de la tarea, evidencia por intento, árbol estrecho, plegado de columna; altura medida `--collapsible-panel-height` (`nf/task-changes-section.tsx:81`, `nf/task-evidence.tsx:77`, `nf/git/diff-pane.tsx:53`, `ui/board-column.tsx`)
- [ ] **Listbox**: lista de cambios (`ui/list.tsx`, `ui/list-group.tsx:52`)
- [ ] **Tree**: historia, árbol del diff, árbol de ficheros; `current`, `expandOnPress`, `mode` single/none, `--tree-level` (`ui/commit-history.tsx:370-390`, `ui/git-tree.tsx:280-330`)
- [ ] **Field / Label / Input / Textarea**: comentario, respuestas, búsqueda; si la textarea crece con el texto depende de ui-sdk → medir (`ui/field.tsx`, `ui/textarea.tsx`)
- [ ] **Meter** (barra de criterios), **Avatar** con respaldo si la imagen falla, **Timeline** de intentos, **Button** con `pending` (`ui/acceptance-list.tsx:156`, `ui/avatar.tsx`, `ui/attempt-timeline.tsx`, `ui/button.tsx`)
- [ ] **preferences**: `createPreference`, `createColorScheme`, `createLocalStorage` (`lib/appearance-state.ts`)
- [ ] **core**: `createRovingFocus` (una parada, `remember`), `createGridFocus` (celdas del diff), `createVirtualizer` (medidas, `keep`, `scrollMargin`, capas buscables, alineación), `bindFindable` (`hidden=until-found`), `bindDrag` (barra de scroll), `isRTL`, `css`
- [ ] No portar: agente, `createTransfer`, `createReorder`, `createSelection`, `shortcuts`, AlertDialog, Drawer, Pagination, PasswordInput

### 5.2 recharts 3.10.1
Cuatro gráficas, todas sin animación (`isAnimationActive={false}`), con `CartesianGrid`, tooltip al pasar y sin leyenda de recharts.
- [ ] **Cost to acceptance**: barras horizontales apiladas `base`+`repair`; `barSize` 14, hueco 18 %, radio [0,4,4,0] en `repair`; X sin línea ni marcas, Y categorías 120 px con todas las etiquetas; márgenes 8/16/8/8; alto `max(240, n·26+48)`, caja con scroll a 26rem; tooltip con nombre entero (`nf/cost-to-acceptance-chart.tsx:39-109`)
- [ ] **Cost vs first pass**: dispersión; X coste, Y 0..1 en % (48 px), tamaño por tareas (área 90–520, radio `sqrt(área/π)`), relleno 0,45, logotipo `min(14, max(9, 1,5r))`; márgenes 16/24/16/4; `h-80`; tooltip propio; lista de chips debajo (`nf/cost-first-pass-chart.tsx:46-196`)
- [ ] **Cache**: barras horizontales 0..1 en %, color por fila, Y 132 px, hueco 22 %, `barSize` 14; alto `max(160, n·28+40)`, scroll a 20rem (`nf/cache-chart.tsx:46-110`)
- [ ] **Cost per day**: barras verticales apiladas `workers`+`coordination`, radio [4,4,0,0], `h-64`, Y 72 px, `tickMargin` 8; leyenda propia con totales (`nf/daily-cost-chart.tsx:28-93`)
- [ ] Escalas: marcas "bonitas" por defecto (5) con decimales, dominio [0, auto]; omisión de etiquetas X que chocan en el gráfico diario; las reglas exactas son de recharts → comparar con capturas (`nf/daily-cost-chart.tsx:60`)
- [ ] `ResponsiveContainer`: redibuja con ResizeObserver; `minmax` en `figure` (`ui/chart.tsx:59`)
- [ ] Teclado y accesibilidad de recharts 3: superficie enfocable con flechas que mueven el tooltip (`accessibilityLayer`, activo por defecto en v3; hay estilos de foco en `ui/chart.tsx:30-31`)
- [ ] Emitir las clases `recharts-cartesian-axis-tick-value`, `recharts-cartesian-grid`, `recharts-tooltip-cursor`, `recharts-surface`, `recharts-layer`: el tema se engancha a ellas (`ui/chart.tsx:19-32`)
- [ ] `<style>` por gráfica con `--color-{serie}` en claro y oscuro; claves `[\w-]+`, valores con `;{}<>\` descartados (`lib/chart-config.ts:24-45`)

### 5.3 lezer
- [ ] Gramáticas: JavaScript con dialectos `ts`, `ts jsx`, `jsx` y base; JSON, CSS, HTML con `script`/`style` anidados, Markdown con GFM (`ui/code-highlight.ts:77-98`)
- [ ] Extensiones y alias: ts mts cts, js mjs cjs, json jsonc json5, html xml svg, md mdx, css; el resto sin color (py, go, rs, yaml, sh incluidos) (`ui/code-highlight.ts:12-43`, `ui/diff-syntax.ts:142-145`)
- [ ] Nueve tonos por etiqueta lezer → clase `text-syntax-*` (`ui/code-highlight.ts:65-75`, `ui/diff-view-rows.tsx:17-27`)
- [ ] Se analiza cada lado del fichero uniendo las líneas de los bloques, no el fichero entero; el color de un parche parcial sale de ahí (`ui/diff-syntax.ts:35-60`)
- [ ] Trozos de 8 ms en reposo (`requestIdleCallback`, 200 ms); primero sin color y luego con él; líneas de más de 2.000 caracteres sin color (`ui/diff-syntax.ts:32-83`)

### 5.4 Resto
- [ ] **react-query**: ver 3.3; `useQuery`, `useInfiniteQuery` (solo la historia), `useMutation` (inbox), `invalidateQueries`, compartición estructural (`nf/board-page.tsx`, `nf/git/hooks/use-git-tab.ts`, `nf/inbox/inbox-tab.tsx`, `nf/inbox/sent-card.tsx`)
- [ ] **@tanstack/react-virtual**: declarado en `package.json`, sin ningún import; quien virtualiza es `createVirtualizer`
- [ ] Virtualizan: listas y tablas desde 201 filas (estimación 52, tabla 41, margen 8), historia y árbol de ficheros (umbral 200), diff siempre (margen 10) (`ui/use-virtual-rows.ts:13`, `ui/use-findable-rows.ts`, `ui/diff-view-document.ts:91-104`)
- [ ] **@fast-link/core**: ver 3.6 (`ui/use-fast-link.ts`)
- [ ] **tailwind-merge** con tokens propios: el resultado de `cn` decide qué clase gana; en el port, clases ya resueltas o portar la fusión (`lib/utils.ts:5-37`)
- [ ] **cva**: variantes de botón, badge, alerta, tarjeta, select, toggle, status-pill (`ui/button-variants.ts:1-38`)
- [ ] **Fuentes**: Geist y Geist Mono variables, woff2 en `data:` dentro del CSS (`index.css:3-4`, `scripts/build.mjs`)
- [ ] **Lucide 1.68.0**, iconos con uso real en NF: AppWindow, ArrowDown, ArrowLeft, ArrowLeftRight, ArrowRight, ArrowUp, ArrowUpRight, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, ChevronsUpDown, CircleCheck, CircleDashed, CircleDot, CircleMinus, CirclePlus, Clock, CloudUpload, Columns2, Copy, ExternalLink, Eye, File, FileCode, FileDiff, FileImage, FileJson, FileMinus, FilePlus, FileSymlink, FileText, Folder, FolderGit2, FolderOpen, GitBranch, GitCommitHorizontal, GitPullRequest, History, Layers, List, Maximize2, Minimize2, Minus, Monitor, Moon, PanelLeft, Paperclip, RefreshCw, Rows, Search, Sun, TriangleAlert, TriangleExclamationPoint, WrapText, X, Zap, ZoomIn (59). Solo en código sin uso: ArrowDownRight, EyeOff, GripVertical. Conservar 24×24, trazo 2 (o el `strokeWidth` indicado) y clases `lucide lucide-*`
- [ ] SVG propios: 7 formas de estado (`ui/task-status-icon.tsx:27-60`), spinner con SMIL (`ui/spinner.tsx`), logotipo T3 (`nf/t3-logo.tsx`), logotipos de proveedor por tema en `data:` (`nf/provider-logo.tsx`), copiar/hecho (`nf/copy-command.tsx`), etapa (`ui/stage-track.tsx`), avatar sin asignar (`ui/agent-avatar.tsx`)

## 6. Lógica pura con algoritmo

### 6.1 Tablero
- [ ] `lib/agent-task-board-model.ts:1-277`: tareas + filtros + orden → columnas, recuentos y resumen. Orden fijo de estados; coste desconocido siempre al final en ambos sentidos; textos con Collator numérico; "sin etapa" = `__none__`
- [ ] `nf/stale-acceptance.ts:1-29`: criterios de un intento anterior → "no verificado", con el intento donde se comprobó (`test/task-board.test.tsx:119`)
- [ ] `nf/inbox/inbox-model.ts:1-165`: preguntas → grupos por coordinador, por número de tareas bloqueadas y luego antigüedad; listas para enviar; enviadas en esta sesión; cerradas mientras se respondía
- [ ] `ui/agent-avatar.tsx:18-63`: nombre → FNV-1a con mezcla → 1 de 8 tintes e iniciales. Usar aritmética de 32 bits sin signo
- [ ] `lib/data-table-model.ts`: orden estable, ausentes y NaN al final, texto por Collator `numeric`, `sensitivity: base`

### 6.2 Formato (todo por Intl)
- [ ] `lib/time.ts:20-222`: relativo con cortes 60 s, 1 h, 1 d, 1 sem, 30 d, 365 d; `Math.round`, `numeric: auto`; transcurrido con `Math.floor` y unidades estrechas; instante medio + hora corta, con zona si difiere; duración con las N mayores unidades sin redondear al alza; inválido "—"
- [ ] `ui/relative-time.tsx:20`: un futuro pequeño se muestra como "now"
- [ ] `lib/quantity.ts:1-63`: "~" estimado, "—" desconocido, título "{calidad}: {fuente}", lectura "{n} (estimated)"
- [ ] `nf/telemetry-format.ts:7-67`: USD con 2, hasta 4 (<1) o hasta 6 decimales (<0,01); compacto 1 decimal; eje 3 cifras significativas; % entero; recorte a 22/26 con "…"
- [ ] `formatDay` interpreta UTC y pinta en zona local: al oeste de UTC sale el día anterior. Conservar o decidir corregir aparte (`nf/telemetry-format.ts:33-36`)
- [ ] `ui/usage.tsx:91-115` (tokens, coste, duración), `ui/attachment-thumb.tsx:22` (bytes de 1.000 en 1.000)
- [ ] APIs: NumberFormat, DateTimeFormat, RelativeTimeFormat, DurationFormat (con respaldo ListFormat), Collator. Idioma `en` fijo en NF; zona horaria de los datos

### 6.3 Git y diff
- [ ] `lib/diff-patch.ts:87-219`: parche de git → ficheros. Rutas entre comillas con octales, `a/` y `b/`, renombrado/copia/modo/binario, marca de hora tras tabulador, `\r`, `diff --cc` ignorado; un bloque acaba por sus contadores, no por sus signos
- [ ] `lib/diff-intraline.ts`: par borrada/añadida → tramos cambiados. Tokens palabra/espacio/símbolo Unicode, Myers lineal, límite 1.000 caracteres, sin marca si cambió más del 60 % de ambos lados, une espacios entre cambios
- [ ] `lib/diff-sequence.ts:16-178`: Myers de espacio lineal con corte de coste `max(1024, 16·√(n+m))`
- [ ] `ui/diff-view-model.ts:72-275`: ficheros + layout → filas (cabecera, aviso, hueco, línea o par), inicio por fichero, bloques, línea más larga (tab = 4) y mayor número. Empareja borradas y añadidas por posición; rutas repetidas llevan " (2)"
- [ ] `ui/diff-stat.tsx:7-14`: 5 bloques proporcionales, mínimo uno por lado; `ui/diff-file-header.tsx:30-44`: renombrado como `docs/{a → b}`
- [ ] `lib/commit-graph.ts:78-234`: commits hijo antes que padre → profundidad, dueño y fin de cada bloque de merge; añadir páginas cuesta solo lo nuevo
- [ ] `lib/commit-lanes.ts:105-214`: filas visibles → carriles que entran, salen y cruzan; máximo 12 dibujados y "+N"; reutiliza el carril libre más bajo (montículo)
- [ ] `ui/commit-graph-cell.tsx:18-60`: celdas 14×30, curvas Bézier 0,6/0,4 y tramos rectos en `span`
- [ ] `lib/commit-message.ts:1-84`: asunto → texto, ruta, rama o código; merges de git a chips
- [ ] `lib/git-status.ts`: ficheros → carpetas cambiadas; `treeFromPaths` es de ui-sdk (carpetas primero y cadenas de una sola carpeta unidas o no: medir) [ui-sdk]
- [ ] `nf/git/git-model.ts:1-205`, `nf/git/patch-set.ts`, `nf/task-git-data.ts`: recuentos, truncados, URL, nombre de repo y worktree; ya cubiertos por tests

### 6.4 Virtualización y scroll
- [ ] `ui/use-virtual-rows.ts`: filas → tramos `row`/`gap`; aprende la altura de la primera medida; retiene la fila enfocada; aplaza al siguiente fotograma lo que no se ve
- [ ] `ui/diff-view-metrics.ts`: altura de línea, hueco y cabecera leídas del tema con un nodo sonda
- [ ] `ui/scroll-area-model.ts`: tamaño y posición del pulgar (mínimo 16 px), página 0,875, conversión de rueda

## 7. Animaciones, movimiento y transparencia
- [ ] Duraciones: `micro` 140 ms, `panel` 180 ms, `dialog` 200 ms, curva `cubic-bezier(0.2,0,0,1)` (`index.css:117-120`)
- [ ] Diálogo: opacidad y escala 95 %; a ≤47.5rem sube desde abajo como hoja (`ui/dialog.tsx:59-73`)
- [ ] Popover y tooltip: escala 95 % + opacidad; Select solo opacidad (`ui/popover.tsx`, `ui/tooltip.tsx`, `ui/select.tsx:38`)
- [ ] Collapsible: altura; galón gira 180° (`ui/collapsible.tsx:35-50`)
- [ ] Indicador del segmentado se desliza; la barra de criterios no anima (`ui/segmented-control.tsx`, `ui/acceptance-list.tsx:144-176`)
- [ ] Historia: detalles por `grid-template-rows` 0fr→1fr, filas de un merge entran con `starting:` −4 px, curvas aparecen, nodo pendiente gira (`ui/commit-history-row.tsx:249-258,321`, `ui/commit-graph-cell.tsx:70,86`)
- [ ] `starting:` es `@starting-style`: solo anima si el nodo se inserta de verdad; el motor DOM no debe recrear nodos al refrescar
- [ ] Punto "running": `animate-ping` 3 vueltas, reinicia al cambiar de estado (`ui/status-pill.tsx`, `ui/task-card-chips.tsx:79`)
- [ ] Esqueletos `animate-pulse`; spinner gira o late (`ui/skeleton.tsx`, `ui/spinner.tsx`)
- [ ] Barra de scroll: aparece al pasar o desplazar, se oculta a 600 ms (`ui/scroll-area-primitive.ts:92-96`)
- [ ] `prefers-reduced-motion`: regla global 0,01 ms y 1 iteración, más `motion-reduce:`; en JS, desplazamiento suave desactivado en pestañas (`index.css:479-505`, `ui/use-media-query.ts`, `ui/tabs-scroll.tsx`)
- [ ] `prefers-reduced-transparency` o sin `backdrop-filter`: opacidad 100 % (`index.css:867-912,1340-1368`)
- [ ] Tema `glass`: 60 % y desenfoque 20 px; `liquid`: 40 %, 12 px, bordes y brillos (`index.css:936-945,2297-2320`)
- [ ] `#eskais-liquid-lens`: el CSS lo contempla pero nadie inserta el SVG; no hace falta (`index.css:2338-2346`)
- [ ] `prefers-contrast: more`, `forced-colors`, impresión: solo CSS, valen si los ganchos se conservan (`index.css:1591,1677,1843`)
- [ ] Cortes de ancho: `narrow` ≤47.5rem; `sm` 40rem, `md` 48rem, `lg` 64rem; JS ≥75rem (Git en dos paneles); contenedor `agent-task-board` ≤75rem compacta la densidad; `Alert` por contenedor `@max-md` (`index.css:629,947`, `nf/git/hooks/use-wide.ts:3`, `ui/alert.tsx:67`)

## 8. Tests
Usan happy-dom + Testing Library sobre React: habrá que reescribir el arnés; las aserciones de DOM sirven casi tal cual. Total: **103 tests** en 17 ficheros.

| Fichero | Tests | Qué fija |
|---|---|---|
| `test/appearance-menu.test.tsx` | 6 | Menú, aplicación inmediata, guardado, script de primer pintado, valor desconocido |
| `test/branch-history.test.tsx` | 2 | Enlace del detalle a la pestaña Git con proyecto, repo y rama |
| `test/diff-files.test.ts` | 4 | Orden de ficheros del parche, grupos, rutas repetidas, grupo vacío |
| `test/git-tab.test.tsx` | 11 | Esqueleto con layout final, errores + Retry, sin seguimiento, selector de worktree y repo, HEAD elegido, aislamiento entre proyectos, commit vacío |
| `test/inbox-tab.test.tsx` | 6 | Grupos por coordinador, pregunta retirada, envío conjunto, enviadas, vacío, instantánea |
| `test/reject-dialog.test.tsx` | 5 | Comentario obligatorio, rechazo del servidor, tarea cambiada, sin Maximize |
| `test/task-board.test.tsx` | 3 | Reject sobrevive a un sondeo, aviso en tarjeta y detalle, resultado caducado |
| `test/task-changes-diff.test.tsx` | 6 | Truncados, árbol del diff, árbol fuera del scroll del diff, sin seguimiento |
| `test/task-changes-tree.test.tsx` | 3 | Árbol fijo a 390 px, abrir fichero, plegar |
| `test/task-detail-dialog.test.tsx` | 3 | Línea de git, Escape, botón de cierre |
| `test/task-evidence.test.tsx` | 1 | Último intento abierto, anteriores plegados |
| `test/task-git-data.test.ts` | 11 | Prefijo del proyecto, enlaces, totales, truncados, validación, errores |
| `test/task-notice.test.tsx` | 7 | Estados del aviso, reintento, instantánea, error |
| `test/telemetry-tab.test.tsx` | 7 | Sincronización: hora, en curso, fallo, omitida, nunca; POST con token |
| `test/worktree-pane-tree.test.tsx` | 1 | Árbol fijo del worktree a 390 px |
| `src/components/nf/git/git-model.test.ts` | 21 | URL, repos, commits, worktrees, upstream, árbol, primer fichero abrible |
| `scripts/page-checks.test.mjs` | 6 | Página autocontenida, sin unidades vh, marcador de datos, fuentes en línea, sin build de desarrollo |

- [ ] Apoyo: `test/dom.ts` (happy-dom, 1440×1000 por defecto, temporizadores nativos), `test/render.tsx`
- [ ] **Sin test**: gráficas, teclado del tablero, de tablas y del diff, visor, tooltips, virtualización, resaltado, grafo de commits, foco al cerrar, impresión, alto contraste. Fijarlos sobre la versión React antes de borrarla

## Riesgos para el port
1. **ui-sdk no está en el repo.** Foco, dismiss, colocación, presencia, tecleo y virtualización son suyos y aquí se infieren. Hay que leer el paquete instalado y grabar DOM y teclas de la página actual.
2. **CSS generado a partir del TSX.** `index.css:8-10` hace que Tailwind busque clases en `components`, `lib` y `main.tsx`. Al borrar esos ficheros, recompilar vaciaría la hoja, y `dist` no está en git: congelar el CSS compilado antes, y cada clase nueva exigirá añadirla a mano.
3. **Página única sin red.** Debe abrir desde `file://`: el wasm va en línea (base64, +33 %) y se compila desde bytes, sin `fetch` ni `instantiateStreaming`. `scripts/page-checks.mjs:5` rechaza cualquier texto `\d+vh` de la página, y un base64 grande puede contenerlo por azar: excluir el blob o codificarlo de otro modo.
4. **Intl desde wasm.** Formatos, plurales, zonas y orden con Collator necesitan puente a JS, con caché de formateadores; ordenar llamando a JS por comparación sale caro.
5. **Diff de código.** Virtualizado, dos capas de texto, selección, árbol sincronizado, medidas con ajuste de línea y buscar en página. Es la pieza más grande.
6. **Lezer.** Cinco gramáticas (JavaScript con cuatro dialectos); reescribirlas igual es inviable a corto plazo. Decidir entre un tokenizador propio con diferencias visibles o conservar lezer una temporada.
7. **recharts.** Marcas, omisión de etiquetas y teclado no están escritos en el repo; solo se comparan con capturas.
8. **Refresco cada 5 s.** Sin reconciliación con claves e identidad se pierden foco, scroll, selección de texto, borradores, diálogo abierto y animaciones de entrada.
9. **Foco y teclado virtual en móvil.** Hoja inferior, `visualViewport`, zonas seguras y devolución de foco entre modales anidados (`ui/use-dialog-viewport.ts`, `ui/use-dialog-focus.ts`).
10. **Unidades de texto.** Offsets de lezer, intralínea y recortes van en UTF-16; Blood con UTF-8 desplazaría tramos con acentos o emoji.
11. **API síncronas del navegador.** `preventDefault`, `clipboard` y apertura en `pointerdown` deben ocurrir dentro del mismo evento, no en una cola del puente.
12. **Datos guardados y URL.** Mismas claves y formatos, o se pierden borradores y enlaces guardados.

## Orden de port sugerido
Tamaño = líneas TS/TSX actuales del grupo; S <1.000, M 1.000–2.500, L >2.500. Lo marcado sin uso en la sección 1 no cuenta como trabajo.

1. **Base previa** (S): congelar CSS, capturas y grabaciones de DOM/teclado, tests que faltan, puente JS (DOM, eventos, fetch, Intl, almacenamiento, observadores, portapapeles).
2. **Lógica pura** (L, ~3.500): `board-data`, `git-model`, `task-git-data`, `inbox-model`, `lib/*` sin lo no usado. Sin DOM y con más tests: valida Blood pronto.
3. **Motor de vista y datos** (M): reconciliación con claves, almacén, consultas con sondeo y comparación por valor, reloj, URL, apariencia.
4. **Primitivas** (L, ~4.500 + lo de ui-sdk): botón, badge, tarjeta, spinner, tabs, segmentado, select, popover, tooltip, diálogo, collapsible, campos, área de scroll.
5. **Tasks** (L, ~5.000): columnas, tarjetas, filtros, Table, Backlog, teclado. Primera entrega útil.
6. **Detalle y revisión** (L, ~3.800): secciones, intentos, evidencia, visor, Approve/Reject.
7. **Inbox** (S, ~970).
8. **Telemetry** (M, ~1.200 + gráficas SVG propias y tabla ordenable).
9. **Listas y árboles virtualizados** (M, ~1.700): filas, buscar en página, árbol de ficheros.
10. **Historia de commits** (M, ~2.200): grafo, carriles, detalles, paginación.
11. **Diff** (L, ~3.500), primero sin color.
12. **Pestaña Git y cambios de la tarea** (M, ~1.900): une 9, 10 y 11.
13. **Resaltado** (tamaño según la decisión del riesgo 6).
14. **Cierre** (S): móvil, RTL, alto contraste, impresión, `page-checks`, retirar React.
