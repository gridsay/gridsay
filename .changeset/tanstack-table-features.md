---
'@gridsay/tanstack-table': minor
---

Choose what questions may change, for the page and for one question. The `features` option now takes eight names, `filtering`, `sorting`, `grouping`, `aggregation`, `pivoting`, `selection`, `charts` and `columnVisibility`, and `ask` takes the same map as an optional second argument, `ask(question, { features })`, whose entries win over the page's for that question; the hook's `ask` too. An omitted question entry inherits the page setting. If the page omits it too, your key decides. A known entry set to `undefined` counts as omitted. Use `false` to switch an ability off or `true` to request an ability your key allows only when asked. Your key's Off always wins, and an ability the table cannot use is unaffected.

The entries set to `true` or `false` are sent as `options.features`. Without them the request is the same as 0.2.0's. `columnVisibility: true` still lets questions hide and show columns, and is now sent as well. An unknown name or invalid value fails the question with `unexpected_error` before sending. Its `detail` names the entry.

An app that imports `GridsayError` from `@gridsay/core` upgrades `@gridsay/core` to 0.3.0 as well, or imports it from `@gridsay/tanstack-table`.
