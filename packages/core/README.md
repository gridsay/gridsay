# @gridsay/core

What the Gridsay table packages share: the error they reject with, the sentences they show your
users, and the types of what they send to Gridsay and get back. You rarely install it yourself:
each table package depends on it and re-exports what you need.

```sh
npm install @gridsay/core
```

## Usage

```ts
import { GridsayError } from '@gridsay/core';

try {
  await assistant.ask('orders over 500 from Germany');
} catch (error) {
  if (error instanceof GridsayError && error.code === 'rate_limited') {
    console.warn(`Rate limited; retry in ${error.retryAfter} s. ${error.detail ?? ''}`);
  }
  showToUser(error instanceof Error ? error.message : String(error));
}
```

| Export | What it is |
|---|---|
| `GridsayError` | What every table package rejects with. `message` is a sentence for your end user. `code` (the gateway's error code, such as `quota_exceeded` or `rate_limited`), `status` (the HTTP status), `retryAfter` (seconds) and `detail` (for you, never for end users) are set when they are known. |
| `SIGN_IN`, `CONNECTION_FAILED`, `NOT_JSON`, `INVALID_ANSWER` | The sentences the helpers reject with when the gateway did not send its own. `NOT_JSON` with `status` 404 usually means a wrong route path. |
| `RequestOptions`, `RequestHeaders` | The options every helper takes: `headers`, `publishableKey`, `getToken`, `additionalContext`, `privateMode`, `referenceId`. |
| `PromptRequest`, `PromptData`, `GridSnapshot`, `AgGridPromptRequest`, `AgGridPromptData`, … | The types of the requests and answers. |

`@gridsay/core/internal` is for the Gridsay table packages only. It is not part of the public API
and changes in any release; do not import it.

Documentation: [gridsay.com/docs/quickstart](https://gridsay.com/docs/quickstart).

## Status

0.1.0, the first public release. The API may change before 1.0. No runtime dependencies; ESM only.

## Licence

MIT
