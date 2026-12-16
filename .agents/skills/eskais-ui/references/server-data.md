# Server data

Tables, lists and comboboxes over any backend, with no app around them.

**In an app, use App SDK first.** Screens over data (an admin or back office, CRUD, lists with filters against an API, records and forms, permissions, sign-in against a backend) go to the `eskais-app-sdk` skill, even when the first step is small. App SDK sits on these layers: `ResourceTable` is a `ServerDataTable`, `ResourceList` a `ServerList`, `ResourceCombobox` a `ServerCombobox`, on the same query cache, and `fromPageSource` turns a source from here into its service. This page is for the lone case: one table, list or combobox over a custom source in a page that has no resources.

- Decide the data layer in the first step that touches data; later steps build on it.
- Don't mix the two for the same records: a `useServerQuery` beside a resource skips its session scope, permissions, error policy and refreshes.
- Two names differ. Here, `defineServerResource({ key, fetch })` declares one cached query. App SDK's `defineResource<T>()({ key, schema, service })` declares a kind of record.

Four layers, each its own registry item:

| Layer                 | Item                                                                                                                   | What it is                                                                                         |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Contract and adapters | `page-source`, an adapter item per backend                                                                             | `PageSource`, `PageRequest`, `PageResult`; an adapter per paging style; `createPageController`     |
| Filters               | `filter-schema`, a dialect item per query language                                                                     | `defineFilters`, `FilterValues`, the canonical AST, serializers, the URL codec, `parseFilterInput` |
| Data layer            | `server-data`                                                                                                          | Hooks on TanStack Query 5 with return types of their own, `DataProvider`                           |
| UI                    | `server-data-table`, `server-list`, `server-combobox`, `filter-search`, `filter-chips`, `filter-panel`, `filter-field` | Components built on the hooks                                                                      |

