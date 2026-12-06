# @gridsay/mui-x-data-grid

The Gridsay prompt resolver for the MUI X Data Grid Premium AI Assistant. It replaces MUI's
`unstable_gridDefaultPromptResolver` in one line, sends your grid's switches, column limits and
current view with each question, and checks every answer before the grid applies it.

```sh
npm install @gridsay/mui-x-data-grid
```

MUI X Data Grid Premium is MUI's commercial product, not part of Gridsay's service. This helper is
compatible with it: peer dependency `@mui/x-data-grid-premium` 9.18 or a later 9.x release
(`^9.18.0`), tested with 9.18.0; other major versions are not tested. In a project on another
version, such as 9.17 or a future 10.x, npm 7 and later stop the install with an `ERESOLVE` error, and so does pnpm with strict peer dependencies on; otherwise pnpm and yarn warn. Earlier versions, 9.17 included, are not supported. You need your own MUI X Premium licence; without one, MUI shows its
watermark.

## What leaves the browser

With every question, the resolver posts to your `url`:

- the question and the conversation id;
- the column context the grid builds: each column's field, description, type and filter
  operators, and the columns the grid derives for pivoting. Pivoting on a column turns that column's values into column names (pivot on an id column, and the ids become column names), and the grid puts these names in its context even with data sampling off; the helper's own description leaves them out. Of any option list in this context, the helper sends only the first 500 options, and of each only its value and label, when its value is text, a number or a boolean; an option with any other value is left out and still counts toward the 500. Example values go only if you turn on
  the grid's `allowAiAssistantDataSampling` (the grid then picks values from random rows) or write
  `examples` on a column;
