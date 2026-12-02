# @gridsay/core

The part of the Gridsay client that is not specific to one table: the request headers (publishable
key, your end user's token), the request and answer types, and reading the gateway's answer or
error as a sentence your user can read. You rarely install it yourself: each table package depends
on it.

```sh
npm install @gridsay/core
```

## Usage

```ts
import { promptOptionsOf, readResponse, requestHeaders } from '@gridsay/core';

const options = { publishableKey: 'pk_…', getToken: async () => myUserToken() };
const response = await fetch('https://api.gridsay.com/api/v1/datagrid/prompt', {
  method: 'POST',
  headers: await requestHeaders(options),
  body: JSON.stringify({ query, context, options: promptOptionsOf(options) }),
});
const answer = await readResponse(response); // rejects with a sentence for the user
```

| Export | What it does |
|---|---|
| `requestHeaders(options)` | `content-type`, your `headers`, `x-api-key` for a `publishableKey`, and `Authorization: Bearer …` from `getToken`. Rejects with `SIGN_IN` when `getToken` throws or returns nothing. |
| `promptOptionsOf(options)` | The request's `options`: `additionalContext`, `privateMode`, and `referenceId` as `metadata.referenceId`. |
| `readResponse(response)` | The answer of `/api/v1/datagrid/prompt`, checked. Rejects with the gateway's own `message`, or with `CONNECTION_FAILED`, `NOT_JSON` or `INVALID_ANSWER`. |
| `readEnvelope(response)` | The same checks for any gateway envelope, without checking `data`. |
| `SIGN_IN`, `CONNECTION_FAILED`, `NOT_JSON`, `INVALID_ANSWER` | The sentences the helpers reject with. |
| `PromptRequest`, `PromptData`, `GridSnapshot`, `AgGridPromptRequest`, `AgGridPromptData`, … | The wire types. |

Documentation: [gridsay.com/docs/quickstart](https://gridsay.com/docs/quickstart).

## Status

0.1.0, the first public release. Its exports exist for the table packages and may change before
1.0. No runtime dependencies; ESM only.

## Licence

MIT
