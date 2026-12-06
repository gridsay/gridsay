# @gridsay/ag-grid

An adapter between AG Grid's AI Toolkit and Gridsay. It contains no AG Grid code: you install AG Grid yourself, under your own AG Grid licence.

Your users ask the grid in plain words: "orders over 500 from Germany, newest first". The helper sends the question, the grid's schema and its state to Gridsay, applies the answer with `setState`, and gives you one sentence to show. Where this stands: [gridsay.com/features#status](https://gridsay.com/features#status). More: [gridsay.com/product/ag-grid](https://gridsay.com/product/ag-grid).

## Before you start

- **AG Grid 36.x.** This is written for 36.x and checked against AG Grid 36.0.0 and the newest 36.x. Older versions are not tested.
- **Your own AG Grid Enterprise licence.** AG Grid's AI features need it. Without a licence key, AG Grid prints a notice in the console and may show a watermark.
- **What leaves the browser.** With every question, and with no opt-in, the helper sends the question, the grid's schema and the grid's whole state from `getState()`. The state can hold the values in your filters and the ids of selected and expanded rows; if your `getRowId` builds ids from row data, that data goes too. `schema.exclude` and `includeSetValues: false` limit the schema, not the state. Column descriptions and set values (which come from your rows) go only if you ask for them in `schema.columns`.
- **A Gridsay secret key.** Create one in the Gridsay console, under Keys. It stays on your server.

## From nothing to a first answer

### 1. Install

```sh
npm install @gridsay/ag-grid ag-grid-community ag-grid-enterprise
```

For React, add `ag-grid-react`.

### 2. Register the AG Grid modules

The helper reads the grid through two modules: `AiToolkitModule` from `ag-grid-enterprise` and `GridStateModule` from `ag-grid-community`. Register them with the modules your grid already uses (`AllEnterpriseModule` includes both). The assistant can only filter a column that has a filter, with its filter's module registered: the example below filters numbers and text, so it registers those two as well.

```ts
import {
  GridStateModule,
  ModuleRegistry,
  NumberFilterModule,
  TextFilterModule,
} from 'ag-grid-community';
import { AiToolkitModule } from 'ag-grid-enterprise';

ModuleRegistry.registerModules([GridStateModule, AiToolkitModule, NumberFilterModule, TextFilterModule]);
```

### 3. Add a server route

The route adds your secret key and refuses callers who are not signed in. Anyone who can reach it spends your credits, so keep the check. This one is for Next.js, at `app/api/ag-grid/route.ts`; any server can do the same.

```ts
// Replace with your app's own sign-in check, such as a session cookie. As written it refuses everyone.
const isSignedIn = async (_request: Request) => false;

export async function POST(request: Request) {
  if (!(await isSignedIn(request))) {
    return Response.json(
      { ok: false, code: 'unauthenticated_user', message: 'Sign in to use the assistant.' },
      { status: 401 },
    );
  }
  const response = await fetch('https://api.gridsay.com/api/v1/aggrid/prompt', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.GRIDSAY_SECRET_KEY ?? '' },
    body: await request.text(),
    redirect: 'error', // never send the key on to a redirect target
  });
  return new Response(response.body, { status: response.status, headers: { 'content-type': 'application/json' } });
}
```

Put the key in `.env.local` as `GRIDSAY_SECRET_KEY`. Never put it in the browser.

To try it on your own machine, let the route through only in development, as the example's `authorize.ts` does. Put your real check back before you deploy.

```ts
const isSignedIn = async (_request: Request) => process.env.NODE_ENV === 'development';
```

### 4. Wire the helper to the grid

Create the assistant once, when the grid is ready.

React:

```tsx
import { type AgGridAssistant, createAgGridAssistant } from '@gridsay/ag-grid';
import type { ColDef } from 'ag-grid-community';
import { AgGridReact } from 'ag-grid-react';
import { useRef } from 'react';

type Order = { country: string; amount: number; date: string };

// A column the assistant may filter needs a filter; sorting is on by default.
const columnDefs: ColDef<Order>[] = [
  { field: 'country', filter: 'agTextColumnFilter' },
  { field: 'amount', filter: 'agNumberColumnFilter' },
  { field: 'date' },
];

export function Orders({ rowData }: { rowData: Order[] }) {
  const assistant = useRef<AgGridAssistant | null>(null);
  return (
    <>
      <AgGridReact
        rowData={rowData}
        columnDefs={columnDefs}
        onGridReady={(event) => {
          assistant.current = createAgGridAssistant(event.api, { url: '/api/ag-grid' });
        }}
      />
      <button
        type="button"
        onClick={async () => {
          const answer = await assistant.current?.ask('orders over 500 from Germany');
          if (answer) alert(answer.explanation);
        }}
      >
        Ask
      </button>
    </>
  );
}
```