- with `apiRef`, the grid as it is now: the features you switched off (filtering, sorting,
  grouping, aggregation, pivoting, selection, and charts when no chart is active); per column,
  the limits you set (`filterable`, `sortable`, `groupable`, `pivotable` or `aggregable` set to `false`, and the names in `availableAggregationFunctions` as you wrote them); for `singleSelect` and `multiSelect` columns
  only, the value and label of each of the first 500 options, the same whether data sampling is
  on or off; and the filters (with the values typed or picked in them, when they are text, numbers, booleans or dates), sorting, grouping,
  aggregation and pivot. With showing and hiding columns switched on (see
  [below](#showing-and-hiding-columns)), also, of the columns a question can show or hide, those
  set to `hideable: false` and those hidden now;
- `additionalContext`, `privateMode`, `referenceId` and the entries of `features`, when you set them;
- in the headers: always `content-type: application/json` (your own `headers` can replace it),
  then your own `headers`, `x-api-key` when you set `publishableKey`, and
  `Authorization: Bearer …` with the end user's token when you set `getToken`.
  The helper calls `fetch` with its default credentials mode, so the browser adds your cookies
  only when `url` is on the page's own origin.

The helper sends no rows, row ids or selection of its own.

## Usage

```tsx
import { createPromptResolver } from '@gridsay/mui-x-data-grid';
import { DataGridPremium, GridAiAssistantPanel, useGridApiRef } from '@mui/x-data-grid-premium';
import { useMemo } from 'react';

const apiRef = useGridApiRef();
const onPrompt = useMemo(
  () => createPromptResolver({ url: '/api/ai-assistant', apiRef }),
  [apiRef],
);

<DataGridPremium
  apiRef={apiRef}
  rows={rows}
  columns={columns}
  aiAssistant
  onPrompt={onPrompt}
  slots={{ aiAssistantPanel: GridAiAssistantPanel }}
  showToolbar
/>;
```

`/api/ai-assistant` is your server route that adds your secret key and forwards to
`https://api.gridsay.com/api/v1/datagrid/prompt`; see
[the server-route quickstart](https://gridsay.com/docs/quickstart). To call the gateway straight
from the browser, pass that URL with a `publishableKey` and `getToken`; see
[browser keys](https://gridsay.com/docs/browser-keys).

| Option | Meaning |
|---|---|
| `url` | Required. Where the prompt is posted: your own route, or the Gridsay gateway. |
| `apiRef` | The grid's `apiRef`. With it, the helper describes the grid to the server and adapts answers to it. Without it, you still get answer checking and readable errors, but the helper cannot see the grid: an answer that leaves pivot mode can be overwritten (see [Versioning](#versioning)). With controlled state, such as `filterModel`, update it from the grid's change callbacks, or the panel reports answers the grid does not show. |
| `headers` | An object, or a function returning one (it may be async), added to each request. |
| `publishableKey` | A publishable key, sent as `x-api-key`. For calling the gateway from the browser. |
| `getToken` | Returns your end user's token, called for every request and sent as `Authorization: Bearer …`. If it throws or returns nothing (`null`, `undefined` or `''`, at once or from a promise), the prompt fails with "Sign in to use the assistant." (`unauthenticated_user`) and nothing is sent. |
| `additionalContext`, `privateMode`, `referenceId` | Sent in the request's `options`, as the stock resolver sends them. |
| `features` | What questions may change: `false` switches an ability off, `true` asks for one your key allows only when asked; see [Choosing what questions may change](#choosing-what-questions-may-change). `{ columnVisibility: true }` also lets questions show and hide columns; see [Showing and hiding columns](#showing-and-hiding-columns). |

## Errors

The resolver rejects with a `GridsayError`; the grid shows its `message` to your user as it is.
To log why, wrap the resolver and read the error's `code`, `status`, `retryAfter` and `detail`.
`code` is the gateway's (such as `quota_exceeded` or `rate_limited`) or one of the helper's own,
below. Compare codes, never messages: the messages may be reworded in a minor release. A code
the helper does not know, such as one the gateway adds later, arrives as it is, with the
gateway's `status` and sentence.

The helper's own failures, each code exported as `<NAME>_CODE` beside its sentence:

| `code` | Sentence | When |
|---|---|---|
| `unauthenticated_user` | `UNAUTHENTICATED_USER`: "Sign in to use the assistant." (or your route's own sentence) | `getToken` threw or returned nothing (nothing was sent), or the response was a 401 whose body names no other code. The same code the gateway sends. |
| `unexpected_error` | `INVALID_ANSWER`: "The assistant couldn't complete your request. Try again." | Your `headers` function threw, or something failed unexpectedly while the helper prepared the request or the answer; the original is in `cause`. The user sees this sentence, never the text of what was thrown. Also every question while `features` holds an entry Gridsay would answer with a 400: an unknown name, or a defined value other than `true` or `false`. Nothing is sent, and `detail` names the entry, such as `features: unknown name "chart"`. |
| `connection_failed` | `CONNECTION_FAILED`: "The connection was interrupted. Try again." | The request got no answer, or the answer was cut off. |
| `not_json` | `NOT_JSON`: "The assistant couldn't respond. Try again." | The response was not JSON (a 401 is `unauthenticated_user` instead). `status` 404 usually means `url` is wrong. |
| `invalid_answer` | `INVALID_ANSWER` | The response was not an answer the helper can read, or an error without a sentence of its own. |
| `cannot_apply` | `INVALID_ANSWER` | An answer that shows or hides columns could not be applied: a column it changes was removed or locked while the question was out, the grid was in pivot mode by the time it came, or the grid did not take the change (what it threw is in `cause`). The grid gets nothing else of that answer. After a throw the helper tries once to put the columns back; if that fails too, the columns can stay as the answer set them, in part or in whole. |

An error from the gateway keeps the gateway's own code, `status`, `retryAfter` and `detail`; a 401 that names no code keeps its sentence, `status` and `detail` but not `retryAfter`.

## What changes compared with the stock resolver

- **The server sees your grid.** Each request carries a snapshot: features you switched off
  (`disableColumnSorting`, `rowSelection={false}`, no active chart…), per-column limits
  (`filterable`, `sortable`, `groupable`, `pivotable`, `aggregable: false`,
  `availableAggregationFunctions`), singleSelect values and labels, and the filters, sorting,
  grouping, aggregation and pivot the user has now, including changes made by hand.
- **Answers are checked before the grid touches them.** A malformed answer leaves the grid as it
  was. End users see short messages instead of browser errors
  (see Errors). Messages from the server are shown as they are.
- **Top N selects rows that exist.** Asking for more rows than exist, or for rows spread over
  several pages, selects the rows that exist. With a data source, selection waits for the grid to
  announce the new rows, and selects nothing if it does not within 15 seconds.
- **Sorting a grouped column reorders the groups.** The sort is moved to the grouping column the
  grid generates (single or multiple grouping-column mode); other sorts are kept.
- **Leaving pivot mode** no longer brings back the grouping and aggregation from before the pivot.
- **A chart follow-up** keeps the aggregation it asked for.
- **Questions can show and hide columns,** once you switch it on. See
  [Showing and hiding columns](#showing-and-hiding-columns).
- **One prompt at a time.** A prompt sent while another is running on the same grid waits for it,
  for a bounded time, then is sent anyway; with `apiRef`, every resolver created for the same grid shares that line. If that time passes, both prompts are in flight and each answer is applied when it is ready,
  so the two can interleave. A failed prompt does not block the next one. The request itself has no
  time limit, as with MUI's own resolver; the helper's wait for a data source's rows ends after 15
  seconds. Each request carries exactly the conversation id the grid gave the prompt, as with MUI's
  own resolver: a prompt typed before the first answer of a new conversation starts its own
  conversation. When an app keeps `aiAssistantConversations` in its own state and a second resolver
  asks while an answer is being read, the grid writes that state from stale props: with MUI's own
  resolver and with this helper alike, the overlapping prompt is lost from the conversation; the
  difference is that with this helper the first prompt ends as successful instead of staying at
  "Processing…".

## Choosing what questions may change

Your key's settings in the Gridsay console decide what questions may change. `features` narrows or
reopens that for the grid. Each entry is one ability:

| Entry | A question may |
|---|---|
| `filtering` | change which rows pass the filters |
| `sorting` | change the sort order |
| `grouping` | group rows by a column |
| `aggregation` | set totals for groups |
| `pivoting` | make a pivot |
| `selection` | select the first rows |
| `charts` | fill the active chart |
| `columnVisibility` | show and hide columns |

- **An entry you leave out follows your key.** `false` switches the ability off for your users'
  questions. `true` asks for an ability your key allows only when asked; for one that is already
  on, it changes nothing.
- **Your key's Off always wins**: `true` does not switch on what your key switches off.
- **An ability the grid cannot use is unaffected by its entry.** `true` does not undo what you
  switched off on the grid (such as `disableColumnSorting`), nor give it a chart when none is
  active. Apart from `columnVisibility`, the helper describes the grid the same way with or
  without `features`.
- **`columnVisibility: true`** also lets questions show and hide columns (see
  [below](#showing-and-hiding-columns)); without it, or with `false`, they cannot.

Each question sends its boolean entries in `options.features`. A known entry set to `undefined`
counts as omitted. Without any entries, this option adds nothing to the request. If reading an
entry throws, the question fails before sending. As in 1.1.0, an unreadable `columnVisibility`
flag is skipped. Other entries still apply.

The grid passes the question, context and optional conversation ID to the resolver. To choose
features for subsequent questions, build a resolver with the new map. In this example, the orders
grid keeps charts off. Turning on grouping requests it for the questions that follow.

```tsx
const [grouping, setGrouping] = useState(false); // your switch beside the grid sets it
const onPrompt = useMemo(
  () =>
    createPromptResolver({
      url: '/api/ai-assistant',
      apiRef,
      features: grouping ? { charts: false, grouping: true } : { charts: false },
    }),
  [apiRef, grouping],
);
```

## Showing and hiding columns

Off unless you switch it on:

```ts
createPromptResolver({ url: '/api/ai-assistant', apiRef, features: { columnVisibility: true } });
```

A question can then show and hide columns: "hide the email column", "show the region column
again", "only show name and amount", "show all columns". The helper offers column visibility only
when all of these conditions hold.

- you pass `apiRef`, the grid is in the document, and its settings and current view could be read;
- the grid is not in pivot mode;
- the column panel is on (`disableColumnSelector` is not set);
- the grid has its column visibility model, as a plain object of booleans, and
  `setColumnVisibilityModel`, as 9.18.0 does;
- at most 500 of the grid's columns are hidden, its own (such as the checkbox column) included;
- at least one column a question can change can be hidden.

**Which columns a question can change.** The columns in the context the grid builds for the
question that are still in the grid when the question is asked, other than columns listed only as
derived from another for pivoting, the grid's own columns (checkbox, grouping, row reordering,
detail panel, tree data, formula row number), `actions` columns, and columns whose field is over
255 characters, contains the pivot separator `>->`, or is `__proto__`. Set `hideable: false` on a column, as you do to take it out of the column menu
and panel, and the helper never shows or hides it: "show all columns" leaves it hidden if it is.
Every other column can be shown, including columns your app starts hidden, such as through
`initialState`, and every column can be hidden. The lock holds for the helper's own changes: with
MUI's `useKeepGroupedColumnsHidden`, the grid itself shows a grouped column when an answer removes
its grouping, locked or not.

**How the change is made.** The helper changes the column visibility model itself, with one
`setColumnVisibilityModel` call, before it hands the rest of the answer to the grid. It changes only
what the answer changed compared with what the question sent, so a column you show or hide by hand
while the question is out stays as you left it. Just before it writes, it reads your columns again
and checks each column it would change: if one has been removed or locked while the question was
out, it changes nothing and the question fails with `cannot_apply`. An answer that names a column
the question did not offer, or that shows or hides columns and pivots too, is refused with
`invalid_answer`. If the grid is in pivot mode by the time the answer comes, the question fails with
`cannot_apply`. If the grid throws on the change, the helper tries once to put the columns back and
the question fails with `cannot_apply`, so the grid gets nothing else of the answer; if putting them
back fails too, the columns can stay as the answer set them, in part or in whole.

## When something goes wrong after the answer arrives

- **The grid refuses part of an answer.** The grid applies an answer itself, after the resolver
  returns it, one part after another (in 9.18: filters, pivot, grouping, aggregation, sorting,
  chart, selection). It has no rollback: if it throws partway, the parts before stay, and the
  panel shows the grid's own error text, not one of this helper's sentences. The helper's own
  steps come around that: it leaves pivot mode before returning an answer without a pivot, and
  selects the top rows a moment after, so pivot mode can already be off, and the top rows can
  still be selected, when the grid refuses the rest. Nothing undoes an answer; ask again or change
  the grid by hand.
- **The delayed top-rows selection fails.** It runs after the panel has shown the answer as
  applied, so its error cannot be shown there; the rows are simply not selected.
- **The grid is unmounted while a question is out.** If the grid unmounts or is replaced while a
  question is in flight, the answer is handled by MUI exactly as with MUI's own resolver; the
  helper's own steps are applied only to a grid that is still in the document. With React 19.3.1, a
  reply that arrives while the grid is hidden under `<Activity>` gets the same handling as from
  MUI's own resolver, and the helper's own steps (leaving pivot mode, rewriting a sort on a grouped
  column, the safe top-rows selection, waiting for a data source's rows, repairing a chart's
  aggregation) are skipped. The helper describes the grid after your `headers` and `getToken` have
  resolved, checking that it is in the document before each read and once more after the last, with
  nothing awaited between that check and the request; a grid that leaves the document after that
  moment, while the request is out, is described as it was then.
- **Part of the grid fails: an untested grid version, or a callback of yours.** Every call into the
  grid goes through one guarded path: reading its private API, its root props
  (`disableColumnFilter`, `disableColumnSorting`, `disableRowGrouping`, `disableAggregation`,
  `disablePivoting`, `rowSelection`, `rowGroupingColumnMode`, `dataSource`,
  `disableColumnSelector`) and its state (filters, sorting, row grouping, aggregation, pivot mode
  and model, the column definitions it keeps aside while pivoting, the active chart, whether rows
  are loading, the column visibility model), your column
  definitions and functions (`valueOptions`, `getOptionValue`, `getOptionLabel`, and what they
  return), and each of the helper's own steps on it (subscribing to its events, leaving pivot mode,
  keeping a chart's aggregation, selecting the top rows, showing and hiding columns). The one
  thing the helper does on a grid that has left the document is remove its own listeners. A part
  that is missing, in another shape, or throws is a failure. An error thrown by the grid or by your
  own callbacks (such as `onPivotActiveChange`) during these steps is reported in the console and
  the step is skipped: the question goes ahead with what could be read, and the steps that depend on
  a failed one are skipped too. Without the root props, or when pivot mode cannot be read or left,
  the helper skips moving a grouped column's sort to the grouping column, selecting the top rows
  (the grid is not asked to either: its own selection throws when asked for more rows than its
  filters leave) and keeping a chart's aggregation; it never selects rows of a page whose loading it
  could not see end. Every wait on the grid has a bound and always ends. The grid's current view is
  sent whole or not at all, so the server keeps the conversation's last answer rather than being
  told a part is empty. Showing and hiding columns is not skipped once offered: when the change an
  answer makes cannot be read or made, that question fails with `cannot_apply`.
- **The console warning.** Each part of the grid that fails is reported once per resolver, when
  the question that met it has settled, however it ended. The first question to meet a failure
  prints the full warning, naming every part it could not read or change, followed by each error
  it caught, so you see your own stack. A part that first fails on a later question prints one
  short line (the package, the part, "skipped", and the error). A part already reported is never
  reported again, so the output is bounded by the number of parts the helper touches, however many questions are asked. One exception: an `apiRef` whose `current` throws when read is reported at once, before the question settles, in a full warning of its own.
- **Reading your column definitions.** The helper reads your column definitions once, before the
  request (with showing and hiding columns on, once more before it shows or hides any), as MUI
  reads them: `valueOptions` called with `{ field }`, then `getOptionValue` and
  `getOptionLabel` once per option, each as a method of its column. If reading them throws, or the
  grid has left the page by the end of that read, the question is sent without a description and
  settles as MUI's resolver would; what was thrown is reported in the console. Nothing read from the
  grid refuses a question. With showing and hiding columns on, this holds for what is read before
  the request: a `hideable` (or `type`) that throws then is reported, the description is kept, and
  the question cannot show or hide columns; a column that cannot be read again when the answer
  arrives makes that answer fail with `cannot_apply`. Column definitions whose getters or functions throw only sometimes,
  return different values on each call, or change the grid while being read are outside what the
  helper supports. A change that makes nothing fail, such as a prop that keeps its name but changes
  its meaning, is not noticed.

## Known limits

- Grid-wide switches (`disable…`, `rowSelection`, `rowGroupingColumnMode`, `dataSource`) are not
  in the grid's public API. The helper reads them from the grid's internal props, tested with
  `@mui/x-data-grid-premium` 9.18.0. If a later version moves them, the helper warns once and
  skips its own steps that depend on them rather than guess (see above). An optional prop such as
  `dataSource` cannot be told apart from one that moved.
- With a data source, top N selects at most the rows of the loaded page.
- In single grouping-column mode, all group levels share one sort direction: the first grouped
  column in the sort decides it.
- While leaving pivot mode, the grid shows its pre-pivot state for a moment before the answer
  lands.
- The snapshot leaves out quick-filter text, filter values that are not text, numbers, booleans or
  dates, aggregation functions other than `avg`, `sum`, `min`, `max` and `size`, options past the
  500th, and options that `valueOptions` gives only for a row (it is called with `{ field }` only,
  as by MUI's own assistant).
- The assistant cannot create, remove or change the type of a chart; it only fills the active one.
- **Selecting the top rows** differs from MUI's own resolver: the helper selects the first rows that
  pass the filters and are not group rows, even inside a collapsed group, where MUI's selects the
  first visible rows, a group row included. The answer it returns, and the grid stores in the
  conversation, has `select: -1` in place of the number asked for.
- While pivoting, the helper sends the `groupable` and `aggregable` limits the grid has kept for
  each column; a column update made during the pivot should restate `groupable` and `aggregable`
  if it wants them kept.
- A chart's aggregation that you change by hand within half a second of an answer that set it is
  put back to the answer's.
- **Showing and hiding columns.** The change stays if the grid then refuses another part of the
  same answer: the helper makes it before the grid applies the rest, and nothing undoes it. With a
  controlled `columnVisibilityModel`, update it from `onColumnVisibilityModelChange`, or the grid
  keeps your columns while the panel reports the answer applied. The assistant panel has no entry
  for showing or hiding columns: in 9.18.0 it lists the other parts of the answer whenever they are
  not empty, such as a sort the grid already had.
- The description can be incomplete in three cases: an active filter whose operator needs no value
  and is past the column's 64th operator is left out; an option whose label is over 255 characters
  is left out and still counts toward the 500; an aggregation function name over 64 characters is
  left out and still counts toward the 32.
- The per-grid ordering holds when each grid has its own resolver and passes `apiRef`. Without
  `apiRef`, one resolver shared by two grids makes each wait for the other, and two resolvers on
  one grid do not wait for each other.
- A column whose field contains `>->` is treated as a pivot column and left out of the helper's
  description: its limits, and its filters, sorting, grouping, aggregation and pivot entries.
- With no `additionalContext`, the request's `options` is `{}`, where MUI's own resolver sends
  `additionalContext: ''`.
- Requests use the browser's default credentials mode (cookies only for the same origin). Put a
  cross-origin route's credentials in `headers` or `getToken`.

## Exports

Everything the package exports, and nothing else, is covered by the versioning rule below.

| Export | What it is |
|---|---|
| `createPromptResolver(options)` | Returns the grid's `onPrompt`. |
| `PromptResolver` (type) | The type of what `createPromptResolver` returns: `(prompt, context, conversationId?) => Promise<PromptData>`. |
| `PromptResolverOptions` (type) | The options in the table above. |
| `GridsayError` | The class every rejection is an instance of (see Errors). |
| `CONNECTION_FAILED`, `INVALID_ANSWER`, `NOT_JSON`, `UNAUTHENTICATED_USER` | The sentences (typed as `string`). |
| `CANNOT_APPLY_CODE`, `CONNECTION_FAILED_CODE`, `INVALID_ANSWER_CODE`, `NOT_JSON_CODE`, `UNAUTHENTICATED_USER_CODE`, `UNEXPECTED_ERROR_CODE` | The codes. |

Entry points: `@gridsay/mui-x-data-grid` (ESM, with its type declarations) and
`@gridsay/mui-x-data-grid/package.json` (the package's manifest, for tools that read it).

## Versioning

`@gridsay/mui-x-data-grid` follows semver from its first major release. It pins `@gridsay/core`
exactly. An app that imports `GridsayError` from `@gridsay/core` keeps that package at the version
this one pins (0.3.0 for 1.2.0), or imports it from `@gridsay/mui-x-data-grid`.

- **Codes are the contract; sentences are not.** Match on `error.code`. The sentences
  (`error.message`, and the exported `INVALID_ANSWER`, `CONNECTION_FAILED` and the others) are for
  people and may be reworded in a minor.
- **A major** for anything that breaks what this package exports, whether the change is here or in
  `@gridsay/core`: a removed or changed export, type, option or error code, or a new required
  method or prop on what it accepts from the grid (`apiRef`).
- **A minor** for what only adds: a new optional field on `GridsayError` or on an answer, a new
  option, a new error code.

**What this package promises.** It is tested with `@mui/x-data-grid-premium` 9.18.0. With that
version, `apiRef` passed, callbacks of yours that do not throw, and any controlled state (such as
`filterModel`) updated from the grid's change callbacks, an answer the panel shows as applied is what the grid shows, except a chart when no chart is active: the panel lists "Charts" among the applied changes, as with MUI's own resolver, while the grid has no chart to fill. Without `apiRef` the helper cannot see the grid: an answer that leaves pivot
mode can be overwritten when the grid restores what it showed before the pivot. With controlled
state your callbacks do not update, the grid keeps your state while the panel reports the answer
applied. An error thrown by the grid or by your own callbacks during the helper's own steps (reading
the grid, leaving pivot mode, selecting the top rows, keeping a chart's aggregation) is reported in the console and that step is skipped; when it is thrown while reading your column definitions, the question goes out without a description of the grid. While the grid
applies the answer itself, an error from your callbacks (such as `onSortModelChange`) is the grid's:
it stops the answer there, the panel shows its text, and the helper does not see it. On other grid
versions the behaviour is best effort and failures are reported the same way; a change that makes
nothing fail is not noticed.

Its own types (`PromptResolver`, what `apiRef` accepts) are declared in this package and do not
change with the grid; they accept what 9.18.0's types do, with `strict` and with
`exactOptionalPropertyTypes`.

To check this package's types against a release of the grid by hand, build it and run
`node packages/mui-x-data-grid/compat/check.mjs 9.18.0` (or `9` for the newest 9.x). It is not in
CI, because it installs MUI X Data Grid Premium, a commercial package.

`pnpm --filter @gridsay/mui-x-data-grid compare` runs each life-cycle scenario (unmount, a
replacement, a re-key, a ref swap, two resolvers, strict mode, `<Activity>`, a portal move) on a
real grid twice, with MUI's own resolver and with this helper, and checks that the grid, the
panel and your callbacks see the same; it is run by hand for the same reason.

Where this stands: [gridsay.com/features#status](https://gridsay.com/features#status). ESM only,
no runtime dependencies besides `@gridsay/core`.

Example: [`examples/mui-x-data-grid`](https://github.com/gridsay/gridsay/tree/main/examples/mui-x-data-grid).

Gridsay is an independent product, not affiliated with, sponsored or endorsed by MUI. MUI is a
trademark of its owner.

## Licence

MIT
