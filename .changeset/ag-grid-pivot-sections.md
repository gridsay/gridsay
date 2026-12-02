---
'@gridsay/ag-grid': minor
---

Pivot mode can be left by asking: the helper sends the `pivot` and `rowGroup` sections it read before pivot mode, keeping only the columns the grid still has and allows. `AgGridApi` now needs `getColumn`, which AG Grid's `GridApi` has; a hand-written stand-in for the grid, such as a test double, must add it.
