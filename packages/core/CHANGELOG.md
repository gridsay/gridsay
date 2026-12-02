# @gridsay/core

## 0.1.0

### Minor Changes

- First release. What the Gridsay table packages share: `GridsayError`, the error codes and the sentences they show your users, and the types of what they send to Gridsay and get back. You rarely install it yourself: each table package depends on it. ESM only, no runtime dependencies.

  `@gridsay/core/internal` is for the Gridsay table packages only and is not part of the public API. Before 1.0 the API may change; `@gridsay/ag-grid` 1.0.0 pins this version exactly.
