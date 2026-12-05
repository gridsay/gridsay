---
'@gridsay/mui-x-data-grid': minor
---

Questions can show and hide columns: "hide the email column", "show all columns", "only show name and amount". With `apiRef`, the helper offers it on a question when the grid's current view can be read, the grid is not in pivot mode, its column panel is on (`disableColumnSelector` is not set), it has its column visibility model and `setColumnVisibilityModel`, and at most 500 columns are hidden. Otherwise the request is exactly what 1.0.0 sends.

Set `hideable: false` on a column to keep it as it is: a question never shows or hides it, and "show all columns" leaves it hidden if it is. The helper applies the change itself, with one `setColumnVisibilityModel` call before the grid applies the rest of the answer, and changes only what the answer changed compared with what the question sent, so a column shown or hidden by hand while the question is out stays as it was left.

A new code, `cannot_apply` (exported as `CANNOT_APPLY_CODE`): the grid was in pivot mode by the time the answer came, or did not take the change (what it threw is in `cause`). The grid then applies nothing of that answer. What `apiRef` accepts gains optional members only (`setColumnVisibilityModel`, `state.columns.columnVisibilityModel` and a column's `hideable`), so a stand-in for the grid written for 1.0.0 still compiles. See the README's known limits: a controlled `columnVisibilityModel` needs `onColumnVisibilityModelChange`, and the assistant panel does not list a change of columns.
