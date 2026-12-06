# @gridsay/tanstack-table

## 0.3.0

### Minor Changes

- c606b81: Choose what questions may change, for the page and for one question. The `features` option now takes eight names, `filtering`, `sorting`, `grouping`, `aggregation`, `pivoting`, `selection`, `charts` and `columnVisibility`, and `ask` takes the same map as an optional second argument, `ask(question, { features })`, whose entries win over the page's for that question; the hook's `ask` too. An omitted question entry inherits the page setting. If the page omits it too, your key decides. A known entry set to `undefined` counts as omitted. Use `false` to switch an ability off or `true` to request an ability your key allows only when asked. Your key's Off always wins, and an ability the table cannot use is unaffected.
  
  The entries set to `true` or `false` are sent as `options.features`. Without them the request is the same as 0.2.0's. `columnVisibility: true` still lets questions hide and show columns, and is now sent as well. An unknown name or invalid value fails the question with `unexpected_error` before sending. Its `detail` names the entry.
  
  An app that imports `GridsayError` from `@gridsay/core` upgrades `@gridsay/core` to 0.3.0 as well, or imports it from `@gridsay/tanstack-table`.

### Patch Changes

- Updated dependencies [81829c1]
  - @gridsay/core@0.3.0

## 0.2.0

### Minor Changes

- 3885aa5: Questions can hide and show columns, such as "hide the country column" or "show all columns", once you switch it on with `features: { columnVisibility: true }` in the options, on a table with `columnVisibilityFeature` registered. Until you do, the request is the same as 0.1.1's. Only the columns the answer hides or shows change, so a column the user toggles while the question waits stays as they left it, and undo puts the columns back. A column with `enableHiding: false` keeps its visibility. Render with `getVisibleLeafColumns()` and `row.getVisibleCells()` to show the result.
  
  When a setter of your table throws while an answer is put back or undone, the other setters still run and the error you get is the first one; a failed `undo()` can be called again.
  
  An app that imports `GridsayError` from `@gridsay/core` upgrades it to 0.2.0 as well, or imports it from `@gridsay/tanstack-table`, so that `instanceof` still matches.

### Patch Changes

- Updated dependencies [512eeec]
  - @gridsay/core@0.2.0

## 0.1.1

### Patch Changes

- Updated dependencies [9a14e67]
  - @gridsay/core@0.1.1

## 0.1.0

### Minor Changes

- First release, for TanStack Table v9 (`@tanstack/table-core` `^9.3.1`; v8 is not supported). Your users ask the table in plain words and the helper applies the answer: filters, sorting, grouping, or the top rows selected. `@gridsay/tanstack-table` works with any v9 adapter; the React hook is at `@gridsay/tanstack-table/react` (React 18 or later). The package ships no interface, and your Gridsay secret key stays on your server.

  Before 1.0 a breaking change raises the minor version. ESM only.