`url-state` is a router-agnostic URL adapter (`historyUrlState`, `hashUrlState`, `memoryUrlState`, `useUrlState`) that the table uses and other screens can share; `routerUrlState(router)` goes through a `UrlRouter` from `url-router` (`hashRouter()`, `historyRouter()` or your router's own API wrapped in `{ read, navigate, href, subscribe }`), so a router that owns the URL keeps it.

## 1. Wrap the endpoint in a source

Pick the adapter for how the backend pages. Each adapter is a registry item of its own (the Item column below), so add only the one your backend speaks: `npx shadcn@latest add @eskais/page-source-rest`. `server-data-table` and the other components bring `page-source` but no adapter. Adapters never fetch: they build the call and read the answer. For a protocol none of them covers, build a source with the kit in `page-source`: `adapterSource`, `pageNumberOf`, `cursorPositionOf`, `appendParams`, `writeSort` and `restCallOf`.

```ts
import { readJson } from "@/lib/page-source"
import { pagedSource } from "@/lib/page-source-rest"

const tasks = pagedSource<Task, TaskFilter>({
  key: ["tasks"], // every query of this source starts with it
  getId: (task) => task.id,
  base: 1, // 0 for 0-based pages
  params: (filter) => wireParams(filter), // a serializer's output, see 2
  request: ({ query, signal }) => fetch(`/api/tasks?${query}`, { signal }).then(readJson),
  read: (raw) => ({ items: raw.data, total: raw.meta.total }), // when the body isn't { items, total }
})
```

| Backend           | Adapter                                                            | Request                                             | Response read                                          | Item                 |
| ----------------- | ------------------------------------------------------------------ | --------------------------------------------------- | ------------------------------------------------------ | -------------------- |
| `?page=&size=`    | `pagedSource({ base })`                                            | `page`, `size`, `sort`                              | `{ items, total?, hasMore? }` or `read`                | `page-source-rest`   |
| `?offset=&limit=` | `offsetSource`, or `pagedSource({ pageStyle: PageStyle.offset })`  | `offset`, `limit`                                   | same                                                   | `page-source-rest`   |
| Opaque cursors    | `cursorSource`                                                     | `cursor` forward, `before` backward, `limit`        | `{ items, nextCursor, prevCursor, hasMore }`           | `page-source-cursor` |
| Keyset            | `cursorSource({ keyset: { cursor: (row) => key } })`               | asks for one more row than the page                 | builds cursors from the first and last row             | `page-source-cursor` |
| GraphQL Relay     | `relaySource({ connection })`                                      | `first`/`after` or `last`/`before`                  | `edges` (or `nodes`), `pageInfo`, `totalCount`         | `page-source-relay`  |
| RFC 8288 `Link`   | `linkHeaderSource({ position })`                                   | `page`, `per_page`, or follows the links            | the body as rows, `next`/`prev`/`last` from the header | `page-source-link`   |
| Spring `Page<T>`  | `springPageSource`                                                 | `page` (0-based), `size`, `sort=field,asc` repeated | `content`, `totalElements`, or `PagedModel`'s `page`   | `page-source-spring` |
| Spring `Slice<T>` | `springSliceSource`                                                | same                                                | `content`, `last`, `first`                             | `page-source-spring` |
| Memory            | `arraySource(items, { filter, search, sort, delay, fail, count })` | none                                                | pages the array; honours abort                         | `page-source`        |

`sortStyle` writes the sort: `SortStyle.comma` (`sort=name,asc`, repeated, the default), `SortStyle.dot` (`sort=name.asc,id.desc`), `SortStyle.sign` (`sort=name,-id`), `SortStyle.pair` (`sortField=name&sortOrder=asc`, the first column only unless `sortRepeat`; `sortParam`, `orderParam` and `sortDirections: { asc: "ASC", desc: "DESC" }` rename it) or a function. These match `createUrlCodec`'s `grammar` (`page: { style: UrlPageStyle.offset }`, `sort: { syntax: UrlSortSyntax.pair }`) and App SDK's query grammar, so the table's URL and the request read alike. An offset answer shorter than the limit while `hasMore` or the total says rows follow came from the backend's cap: the adapter asks for the rest of the page from where it stopped. `fetchTotal` (any adapter's option) counts separately; the hooks run it as its own query.

Effect, without a dependency: `request: ({ query, signal }) => Effect.runPromise(program(query), { signal })`.

## 2. Declare the filters

```ts
const taskFilters = defineFilters({
  q: { kind: "text", label: "Search" }, // { param: "q" } by default
  title: { kind: "text", label: "Title", search: { fields: ["title", "body"], op: "contains" } },
  status: { kind: "options", label: "Status", multiple: true, options },
  archived: { kind: "boolean", label: "Archived" },
  points: { kind: "number", label: "Points", operators: ["eq", "gte", "lte", "between"] },
  due: { kind: "date", label: "Due", op: "lte" },
  created: { kind: "dateRange", label: "Created", field: "createdAt" },
  owner: remoteOption({ label: "Owner", source: people, getLabel: (person) => person.name }),
})
type TaskFilter = FilterValues<typeof taskFilters>
```

- Keys and `field` names are the whitelist; `toFilterAst(schema, values)` only ever uses them, and serializers refuse any other field (pass `fields: schemaFields(schema)` to check a hand-built filter).
- `toFilterAst` joins active values with `and`. Text fields mapped to a param stay out of it: send `searchTerms(schema, values)` beside it.
- `$where` adds an expression with `or`/`not` groups, checked against the schema's fields.
- A date range's end is inclusive (`lte`); `end: "next-day"` sends `lt` the day after for date-time columns.

| Wire format   | Serializer                                                            | Grammar          | Use for                            | Item             |
| ------------- | --------------------------------------------------------------------- | ---------------- | ---------------------------------- | ---------------- |
| Flat params   | `queryParams(ast, { style: "suffix" \| "dto" \| "bracket", arrays })` | `and` only       | DTOs, json-server, Django filters  | `filter-schema`  |
| RSQL / FIQL   | `rsql(ast, { isNull })`                                               | and, or, nesting | rsql-jpa-specification and similar | `filter-rsql`    |
| OData         | `odata(ast, { inOperator })`                                          | full             | ASP.NET OData, SAP                 | `filter-odata`   |
| Spring Filter | `springFilter(ast, { module, like })`                                 | and, or, not     | turkraft/springfilter              | `filter-spring`  |
| JSON          | `jsonAst(ast)`                                                        | full             | a POST body                        | `filter-schema`  |
| GraphQL       | `graphqlWhere(ast, { dialect: "hasura" \| "prisma" })`                | typed            | Hasura, Prisma                     | `filter-graphql` |
| Search only   | `searchOnly(schema, values, { param })`                               | text             | a `q` endpoint                     | `filter-schema`  |

`queryParams`, `jsonAst` and `searchOnly` come with `filter-schema`; each query language is an item of its own (the Item column), so add only the one your server reads: `npx shadcn@latest add @eskais/filter-rsql`.

Every serializer escapes for its grammar, or throws `FilterSerializeError` for what it can't write safely (a wildcard inside a text match, `NaN`, a date OData can't write). Dates: `dates: "iso" | "iso-date" | "epoch-ms" | (value) => string`, ISO 8601 by default, from strings, `Date` (in UTC) or Temporal values.

## 3. Put it on screen

```tsx
<ServerDataTable
  label="Tasks"
  source={tasks}
  columns={[{ id: "title", header: "Title", cell: (task) => task.title, sortField: "title" }]}
  filters={taskFilters}
  filterUi="chips"
  urlState={hashUrlState()}
  labels={{ errorTitle: "Couldn't load tasks", retry: "Try again", emptyTitle: "No tasks match" }}
/>
```

- `navigation="auto"` (default): page numbers with an exact total, previous and next with an estimate or only `hasMore`, load more for a cursor; `"infinite"` loads at the end too.
- `pageSize` 25, `pageSizes` `[10, 25, 50, 100]`, capped by the source's `maxPageSize`. `sortMode="multi"`: Shift+click adds a column.
- `filterUi`: `"search"` (default with a text field), `"chips"`, `"panel"`, or `"bar"`: every filter always visible above the table, each a labelled control (`FilterFields`), a choice applied as it changes and a typed text or number on Enter or blur, and a reset button while one is set (`labels.chips.reset` names it); or `toolbar` with your own composition of `FilterSearch`, `FilterChips`, `FilterFields`, `FilterPanelTrigger`, which find the schema and controller from the table. `labels.selectRow` and `labels.selectAll` name the selection checkboxes.
- `urlState={{ adapter, grammar }}` reads and writes a URL another app or spec fixed, with `createUrlCodec`'s `grammar` (from `url-grammar`, the shape of App SDK's `QueryGrammar`): per-param `name`, `encode` and `decode`, `search`, `sort: { syntax, aliases, repeat }` and `page: { base, name, size }`, or a `preset` (`"app"`, `"rest"`, `"spring"`). `page: { style: UrlPageStyle.offset }` writes `offset=50&limit=25` and reads an offset inside a page as that page; `sort: { syntax: UrlSortSyntax.pair, directions: { asc: "ASC", desc: "DESC" } }` writes `sortField=name&sortOrder=ASC`, the first column only unless `repeat: true` writes a pair per column, and reads the words in any case (`name` and `order` rename the two params).
- To drive it from outside: `const { state, controller } = usePageController(source, options)` and pass `controller`.
- `ServerList` (infinite list of `ListItem` rows) and `ServerCombobox` (remote options, `multiple` chips) follow the same rules.
- `DocumentQuickOpen source={notes} getItem={(note) => ({ value: note.id, label: note.title, description: note.folder, snippet: note.match })} onOpen` takes the same source for a notes app's Ctrl/Cmd+P: the query goes out as `filter.q`, debounced, a newer one aborts the last, the server's matches and order are kept (a note found by its body shows although its title lacks the query) and the next page loads at the end. `snippet` is the passage your search matched, as plain text: it shows under the title on up to two lines with each word of the query marked, and agents read it with the label. A search that isn't a `PageSource` passes `items`, `filter={false}`, `onQueryChange` and `status` instead.

