---
'@gridsay/mui-x-data-grid': minor
---

Choose what questions may change. The `features` option now takes eight names, `filtering`, `sorting`, `grouping`, `aggregation`, `pivoting`, `selection`, `charts` and `columnVisibility`. An entry left out follows your key, `false` switches the ability off, and `true` asks for one your key allows only when asked. Your key's Off always wins, and an ability the grid cannot use is unaffected. The grid passes the question, context and optional conversation ID to the resolver. To choose features for subsequent questions, build a resolver with the new map.

The entries set to `true` or `false` are sent as `options.features`. A known entry set to `undefined` counts as omitted. With no entries, this option adds nothing to the request. The same release updates the column limits sent in pivot mode. `columnVisibility: true` still lets questions show and hide columns, and is now sent as well. An unknown name or invalid value fails the question with `unexpected_error` before sending. Its `detail` names the entry. A getter that throws also fails the question, except that an unreadable `columnVisibility` flag is skipped as in 1.1.0. Other entries still apply.

An app that imports `GridsayError` from `@gridsay/core` upgrades `@gridsay/core` to 0.3.0 as well, or imports it from `@gridsay/mui-x-data-grid`.
