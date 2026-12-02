# @gridsay/mui-x-data-grid

The Gridsay prompt resolver for the MUI X Data Grid Premium AI Assistant. It replaces MUI's
`unstable_gridDefaultPromptResolver` in one line, sends your grid's switches, column limits and
current view with each question, and checks every answer before the grid applies it.

```sh
npm install @gridsay/mui-x-data-grid
```

Peer dependency: `@mui/x-data-grid-premium` 9.18 or a later 9.x release (`^9.18.0`); other major
versions are not tested. Data Grid Premium is a commercial MUI package: you need your own MUI X licence, and the grid shows MUI's watermark without one.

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
| `apiRef` | The grid's `apiRef`. With it, the helper describes the grid to the server and adapts answers to it. Without it, you still get answer checking and readable errors. |
| `headers` | An object, or a function returning one (it may be async), added to each request. |
| `publishableKey` | A publishable key, sent as `x-api-key`. For calling the gateway from the browser. |
| `getToken` | Returns your end user's token, called for every request and sent as `Authorization: Bearer …`. If it throws or returns nothing (`null`, `undefined` or `''`, at once or from a promise), the prompt fails with "Sign in to use the assistant." (`unauthenticated_user`) and nothing is sent. |
| `additionalContext`, `privateMode`, `referenceId` | Sent in the request's `options`, as the stock resolver sends them. |

## Errors

The resolver rejects with a `GridsayError`; the grid shows its `message` to your user as it is.
To log why, wrap the resolver and read the error's `code`, `status`, `retryAfter` and `detail`.
`code` is the gateway's (such as `quota_exceeded` or `rate_limited`) or one of the helper's own,
below. Compare codes, never messages: the messages may change.

The helper's own failures, each code exported as `<NAME>_CODE` beside its sentence:

| `code` | Sentence | When |
|---|---|---|
| `unauthenticated_user` | `UNAUTHENTICATED_USER`: "Sign in to use the assistant." (or your route's own sentence) | `getToken` threw or returned nothing (nothing was sent), or the response was a 401 whose body names no other code. The same code the gateway sends. |
| `unexpected_error` | `INVALID_ANSWER`: "The assistant couldn't complete your request. Try again." | Your `headers` function threw. The user sees this sentence, never the text of what it threw; the original is in `cause`. |
| `connection_failed` | `CONNECTION_FAILED`: "The connection was interrupted. Try again." | The request got no answer, or the answer was cut off. |
| `not_json` | `NOT_JSON`: "The assistant couldn't respond. Try again." | The response was not JSON (a 401 is `unauthenticated_user` instead). `status` 404 usually means `url` is wrong. |
| `invalid_answer` | `INVALID_ANSWER` | The response was not an answer the helper can read, or an error without a sentence of its own. |

An error from the gateway keeps the gateway's own code, `status`, `retryAfter` and `detail`.

## What changes compared with the stock resolver

- **The server sees your grid.** Each request carries a snapshot: features you switched off
  (`disableColumnSorting`, `rowSelection={false}`, no active chart…), per-column limits
  (`filterable`, `sortable`, `groupable`, `pivotable`, `aggregable: false`,
  `availableAggregationFunctions`), singleSelect values and labels, and the filters, sorting,
  grouping, aggregation and pivot the user has now, including changes made by hand.
- **Answers are checked before the grid touches them.** A malformed answer leaves the grid as it
  was. End users see short messages instead of browser errors
  (see Errors). Messages from the server are shown as they are.
- **Top N works.** Asking for more rows than exist, or for rows spread over several pages, selects
  the rows that exist. With a data source, selection waits for the new rows.
- **Sorting a grouped column reorders the groups.** The sort is moved to the grouping column the
  grid generates (single or multiple grouping-column mode); other sorts are kept.
- **Leaving pivot mode** no longer brings back the grouping and aggregation from before the pivot.
- **A chart follow-up** keeps the aggregation it asked for.
- **One prompt at a time.** A prompt sent while another is running waits for it, so a follow-up
  always builds on the previous answer.

## Limits

- Grid-wide switches (`disable…`, `rowSelection`, `rowGroupingColumnMode`, `dataSource`) are not
  in the grid's public API. The helper reads them from the grid's internal props, tested with
  `@mui/x-data-grid-premium` 9.18. If a later version moves them, the helper treats every feature
  as switched on.
- With a data source, top N selects at most the rows of the loaded page.
- In single grouping-column mode, all group levels share one sort direction: the first grouped
  column in the sort decides it.
- While leaving pivot mode, the grid shows its pre-pivot state for a moment before the answer
  lands.
- The snapshot leaves out quick-filter text, filter values that are not text, numbers, booleans
  or dates, aggregation functions other than `avg`, `sum`, `min`, `max` and `size`, and
  singleSelect options computed from a row.
- The assistant cannot create, remove or change the type of a chart; it only fills the active one.
- Requests use the browser's default credentials mode (cookies only for the same origin). Put a
  cross-origin route's credentials in `headers` or `getToken`.

## Status

0.1.0. Where this stands:
[gridsay.com/features#status](https://gridsay.com/features#status). The API may change before 1.0.
ESM only, no runtime dependencies besides `@gridsay/core`.

Example: [`examples/mui-x-data-grid`](https://github.com/gridsay/gridsay/tree/main/examples/mui-x-data-grid).

Gridsay is an independent product, not affiliated with, sponsored or endorsed by MUI. MUI is a
trademark of its owner.

## Licence

MIT