Plain JavaScript:

```js
import { createAgGridAssistant } from '@gridsay/ag-grid';
import { createGrid } from 'ag-grid-community';

// `rowData` and `columnDefs` are your own.
const api = createGrid(document.querySelector('#grid'), { rowData, columnDefs });
const { ask, undo } = createAgGridAssistant(api, { url: '/api/ag-grid' });
```

### 5. Ask

```js
const { explanation } = await ask('orders over 500 from Germany, newest first'); // show it to the user
const restored = await undo(); // false when there is nothing to undo
```

The grid changes, and `explanation` says what changed. Each answer's conversation goes with the next question, so "only the paid ones" builds on the last answer. To start a new conversation, create a new assistant.

### 6. See a refusal

When the assistant cannot do what was asked, or something goes wrong, `ask` rejects with a `GridsayError`. Its `message` is always a sentence you can show your user. The rest is for you.

```ts
import { GridsayError } from '@gridsay/ag-grid';

try {
  showToUser((await ask('make a chart of orders by country')).explanation);
} catch (error) {
  if (!(error instanceof GridsayError)) throw error;
  showToUser(error.message); // for a question the assistant declines: its own sentence
  console.warn(error.status, error.code, error.retryAfter, error.detail);
}
```

Show `error.message` to your user; tell failures apart by `error.code`, never by the message, because messages may be reworded in a minor release.

A declined question has `status` 422 and `code` `query_not_understood`, and the grid is unchanged. A caller your route turns away gets `status` 401, `code` `unauthenticated_user` and the sentence your route sent, "Sign in to use the assistant." above.

## Options

`createAgGridAssistant(api, options)` returns `{ ask, undo }`. `ask(question)` resolves with an `AgGridAnswer`, `{ explanation }`; `undo()` resolves with `true`, or `false` when there is nothing to undo.

| Option | Meaning |
|---|---|
| `url` | Required. Where the question is posted: your route. To call Gridsay from the browser with a publishable key, use `https://api.gridsay.com/api/v1/aggrid/prompt`; the key needs your site's origin and a way to identify end users, both set in the console. |
| `schema` | Passed as it is to `getStructuredSchema`: `exclude` (`'aggregation'`, `'filter'`, `'sort'`, `'pivot'`, `'columnVisibility'`, `'columnSizing'`, `'rowGroup'`) and `columns` (a `description` and `includeSetValues` per column id). |
| `headers` | Extra request headers, or a function that returns them. |
| `publishableKey`, `getToken` | For calling Gridsay from the browser. `publishableKey` is sent as `x-api-key`; `getToken` returns the signed-in user's token, sent as a bearer token, or nothing (`null` or `undefined`, at once or from a promise) when they are signed out. |
| `additionalContext` | Extra text for the assistant about your grid. |
| `privateMode` | Gridsay stores counters only, never the question or the answer. |
| `referenceId` | Your id for the end user. |

## Errors

What `ask` meets. Compare `error.code`, never `error.message`.

From Gridsay, with the server's own `code` and `status`:

| Error | Cause | Fix |
|---|---|---|
| 400 `invalid_request` | Gridsay could not read the request: the schema or state is too large or is not what the grid produces, or the question or `additionalContext` is too long. `error.detail` says which. | Forward the body unchanged from your route. Shorten the text, or leave sections out with `schema: { exclude: [...] }`. |
| 413 `context_too_large` | The question, schema and state together are more than the assistant accepts. Read `error.detail` for the limit you reached and what to shorten. | Leave sections out with `schema.exclude`, send fewer columns, shorter descriptions or fewer set values (`includeSetValues`). Not charged. |
| 429 `rate_limited` | A limit on your key or your user was reached, or the assistant is busy. | Wait `error.retryAfter` seconds when it is set, then ask again. Not charged. |
| 502 `upstream_unavailable` | The model service failed, or its answer did not fit your grid. | Ask again. If one question keeps failing, reword it. Not charged. |

A refused question that reached the model (422) is charged; a failed one (502) is not.

From the helper itself, with no gateway involved. Each code is exported as `<NAME>_CODE` beside its sentence (`NO_SCHEMA_CODE` beside `NO_SCHEMA`, and so on):

