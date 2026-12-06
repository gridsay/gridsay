# @gridsay/core

What the Gridsay table packages share: the error they reject with, the sentences they show your
users, and the types of what they send to Gridsay and get back. You rarely install it yourself:
each table package depends on it and re-exports what you need.

```sh
npm install @gridsay/core
```

## Usage

```ts
import { GridsayError, UNAUTHENTICATED_USER_CODE } from '@gridsay/core';

try {
  await assistant.ask('orders over 500 from Germany');
} catch (error) {
  if (error instanceof GridsayError && error.code === 'rate_limited') {
    console.warn(`Rate limited; retry in ${error.retryAfter} s. ${error.detail ?? ''}`);
  }
  if (error instanceof GridsayError && error.code === UNAUTHENTICATED_USER_CODE) askToSignIn();
  showToUser(error instanceof Error ? error.message : String(error));
}
```

Show `message` to your user. Tell failures apart by `code`, never by `message`: the messages may change.

| Export | What it is |
|---|---|
| `GridsayError` | What every table package rejects with. `message` is a sentence for your end user. `code` is the gateway's code (such as `quota_exceeded` or `rate_limited`) or one of the helpers' own, listed below; compare codes, never messages. `status` (the HTTP status), `retryAfter` (seconds) and `detail` (for you, never for end users) are set when they are known. |
| `UNAUTHENTICATED_USER`, `CONNECTION_FAILED`, `NOT_JSON`, `INVALID_ANSWER` | The sentences the helpers reject with when the gateway did not send its own. |
| `UNAUTHENTICATED_USER_CODE`, `CONNECTION_FAILED_CODE`, `NOT_JSON_CODE`, `INVALID_ANSWER_CODE`, `UNEXPECTED_ERROR_CODE`, `CANNOT_APPLY_CODE` | The helpers' own codes, exported as `<NAME>_CODE`. `UNAUTHENTICATED_USER_CODE` is also the gateway's own code for the same thing, so one check covers both. |
| `RequestOptions`, `RequestHeaders` | The options every helper takes: `headers`, `publishableKey`, `getToken`, `additionalContext`, `privateMode`, `referenceId`. `getToken` returns the user's token, or nothing (`null` or `undefined`, at once or from a promise) when they are signed out. |
| `Features` | What a question may change: one optional `true` or `false` per ability (`filtering`, `sorting`, `grouping`, `aggregation`, `pivoting`, `selection`, `charts`, `columnVisibility`). The `features` option of `@gridsay/tanstack-table` and `@gridsay/mui-x-data-grid`, sent as `options.features`. |
| `PromptRequest`, `PromptData`, `GridSnapshot`, `AgGridPromptRequest`, `AgGridPromptData`, … | The types of the requests and answers. |

## The helpers' own failures

A failure that comes from the gateway keeps the gateway's `code`, `status`, `retryAfter` and `detail`. A failure the helper raises itself has one of these codes:

| `code` | Sentence | When |
|---|---|---|
| `unauthenticated_user` | `UNAUTHENTICATED_USER`: "Sign in to use the assistant." (or your route's own sentence) | `getToken` threw or returned nothing (nothing was sent), or the response was a 401 whose body names no other code. The same code the gateway sends. |
| `unexpected_error` | `INVALID_ANSWER` | Your `headers` function threw, or the page did while the helper read it (TanStack Table's setup, AG Grid's schema or state). The original error is in `cause`; its own text never reaches the user. |
| `connection_failed` | `CONNECTION_FAILED`: "The connection was interrupted. Try again." | The request got no answer, or the answer was cut off. |
| `not_json` | `NOT_JSON`: "The assistant couldn't respond. Try again." | The response was not JSON (a 401 is `unauthenticated_user` instead). With `status` 404 this usually means a wrong route path. |
| `invalid_answer` | `INVALID_ANSWER`: "The assistant couldn't complete your request. Try again." | The response was not an answer the helper can read, or an error without a sentence of its own. |
| `cannot_apply` | The helper's own sentence | A helper that applies the answer itself, such as `@gridsay/ag-grid`, could not: the grid refused it. The helper tries to put the grid back; a grid that refuses partway can keep some changes. |

`@gridsay/core/internal` is for the Gridsay table packages only. It is not part of the public API
and changes in any release; do not import it.

Documentation: [gridsay.com/docs/quickstart](https://gridsay.com/docs/quickstart).

## Status

0.1.0. The API may change before 1.0. No runtime dependencies; ESM only.

## Licence

MIT
