# @gridsay/core

## 0.3.0

### Minor Changes

- 81829c1: `Features`, the map of what a question may change: one optional `true` or `false` for each of `filtering`, `sorting`, `grouping`, `aggregation`, `pivoting`, `selection`, `charts` and `columnVisibility`. `PromptOptions` gains `features`, sent as `options.features`. The new field is optional, so existing request objects need no new properties.

## 0.2.0

### Minor Changes

- 512eeec: The request and answer types gain the fields for showing and hiding columns: `accepts` and `state.hiddenColumns` on the grid snapshot, `hideable` on a column's limits, and `hiddenColumns` on the answer, which is read like the answer's other lists of column ids. Every new field is optional, so existing request and answer objects need no new properties.

## 0.1.1

### Patch Changes

- 9a14e67: Request headers are merged by name without regard to case, as `fetch` treats them: your `Content-Type`, in any spelling, replaces the default `application/json` instead of being sent beside it, and the helper's `x-api-key` and `authorization` replace yours in any spelling.

## 0.1.0

### Minor Changes

- First release. What the Gridsay table packages share: `GridsayError`, the error codes and the sentences they show your users, and the types of what they send to Gridsay and get back. You rarely install it yourself: each table package depends on it. ESM only, no runtime dependencies.

  `@gridsay/core/internal` is for the Gridsay table packages only and is not part of the public API. Before 1.0 the API may change; `@gridsay/ag-grid` 1.0.0 pins this version exactly.
