---
'@gridsay/mui-x-data-grid': minor
---

Choose what questions may change. The `features` option now takes eight names, `filtering`, `sorting`, `grouping`, `aggregation`, `pivoting`, `selection`, `charts` and `columnVisibility`. An entry left out follows your key, `false` switches the ability off, and `true` asks for one your key allows only when asked. Your key's Off always wins, and an ability the grid cannot use is unaffected. The grid calls the resolver with the question alone; to change `features` for the questions that follow, build the resolver again with the new map, as the README shows.

The entries set to `true` or `false` are sent as `options.features`. Without them the request is the same as 1.1.0's. `columnVisibility: true` still lets questions show and hide columns, and is now sent as well. A name Gridsay does not know, or a value that is not `true` or `false`, fails every question with `unexpected_error` before anything is sent; `detail` names the entry.

An app that imports `GridsayError` from `@gridsay/core` upgrades `@gridsay/core` to 0.3.0 as well, or imports it from `@gridsay/mui-x-data-grid`.
