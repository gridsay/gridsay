---
'@gridsay/tanstack-table': minor
---

Questions can hide and show columns, such as "hide the country column" or "show all columns", once you switch it on with `features: { columnVisibility: true }` in the options, on a table with `columnVisibilityFeature` registered. Until you do, the request is the same as 0.1.1's. Only the columns the answer hides or shows change, so a column the user toggles while the question waits stays as they left it, and undo puts the columns back. A column with `enableHiding: false` keeps its visibility. Render with `getVisibleLeafColumns()` and `row.getVisibleCells()` to show the result.

When a setter of your table throws while an answer is put back or undone, the other setters still run and the error you get is the first one; a failed `undo()` can be called again.

An app that imports `GridsayError` from `@gridsay/core` upgrades it to 0.2.0 as well, or imports it from `@gridsay/tanstack-table`, so that `instanceof` still matches.
