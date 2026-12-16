# Migrating to 0.3

0.3 renames props and exports, and drops every name that was marked `@deprecated`. No old name is accepted any more: nothing is aliased and nothing warns at runtime. An app that uses App SDK also follows `migrating-0.3.md` in the `eskais-app-sdk` skill.

1. Commit, then take the new files: `npx shadcn@latest add @eskais/<item>… --overwrite`, for every item you have. Items depend on each other, so update all of them at once rather than one by one.
2. If you edited a component's file, look at `git diff` and put your change back on the new file.
3. Run the type check. It finds almost every row below. It doesn't find a prop passed through a spread (`{...props}`) or from plain JavaScript, a class name in a string, or a key in a test's `toMatchObject`: search for those names.
4. Run the linter with the `lint-rules` item. `eskais/action-label` reads the button texts inside `labels` too, so a long one it didn't see before may show up.

Agent action names, `data-slot`s, CSS variables, URLs, saved views, drafts and stored settings keep their names and format.

## Labels

A component's own words are one `labels` object, merged over its defaults. A key with no default (a button that needs your copy) is required by its type. `aria-label`, titles, descriptions, `text` and labels for your data (`itemLabel`, `allLabel`, `roleLabel`) didn't move.

| Component                        | Before                                                                                            | After                                                                  |
| -------------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `ConfirmDialog`, `PillDialog`    | `confirmLabel="Delete"`                                                                           | `labels={{ confirm: "Delete" }}`                                       |
| `ConfirmDialog`                  | `cancelLabel="Keep"`                                                                              | `labels={{ confirm, cancel: "Keep" }}`                                 |
| `SettingsDangerAction`           | `confirmLabel`, `cancelLabel`                                                                     | `labels={{ confirm, cancel }}`                                         |
| `FormDialog`                     | `submitLabel`, `cancelLabel`, `pendingLabel`, `discardLabel`, `keepEditingLabel`, `requiredLabel` | `labels={{ submit, cancel, pending, discard, keepEditing, required }}` |
| `FormDialog` `reviewStep`        | `{ render, editLabel, confirmLabel }`                                                             | `{ render, labels: { edit, confirm } }`                                |
| `FormActions`                    | `submitLabel`, `pendingLabel`                                                                     | `labels={{ submit, pending }}`; `cancel` stays a prop                  |
| `Form`, `FormField`              | `requiredLabel`                                                                                   | `labels={{ required }}`                                                |
| `StepForm`, `StepDialog`         | `pendingLabel`, `requiredLabel`                                                                   | `labels={{ pending, required }}`, beside `next`, `back`, `submit`…     |
| `ActionForm`, `ActionFormDialog` | `submitLabel`                                                                                     | `labels={{ submit }}`                                                  |
| `ErrorState`                     | `retryLabel`, `detailsLabel`                                                                      | `labels={{ retry, details }}`                                          |
| `ConversationMessage`            | `retryLabel`                                                                                      | `labels={{ retry }}`                                                   |
| `AccountMenu`                    | `signOutLabel`                                                                                    | `labels={{ signOut }}`                                                 |
| `AccountMenu` `confirmSignOut`   | `{ title, confirmLabel, cancelLabel }`                                                            | `{ title, labels: { confirm, cancel } }`                               |
| `AuthPage`                       | `workingLabel`                                                                                    | `labels={{ working }}`                                                 |
| `SiteHeader`                     | `moreLabel`, `menuLabel`, `closeLabel`                                                            | `labels={{ more, menu, close }}`                                       |
| `MobileNav`                      | `moreLabel`                                                                                       | `labels={{ more }}`                                                    |
| `NavTenantSwitcher`              | `createLabel`                                                                                     | `labels={{ create }}`                                                  |
| `SearchField`                    | `clearLabel`                                                                                      | `labels={{ clear }}`                                                   |
| `FilterBar`, `FilterFields`      | `resetLabel`                                                                                      | `labels={{ reset }}`                                                   |
| `FileUpload`                     | `browseLabel`                                                                                     | `labels={{ browse }}`                                                  |
| `AttachmentThumb`                | `openLabel={(name) => …}`                                                                         | `labels={{ open: (name) => … }}`                                       |
| `Input` with `revealable`        | `revealLabel`                                                                                     | `labels={{ reveal }}`                                                  |
| `Link`                           | `newTabLabel`                                                                                     | `labels={{ newTab }}`                                                  |
| `ListItem`                       | `checkLabel`                                                                                      | `labels={{ check }}`                                                   |
| `MarkdownView`                   | `frontmatterLabel`, `taskLabel`                                                                   | `labels={{ frontmatter, task }}`                                       |
| `Hero`                           | `installLabel`                                                                                    | `labels={{ install }}`                                                 |
| `ToastStack`                     | `closeLabel`                                                                                      | `labels={{ close }}`                                                   |

