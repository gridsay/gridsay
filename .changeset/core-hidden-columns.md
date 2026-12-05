---
'@gridsay/core': minor
---

The request and answer types gain the fields for showing and hiding columns: `accepts` and `state.hiddenColumns` on the grid snapshot, `hideable` on a column's limits, and `hiddenColumns` on the answer, which is read like the answer's other lists of column ids. Every new field is optional, so existing request and answer objects need no new properties.
