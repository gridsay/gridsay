---
'@gridsay/mui-x-data-grid': minor
---

Questions can show and hide columns: "hide the email column", "show all columns", "only show name and amount". Off unless you switch it on with the new option `features: { columnVisibility: true }`:

```ts
createPromptResolver({ url: '/api/ai-assistant', apiRef, features: { columnVisibility: true } });
```

Switched on, the helper offers it on a question when the grid's settings and current view can be read, the grid is not in pivot mode, its column panel is on (`disableColumnSelector` is not set), it has its column visibility model and `setColumnVisibilityModel`, at most 500 of its columns are hidden, and at least one column a question can change can be hidden. Otherwise, and whenever it is switched off, the request is exactly what 1.0.0 sends. A question can change the columns in the context the grid builds for it that are still in the grid when the question is asked, other than columns listed only as derived for pivoting, the grid's own columns, `actions` columns, and columns whose field is over 255 characters, contains the pivot separator `>->`, or is `__proto__`.

Set `hideable: false` on a column and the helper never shows or hides it; "show all columns" leaves it hidden if it is. With MUI's `useKeepGroupedColumnsHidden`, the grid itself still shows a grouped column when an answer removes its grouping. The helper applies the change with one `setColumnVisibilityModel` call before the grid applies the rest of the answer, and changes only what the answer changed compared with what the question sent, so a column shown or hidden by hand while the question is out stays as it was left.

A new code, `cannot_apply` (exported as `CANNOT_APPLY_CODE`): a column the answer changes was removed or locked while the question was out, the grid was in pivot mode by the time the answer came, or the grid did not take the change (what it threw is in `cause`). The grid then gets nothing else of that answer. After a throw the helper tries once to put the columns back; if that fails too, the columns can stay as the answer set them, in part or in whole. The assistant panel has no entry for showing or hiding columns.

What `apiRef` accepts gains optional members only (`setColumnVisibilityModel`, `state.columns` and a column's `hideable`), so a stand-in for the grid written for 1.0.0 still compiles. An app that imports `GridsayError` from `@gridsay/core` upgrades `@gridsay/core` to 0.2.0 as well, or imports it from `@gridsay/mui-x-data-grid`.