## Selection

What is selected is `selected`, `defaultSelected` and `onSelectedChange`: an id or `null` for one, a list of ids for several. What is ticked with a `List`'s checkboxes is `checked`. `current` is where you are.

| Component                                     | Before                                                              | After                                                          |
| --------------------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------- |
| `MasterDetail`                                | `selectedId`, `defaultSelectedId`, `onSelectedIdChange`             | `selected`, `defaultSelected`, `onSelectedChange`              |
| `useMasterDetail()`, `renderList`'s state     | `selectedId`                                                        | `selected`                                                     |
| `AgentTaskBoard`                              | `selectedTaskId`, `defaultSelectedTaskId`, `onSelectTask`           | `selected`, `defaultSelected`, `onSelectedChange`              |
| `AgentTaskBoardRoot`                          | `selectedTaskId`, `defaultSelectedTaskId`, `onSelectedTaskIdChange` | `selected`, `defaultSelected`, `onSelectedChange`              |
| `AgentTaskBoardColumns`, `…Table`, `…Backlog` | `selectedTaskId`                                                    | `selected`; their `onSelectTask(id)` (a press on a card) stays |
| `DataTable`, `ServerDataTable`                | `selection`, `defaultSelection`, `onSelectionChange`                | `selected`, `defaultSelected`, `onSelectedChange`              |
| `ImageScan`                                   | `selectedRegion`, `defaultSelectedRegion`, `onSelectedRegionChange` | `selected`, `defaultSelected`, `onSelectedChange`              |
| `CommitHistory`                               | `onSelect`                                                          | `onSelectedChange`                                             |
| `List`, `ListSortableRows`                    | `checkedIds`, `onCheckedIdsChange`                                  | `checked`, `onCheckedChange`                                   |
| `ConversationList`                            | `currentId`                                                         | `current`                                                      |

A `Select` or `NativeSelect` offers its "none" choice with `emptyOption="Any status"`, where it took `clearable="Any status"`. `clearable` is a boolean on `DatePicker` only.

## States of work

A hook, a context or a controller answers `isLoading` (a first read, nothing to show yet), `isFetching` (any read in flight) and `isPending` (a write or an action in flight). A component's prop is the adjective alone: `loading`, `fetching`, `pending`.

| Where                                                                                         | Before           | After                |
| --------------------------------------------------------------------------------------------- | ---------------- | -------------------- |
| `useServerPage`, `useServerTotal`, `useServerInfinite`, `useServerQuery`, `useServerResource` | `fetching`       | `isFetching`         |
| `useServerPage`, `useServerInfinite`, `useServerQuery`, `useServerResource`                   | `polling`        | `isPolling`          |
| `useServerInfinite`                                                                           | `loadingMore`    | `isLoadingMore`      |
| `useSourceMutation`, `useTextDiff`                                                            | `pending`        | `isPending`          |
| `useFieldOptions`                                                                             | `loading`        | `isLoading`          |
| `useFormContext()`, `useFormField()`, the state `FormDialog`'s `reviewStep.editable` gets     | `pending`        | `isPending`          |
| An activity log store's snapshot                                                              | `busy`           | `isPending`          |
| `DataTable`                                                                                   | `busy`           | `fetching`           |
| `ConfirmDialog`, `PillDialog`                                                                 | `triggerPending` | `pending`            |
| `ResourceUpload`                                                                              | `onBusyChange`   | `onPendingChange`    |
| `ConversationMessage`                                                                         | `streaming`      | `status="streaming"` |

