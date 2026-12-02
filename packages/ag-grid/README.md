# @gridsay/ag-grid

The Gridsay adapter for AG Grid's AI Toolkit (AG Grid Enterprise, 34.3 and later; written against
36.x). AG Grid gives you a schema of the state your grid accepts and no model: this reads the
schema and the grid's state, posts them with the question, applies the answer with `setState`,
and gives you the sentence to show.

> **Early access.** The Gridsay endpoint for AG Grid (`/api/v1/aggrid/prompt`) answers requests
> today, and they use your credits. It is not supported yet, and its behaviour and price may
> change. Join the early-access list at [gridsay.com/ag-grid](https://gridsay.com/ag-grid).

```sh
npm install @gridsay/ag-grid
```

No peer dependencies and nothing imported from AG Grid: the grid's API is described by shape, so
your own `GridApi` fits. A hand-written stand-in for the grid, such as a test double, needs
`getColumn` as well as the state and schema methods. The AI Toolkit is part of AG Grid Enterprise, a commercial package: you
need your own AG Grid licence, and the grid shows AG Grid's watermark and console notice without
one.

## Usage

```ts
import { createAgGridAssistant } from '@gridsay/ag-grid';

// `api` is the grid's API, from `onGridReady` or `createGrid`.
// Register AiToolkitModule and GridStateModule.
const { ask, undo } = createAgGridAssistant(api, {
  url: '/api/ag-grid', // your route, which adds your secret key and forwards to Gridsay
  schema: { columns: { country: { description: 'Where the order ships', includeSetValues: true } } },
});

const sentence = await ask('orders over 500 from Germany, newest first'); // show it to the user
const restored = await undo(); // false when there is nothing to undo
```

`ask` rejects with a sentence for the end user ("Sign in to use the assistant.", "The connection
was interrupted. Try again.", or the server's own message when it turns the question down: a limit
reached, or a question it cannot apply to this grid). Catch it and show `error.message`.

| Option | Meaning |
|---|---|
| `url` | Required. Where the prompt is posted: your route, or `https://api.gridsay.com/api/v1/aggrid/prompt` with a `publishableKey`. |
| `schema` | Passed as it is to `getStructuredSchema`: `exclude` (`'aggregation'`, `'filter'`, `'sort'`, `'pivot'`, `'columnVisibility'`, `'columnSizing'`, `'rowGroup'`) and `columns` (a `description` and `includeSetValues` per column id). Descriptions and set values are sent to the server and the model. |
| `headers`, `publishableKey`, `getToken` | As in `@gridsay/mui-x-data-grid`. |
| `additionalContext`, `privateMode`, `referenceId` | Sent in the request's `options`. |

## Errors

`ask` rejects with a `GridsayError`: show its `message` to your user, and read its `code` (such as
`quota_exceeded` or `rate_limited`), `status`, `retryAfter` and `detail` to see why.

## How it behaves

- **Every question reads the grid again**: its schema and its state, so manual changes and
  follow-ups are seen. The conversation id from each answer is sent with the next question. On a
  very wide grid a follow-up may see only the latest exchange.
- **One question at a time.** `ask` and `undo` run in call order; each waits for earlier ones.
- **An answer that changes nothing leaves the grid alone.** When the answer leaves every section
  as it is, `setState` is not called, `undo` still puts back the answer before it, and the
  sentence says why.
- **A grid that rejects the answer** is put back as it was and `ask` rejects.
- **`undo` puts back the sections the last answer changed**, leaving scroll, selection and
  anything else as they are now. It undoes one answer; it does not stack.
- Register both **AiToolkitModule and GridStateModule**. Without either, `ask` sends nothing and
  rejects with "The assistant can't read this grid's schema. Register AiToolkitModule and
  GridStateModule." (`NO_SCHEMA`), or the matching "state" message (`NO_STATE`).
- Missing or null pivot sections turn pivot mode off, including on undo, unless pivot is ignored.
- **Pivot mode.** There AG Grid builds the schema from the pivot result columns and, when they
  cannot group or pivot, leaves out `pivot` and `rowGroup`. The helper sends those two sections as
  it last read them outside pivot mode, keeping only the columns the grid still has and that still
  allow grouping or pivoting (`getColumn`), so "turn the pivot off" and "start over" can be
  answered. Filters, visibility and widths still name only the pivot result columns there, and a
  grid that opens in pivot mode has no earlier sections until it leaves it once (by undo or your
  own reset).

## Status

0.1.0, early access: the package is complete and tested; the endpoint it calls answers today but
is not supported yet, and its behaviour and price may change. The package API may change before
1.0. ESM only.

Example: [`examples/ag-grid`](https://github.com/gridsay/gridsay/tree/main/examples/ag-grid).

Not affiliated with or endorsed by MUI or AG Grid. MUI and AG Grid are trademarks of their
respective owners.

## Licence

MIT