| `code` | Sentence | Cause | Fix |
|---|---|---|---|
| `no_schema` | `NO_SCHEMA`: "The assistant can't read this grid's schema. Register AiToolkitModule and GridStateModule." | The grid gave no schema. Nothing was sent. | Register both modules (step 2). |
| `no_state` | `NO_STATE`: "The assistant can't read this grid's state. Register AiToolkitModule and GridStateModule." | The grid gave no state. Nothing was sent. | Register both modules (step 2). |
| `cannot_apply` | `INVALID_ANSWER`: "The assistant couldn't complete your request. Try again." | The grid refused the answer in `setState`, or (from `undo`) refused what undo puts back. The helper tries to put the grid back, but a grid that refuses partway can keep some changes. What the grid threw is in `error.cause`. | Ask again, or call `undo`. If it repeats, read `error.cause`. |
| `unauthenticated_user` | `UNAUTHENTICATED_USER`: "Sign in to use the assistant." (or your route's own sentence) | `getToken` threw or returned nothing (nothing was sent), or the response was a 401 whose body names no other code. The same code the gateway sends. | Sign the user in, or fix `getToken` or your route's sign-in check. |
| `unexpected_error` | `INVALID_ANSWER` | Your `headers` function threw, or reading or serialising the grid's schema or state threw. Nothing was sent. What was thrown is in `error.cause`. | Fix `headers`, or read `error.cause`. |
| `connection_failed` | `CONNECTION_FAILED`: "The connection was interrupted. Try again." | The request did not get an answer, or the answer was cut off. `error.status` is set when a response arrived. | Check that your route is running, then ask again. |
| `not_json` | `NOT_JSON`: "The assistant couldn't respond. Try again." | The response was not JSON (a 401 is `unauthenticated_user` instead). `error.status` 404 usually means a wrong route path. | Check `url` and your route. |
| `invalid_answer` | `INVALID_ANSWER` | The response was not an answer the helper can read, or an error without a sentence of its own. | Make your route return Gridsay's response unchanged. |

A 401 from your own route has status 401 and code `unauthenticated_user`, unless its body names another code.

## How it behaves

- **Every question reads the grid again**: its schema and state, so manual changes and follow-ups are seen. On a very wide grid a follow-up may see only the latest exchange.
- **One question at a time.** `ask` and `undo` run in call order.
- **A question changes only what the schema offers.** Gridsay checks each answer against the schema, and lists the sections the schema leaves out in `propertiesToIgnore`, so `setState` leaves them as they are. To keep the questions on a page from changing the sort, for example, leave it out with `schema: { exclude: ['sort'] }`. This is how a page narrows what questions may change on AG Grid; this package has no `features` option.
- **An answer that changes nothing leaves the grid alone.** `setState` is not called, and `explanation` says why.
- **Applying an answer and undoing are best effort.** When the grid refuses an answer partway, `ask` rejects with `cannot_apply` and the helper puts back the state from before the question. If the grid refuses that too, some of the answer's changes can remain, and `undo` tries again to put that state back.
- **`undo` puts back the sections the last answer changed**, leaving scroll, selection and anything else as they are now. It undoes one answer; it does not stack.
- **A failed `undo`** rejects with `cannot_apply`. Some sections may already be back; it keeps its snapshot, so calling `undo` again retries it. After a question that failed before reaching the grid, `undo` puts back the last answer that was applied.
- **What is sent.** With every question, and with no opt-in, the helper sends the question, the grid's schema and the grid's whole state from `getState()`. The state can hold the values in your filters and the ids of selected and expanded rows; if your `getRowId` builds ids from row data, that data goes too. `schema.exclude` and `includeSetValues: false` limit the schema, not the state. Column descriptions and set values (which come from your rows) go only if you ask for them in `schema.columns`.

## Pivot mode

In pivot mode AG Grid builds the schema from the pivot result columns and, when they cannot group or pivot, leaves out `pivot` and `rowGroup`. The helper sends those two sections as it last read them outside pivot mode, keeping only the columns the grid still has and that still allow grouping or pivoting. So "turn the pivot off" and "start over" work.

What it cannot do: in pivot mode, filters, visibility and widths name only the pivot result columns. A grid that opens in pivot mode has no earlier sections until it leaves pivot mode once.

## Versioning

`@gridsay/ag-grid` follows semver from 1.0.0. It pins `@gridsay/core` exactly.

- **Codes are the contract; sentences are not.** Match on `error.code`. The sentences (`error.message`, and the exported `NO_SCHEMA`, `INVALID_ANSWER` and the others) are for people and may be reworded in a minor.
- **A major** for anything that breaks what this package exports, whether the change is here or in `@gridsay/core`: a removed or changed export, type, option or error code, or a new required method on `AgGridApi`.
- **A minor** for what only adds: a new optional field on `GridsayError` or on an answer, a new option, a new error code.

## Licence and attribution

This package is MIT licensed.

AG Grid is a trademark of AG Grid Ltd. Gridsay is an independent product, not affiliated with, sponsored or endorsed by AG Grid Ltd.

A runnable example: [examples/ag-grid](https://github.com/gridsay/gridsay/tree/main/examples/ag-grid).