## Hooks without a component

```tsx
const page = useServerPage(tasks, state.request) // items, status, isFetching, isPolling, previous, total, navigation, error, retry
const more = useServerInfinite(tasks, { filter, sort, size: 25 }) // items, loadMore, hasMore, isLoadingMore

// A resource that isn't paged: a detail, a snapshot, a short list. Same shape, with `data`.
// import { useServerQuery } from "@/components/ui/use-server-query"
const detail = useServerQuery([...tasks.key, "detail", id], ({ signal }) => api.task(id, { signal }), {
  enabled, // default true
  staleTime, // the client's default otherwise
  keepPrevious, // default false: a detail never shows another id's data
  placeholder, // shown before the first load, never cached
  select, // (task) => task.title: data is the selection, memoised; the cache keeps the whole answer
  seeds, // (task) => [taskSummary.seed(task.id, summaryOf(task))]: fill other resources from this answer
})

// A resource two screens read: declare it once, so both share key, fetch and options.
// import { defineServerResource, useServerResource } from "@/components/ui/use-server-query"
const taskSummary = defineServerResource({
  key: (id: string) => [...tasks.key, "summary", id],
  fetch: (id: string, { signal }) => api.taskSummary(id, { signal }),
  staleTime: 60_000,
})
const taskDetail = defineServerResource({
  key: (id: string) => [...tasks.key, "detail", id],
  fetch: (id: string, { signal }) => api.task(id, { signal }),
  seeds: (task) => [taskSummary.seed(task.id, summaryOf(task))], // `seed` checks the data's type
})
const summary = useServerResource(taskSummary, id, { select: (s) => s.title })
```