## Other props, exports and classes

| Item                               | Before                                                      | After                                                                     |
| ---------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------- |
| `alert`                            | `announce`                                                  | `live` (`role="alert"` for `warning` and `destructive`, else `status`)    |
| `badge`                            | `variant="success"` (or `warning`, `info`, `destructive`)   | `tone="success"`                                                          |
| `server-data`                      | `createDataClient({ retries })`                             | `createDataClient({ retry })`                                             |
| `server-data` (`use-server-query`) | `defineResource`, `Resource`, `ResourceDefinition`          | `defineServerResource`, `ServerResource`, `ServerResourceDefinition`      |
| `select`                           | `ChevronIcon`                                               | `ChevronDownIcon` from `lucide-react`                                     |
| `sidebar` (`sidebar-trigger`)      | `PanelIcon`                                                 | `PanelLeftIcon` from `lucide-react`                                       |
| `sidebar` (`sidebar-trigger`)      | `useNarrow`                                                 | `useMediaQuery` from `@/components/ui/use-media-query`                    |
| `form` (`form-messages`)           | a schema message `"minLength\|{\"min\":3}"`                 | `formIssueMessage("minLength", { min: 3 })`; a dotted key reads as before |
| `theme`                            | `p-surface`, `gap-surface`, any `*-surface` spacing utility | `p-inset-surface`, `gap-inset-surface`…                                   |
| `theme`                            | `--spacing-surface`                                         | `--spacing-inset-surface`                                                 |
| `use-dialog-focus`                 | `useKeepPageStill`, `useRecordOpener`, `useRecordFocusMove` | nothing: `DialogContent` and `DrawerContent` do it                        |

These exports had no use in the registry and are gone:

| Export                   | File                      | Instead                                                        |
| ------------------------ | ------------------------- | -------------------------------------------------------------- |
| `branchTones`            | `commit-branches`         | your own list of tones                                         |
| `nextSort`               | `data-table-model`        | `{ columnId, direction }`, as `onSortChange` gives it          |
| `isAbortError`           | `page-source`             | `error instanceof DOMException && error.name === "AbortError"` |
| `isLeaf`                 | `filter-ast`              | `"field" in node`                                              |
| `skyLikelihood`          | `sky-photo-mask`          | nothing                                                        |
| `projectPolygon`         | `live-sky-camera`         | nothing                                                        |
| `renderMarkdown`         | `markdown-view-blocks`    | `<MarkdownView markdown />`                                    |
| `redEndHue`, `violetHue` | `prism-picker-optics`     | nothing                                                        |
| `toUrlRouter`, `pathOf`  | `resource-kit`            | the App SDK router adapter's own members                       |
| `reasonOf`               | `resource-kit`            | `refusalReason` from `@eskais/app-sdk`                         |
| `relationContext`        | `resource-kit`            | `relationContext` from `@eskais/app-sdk/react`                 |
| `downloadCsv`            | `resource-import-preview` | `saveFile(blob, name)` from `@eskais/app-sdk`                  |

`targetRow` moved from `resource-action-entry` to `resource-kit`, `dateLabels` from `resource-field-controls` to `resource-kit`, and the `ExporterOption` type from `resource-table-toolbar` to `resource-export`.

## Behaviour

- `Sidebar` and `SidebarTrigger` turn into the drawer at 760px, the theme's `narrow:` breakpoint, where they did at 767px. `narrowQuery="(max-width: 767px)"` on both keeps the old width.
- `DialogBody` keeps `gap-inline` of vertical padding so a focus ring isn't clipped, and takes it back with its margins. A `pt-*` or `pb-*` of yours replaces that padding.
