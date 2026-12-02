# @gridsay/ag-grid

The Gridsay adapter for AG Grid's AI Toolkit (AG Grid Enterprise, 34.3 and later; written against
36.x). AG Grid gives you a schema of the state your grid accepts and no model: this reads the
schema and the grid's state, posts them with the question, applies the answer with `setState`,
and gives you the sentence to show.

> **Early access.** The Gridsay endpoint for AG Grid (`/api/v1/aggrid/prompt`) is not open to
> customers yet. You can build against this package now; the endpoint and its price may change
> before it opens. Join the list at [gridsay.com/ag-grid](https://gridsay.com/ag-grid).

```sh
npm install @gridsay/ag-grid
```

No peer dependencies and nothing imported from AG Grid: the grid's API is described by shape, so
your own `GridApi` fits. The AI Toolkit is part of AG Grid Enterprise, a commercial package: you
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
was interrupted. Try again.", the server's own message for a limit or a refusal). Catch it and
show `error.message`.

| Option | Meaning |
|---|---|
| `url` | Required. Where the prompt is posted: your route, or `https://api.gridsay.com/api/v1/aggrid/prompt` with a `publishableKey`. |
| `schema` | Passed as it is to `getStructuredSchema`: `exclude` (`'aggregation'`, `'filter'`, `'sort'`, `'pivot'`, `'columnVisibility'`, `'columnSizing'`, `'rowGroup'`) and `columns` (a `description` and `includeSetValues` per column id). Descriptions and set values are sent to the server and the model. |
| `headers`, `publishableKey`, `getToken` | As in `@gridsay/mui-x-data-grid`. |
| `additionalContext`, `privateMode`, `referenceId` | Sent in the request's `options`. |

## How it behaves

- **Every question reads the grid again**: its schema and its state, so manual changes and
  follow-ups are seen. The conversation id from each answer is sent with the next question.
- **One question at a time.** `ask` and `undo` run in call order; each waits for earlier ones.
- **A refusal changes nothing.** When the answer leaves every section as it is, `setState` is not
  called, the grid is untouched and the sentence says why.
- **A grid that rejects the answer** is put back as it was and `ask` rejects.
- **`undo` puts back the sections the last answer changed**, leaving scroll, selection and
  anything else as they are now. It undoes one answer; it does not stack.
- Register both **AiToolkitModule and GridStateModule**. Without either, `ask` sends nothing and
  rejects with "The assistant can't read this grid's schema. Register AiToolkitModule and
  GridStateModule." (`NO_SCHEMA`), or the matching "state" message (`NO_STATE`).
- Missing or null pivot sections turn pivot mode off, including on undo, unless pivot is ignored.

## Status

0.1.0, early access: the package is complete and tested, and the endpoint it calls is not open to
customers yet. The API may change before 1.0. ESM only.

Example: [`examples/ag-grid`](https://github.com/gridsay/gridsay/tree/main/examples/ag-grid).

Not affiliated with or endorsed by MUI or AG Grid. MUI and AG Grid are trademarks of their
respective owners.

## Licence

MIT
