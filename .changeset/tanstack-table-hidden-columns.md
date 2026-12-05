---
'@gridsay/tanstack-table': minor
---

With `columnVisibilityFeature` registered, a question can hide and show columns, such as "hide the country column" or "show all columns". Only the columns the answer hides or shows change, so a column the user toggles while the question waits stays as they left it, and undo puts the columns back. A column with `enableHiding: false` keeps its visibility; with `enableHiding: false` on the table, or without the feature, the request is the same as 0.1.1's. Render with `getVisibleLeafColumns()` and `row.getVisibleCells()` to show the result.