- Put a resource's key under its source's key, so `useInvalidateSource(tasks)` and `useSourceMutation({ source: tasks })` reach it. `fetch` must not resolve to `undefined` (use `null`).
- Seed instead of calling `setQueryData` in a fetch: `seeds` skips an aborted fetch, writes resources nothing has mounted, and never overwrites data written after the fetch started.
- `useSourceMutation` refreshes the key after the change by default. `optimistic: (items, variables) => items` shows it before and rolls back on failure. `refreshOnError: false` adds no read after a failed command (the rollback still happens).
- When the server answers with the saved state, write it instead of refreshing: `settleItems: (items, saved) => items.map((t) => (t.id === saved.id ? saved : t))` for page and infinite queries (totals stay), `settle: (saved, variables, current) => (current?.id === saved.id ? saved : undefined)` for each `useServerQuery` (`undefined` leaves it). They reach every cached query under the key, mounted or not (one filled by `setQueryData` or `seeds` too). Each written query's read in flight is cancelled first; nothing is requested; the rest of the key is marked stale (a read already in flight restarts). A failure still refreshes, unless `refreshOnError: false`.
- `useInvalidateSource(tasks, { throwOnError: true })` (or `invalidate({ throwOnError: true })`) rejects on a failed reload: `invalidate().catch(() => toast.error("Couldn't reload"))`. By default it resolves.
- Every reload the hooks make (`useInvalidateSource`, a mutation's refresh, the restart after `settle`) restarts any read in flight under the key, a first load included: its signal aborts, the query stays pending without an error, and its late answer is dropped. `client.invalidateQueries` joins a first load in flight instead, so it can show the answer from before the write: invalidate through the hooks.
- `scope: { id }` runs mutations with that id one at a time, in call order, across hooks; each waits for the one before to settle, its refresh included. A failure doesn't stop the queue: to stop at the first, set a flag in `onError` and reject in `mutationFn` when it's set. `mutationKey` finds them with `useMutationState`.

## Patch: a change the app learned of elsewhere

When the server says what changed outside a mutation (a push event, a socket message, another request's answer), write it without a request:

```ts
// import { patchSource, usePatchSource } from "@/components/ui/use-server-data"
const patch = usePatchSource<Task, Task>(tasks)
await patch({
  items: (rows) => rows.map((t) => (t.id === saved.id ? saved : t)), // pages and infinite lists; totals stay
  resource: (current) => (current?.id === saved.id ? saved : undefined), // other queries; undefined leaves one alone
})
await patch(changes, { refetch: true }) // also reload the key; resolves once the shown queries reloaded
await patch(changes, { inFlight: "cancel" }) // a written query's read in flight stops instead of restarting
await patch(changes, { awaitRestarted: true, throwOnError: true }) // waits for the restarted reads; rejects if one fails
patchSource(client, tasks, changes) // outside React, on the app's client
const { written, cancelled, restarted, refetched } = await patch(changes) // what it did, by query key
```

- It reaches every cached query under the key, mounted or not. A read in flight whose query the patch writes, and any first read (no data to patch yet), is cancelled silently and started again in the same batch, with or without `refetch`, so an answer sent before the change never lands, the request count stays the same and nothing stays pending. Reads of queries it leaves alone go on.
- `inFlight` picks what happens to a read in flight under a query the patch writes: `"restart"` (default) as above, or `"cancel"`, which keeps the patch and leaves the query not fetching, as a mutation's `settle` does, without a mutation. The cancelled read's late answer is dropped and nothing shows an error. A first read the patch writes nothing into restarts either way, since its query would otherwise stay pending.
- `awaitRestarted: true` resolves once every read the patch restarted has settled, following each query through later restarts (another patch, an invalidation) to its latest read, and starts no read itself. With `throwOnError` it rejects with the first failure (the query function's own error, after retries); an aborted read never counts. A later `inFlight: "cancel"` patch settles it with the written data. Use it with `refetch: false` for a resource whose every read overwrites per-item ETags: it waits for the reads that would happen anyway, where `refetch: true` adds one. Never await the query's `promise` for this: a restart rejects it with a silent `CancelledError`.
- With `refetch: true`, the reload restarts every read in flight under the key, so the patch doesn't restart them first (no request is sent and aborted at once). `awaitRestarted` then waits for the same reads, restarted by the reload.
- Without `refetch` nothing new is requested and the patched queries count as fresh. A patch is what the server holds now; for an unconfirmed change use `useSourceMutation`'s `optimistic`.
- The call resolves with lists of query keys: `written` (the queries it wrote), `cancelled` (whose read it stopped, `inFlight: "cancel"`), `restarted` (whose read it started again: a written query's under `"restart"`, a first read it left empty under either, every read in flight under the key with `refetch`) and `refetched` (queries the `refetch` reload read that weren't reading; a shown cancelled query is in both). A read ran again when `restarted` or `refetched` isn't empty, so clear an error banner on that rather than on `isFetching` before the patch. `awaitRestarted` waits for exactly `restarted`. Ignoring the result works as before; a variable typed `Promise<void>` needs `Promise<unknown>`.

## Hold: cancel now, write later

When a screen fetches the answer itself (another request than the query's on a first load) and then writes it, stop the reads first:

```ts
// import { holdSource, useHoldSource } from "@/components/ui/use-server-data"
const hold = useHoldSource<Task, Task>(tasks)
const held = hold() // cancels the reads in flight under tasks now; the hooks' reads wait
try {
  const task = await api.openTask(id)
  await held.patch({ resource: (current, queryKey) => (queryKey[2] === id ? task : undefined) })
} catch (error) {
  held.release() // the paused reads run; after the patch has ended the hold it does nothing
  throw error
}
holdSource<Task, Task>(client, tasks) // outside React
```

- A paused read shows as fetching and sends nothing; one the hold cancelled waits as one, so a first load stays pending and fetching. Reads a mount, focus, reconnect, `retry` or invalidation starts during the hold wait too, deduplicated.
- `held.patch(changes, { refetch, awaitRestarted, throwOnError })` is a patch with `inFlight: "cancel"`: each written query keeps the answer and its paused read is dropped without a request (a first load takes the caller's value); every other paused read runs then and is in `restarted`. Options apply after the hold ends, so `refetch` isn't paused.
- `held.release()` lets every paused read run once (a first load with its own query function) and does nothing once the hold has ended. The hook releases its component's holds on unmount; a `patch` after the end still writes, as a cancelling patch. `held.active` says whether it is open, `held.cancelled` lists the reads it stopped.
- Holds nest and overlap: a read waits for every hold over its key. A read the hooks don't own (`prefetchQuery`) can't wait: the hold cancels it and starts it again when it ends, unless the patch writes it.
- No request is added: a cancelled or paused read gets the caller's answer or runs once at the end. Only a read in flight at the start that the hold then lets run is sent twice, the first aborted.
- A handle rather than `patch(…, { firstLoad: fetcher })`: the cancel must happen before the caller's own request, the answer decides what to write, and the caller may decide not to write at all.

## Reload on focus, reconnect and mount

`refetchOnWindowFocus`, `refetchOnReconnect`, `refetchOnMount`: `true` reloads a stale query on the event, `"always"` a fresh one too, `false` never. Defaults on `createDataClient` (no reload on focus; reload a stale query on mount, and on reconnect unless `networkMode: "always"`, as TanStack); per hook on `useServerQuery`, `defineServerResource`, `useServerResource` (the call wins over the definition), `useServerPage`, `useServerInfinite` and `useServerTotal` (a page's total follows the page).

```ts
createDataClient({ refetchOnWindowFocus: true })
useServerQuery(key, fetch, { refetchOnWindowFocus: "always" })
const editable = defineServerResource({ key, fetch, refetchOnWindowFocus: false, refetchOnReconnect: false })
```

Never reload a resource whose reads overwrite per-item ETags (or versions) a later write sends back: a read on focus or reconnect during an edit swaps in an ETag for a version the person never saw, and the save that should conflict overwrites it. Turn both off on its `defineServerResource` (TanStack reloads a query when any reader asks to, so set it where every screen gets it) and write saves back with `settle` or `patch`.

## Polling

`refetchInterval` reloads a query every so many ms while it's shown: on `useServerQuery`, `useServerResource`, `useServerPage` and `useServerInfinite` (a number, `false`, or a function of the hook's state), and as a number on `ServerDataTable` and `ServerList`. Default off, with no timer set.

```ts
// Ask every 2 s while the login is pending; stop once it isn't.
const login = useServerQuery([...auth.key, "login", attempt], ({ signal }) => api.loginStatus(attempt, { signal }), {
  refetchInterval: (state) => (state.data?.status === "pending" ? 2000 : false),
})
<ServerList aria-label="Jobs" source={jobs} refetchInterval={10_000} refetchIntervalInBackground {...rest} />
```

- Don't hand-write a timer that calls `retry` or invalidates: the option never overlaps requests, pauses with the tab, and shares one timer per key.
- The next poll counts from when the last read settled, so requests never stack; any other read of the query (a mutation's refresh, a patch, `retry`) pushes it back, and a hold pauses it like any read.
- It stops while the document is hidden (TanStack's `focusManager`, `visibilitychange`) and, visible again, reloads at once when an interval went by. `refetchIntervalInBackground: true` keeps it going.
- A poll is a background refresh: data stays, `isFetching` and `isPolling` are true, `status` stays `success`. A failed poll follows the retry rules and keeps the last data beside the error; a function can stop on `state.status === "error"`.
- A poll the server rate limits (a 429, or App SDK's `rate-limited`) isn't an error: the data stays as a `success`, and the next poll waits for the `Retry-After` the error carries (App SDK's `retryAt`, a `headers` object with `Retry-After`, or `retryAfter` in seconds), then polls at the interval again. Throw an error with `status: 429` and `headers` from your fetch so it can read the wait; `rateLimitedUntil(error)` from `server-data-poll` reads it for your own UI.
- Hooks that read the same key share one timer at the shortest interval any of them asks for; it stops when the last unmounts or changes key, and a new key starts its own.
- The table and list don't mark rows busy or say "Loading…" for a poll. With your own status, leave polls out: `fetching={page.isFetching && !page.isPolling}`.
- A page or infinite list polls its separate total (`fetchTotal`) at the same interval; an infinite list reloads every loaded page.

## Offline

TanStack's default `networkMode: "online"` pauses reads and writes after the browser's `offline` event: a page stays pending and never reaches its error state. For a local backend (Electron IPC, localhost) or an app with its own offline UI:

```ts
createDataClient({ networkMode: "always" }) // queries and mutations
useServerQuery(key, fetch, { networkMode: "always" }) // or per hook: resources, page, infinite, total, useSourceMutation
```

## Typed errors

`error` is `unknown` by default. Type it app-wide with TanStack's `Register`, or per call after the data type:

```ts
declare module "@tanstack/react-query" {
  interface Register {
    defaultError: ApiError // every hook's error: ApiError | null
  }
}

useServerQuery<Task, ApiError>(key, fetch) // useServerPage<T, F, E>, useServerInfinite<T, F, E>, useSourceMutation<…, E>
```

## Retries

`createDataClient({ retry, retryDelay })`. A number keeps the 4xx rule; `false` never retries; a function decides alone. Default: two retries for anything without a 4xx `status` (fetch's network failure is a `TypeError` with no status). When your errors carry no status (IPC, domain or parse errors), retry only what may pass:

```ts
createDataClient({ retry: (failures, error) => failures < 3 && isTransientError(error) }) // TypeError, 408, 425, 429, 5xx
```

Mutations never retry.

## Testing

Results reach React through TanStack Query's `notifyManager`, scheduled with `setTimeout(0)` after the query settles, so a test that awaits one `act()` can still see the previous state. In the test setup:

```ts
import { notifyManager } from "@tanstack/react-query"

notifyManager.setScheduler(queueMicrotask)
```

Or wait with `findBy…`/`waitFor`. Back the screen with `arraySource(fixtures, { key, delay, fail })` and a `DataProvider client={createDataClient({ retry: 0 })}` so an error shows at once.

## Locale

Counts, page sizes and the chips' numbers and dates follow the page's `<html lang>` (`useLocale` from `locale`); pass `locale` to `ServerDataTable`, `ServerList`, `FilterChips`, `FilterPanel`, `FilterField` or `ServerCombobox` to override it. A date-only value (`2026-01-31`) is shown as the day it names, whatever the viewer's time zone. Your own `labels.range(range, locale)` receives the locale.

## Footer

The footer's status says the rows shown, "Showing 1–20 of 21" (`labels.range`). `footer={ServerDataTableFooter.page}` on `ServerDataTable` (and on App SDK's `ResourceTable`) says the page instead, "Page 1 of 2" (`labels.pageOf`), or "Page 3" without an exact total. Both get `{ from, to, total, page, pageCount }` and the locale, so `labels={{ pageOf: ({ page = 1, pageCount }) => `Página ${page} de ${pageCount}` }}` translates it; `ResourceTable` takes the words from the data layer's language. Loading more always shows the range. A one-page table keeps its pagination with both steps off; an empty one shows none.

## Guarantees to keep

- Never empty while loading or after an error; the previous page's rows stay (`aria-busy`) while the next loads.
- A polite status says "Showing 21–40 of 312" (or "Page 2 of 16" with `footer={ServerDataTableFooter.page}`) after each load and "Loading…" only past 400 ms, never for a poll.
- Focus stays on the control pressed (pagination, Load more); row navigation restarts at the first row without moving focus.
- Agents: `sortBy`/`setPage` on the table, `filter(field, value)`/`clearFilters()` on the "{label} filters" group, `select(id)` on a list, Load more by name.

## Defaults

| Option         | Default                                                                         |
| -------------- | ------------------------------------------------------------------------------- |
| Sort           | `single`; `multi` adds with Shift+click                                         |
| Text search    | `{ param: "q" }`, 250 ms debounce                                               |
| Totals         | from capabilities and the response, plus `fetchTotal`; `navigation="auto"`      |
| URL history    | `replace`; `push`, `push-page`                                                  |
| URL format     | readable fields; one encoded `f` param for `or` groups                          |
| Page size      | 25 of `[10, 25, 50, 100]`, capped by `maxPageSize`                              |
| Mutations      | `useSourceMutation` invalidates `source.key`; `optimistic`, `settle` on request |
| Dates          | ISO 8601                                                                        |
| Query client   | the app's; a shared default, or `DataProvider`                                  |
| Query defaults | keep previous data, 2 retries except 4xx, `staleTime` 30 s, no refetch on focus |
| Refetch        | stale queries on mount and reconnect (not with `networkMode: "always"`)         |
| Polling        | off; `refetchInterval` paused while hidden unless `refetchIntervalInBackground` |
| Network mode   | TanStack's `online`: paused while the browser is offline                        |
