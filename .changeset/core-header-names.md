---
'@gridsay/core': patch
---

Request headers are merged by name without regard to case, as `fetch` treats them: your `Content-Type`, in any spelling, replaces the default `application/json` instead of being sent beside it, and the helper's `x-api-key` and `authorization` replace yours in any spelling.

Every optional field of `RequestOptions` now also accepts an explicit `undefined`, so options compile under `exactOptionalPropertyTypes`.
