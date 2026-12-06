---
'@gridsay/mui-x-data-grid': patch
---

Follow-up questions on a grid in pivot mode were declined: while pivoting, the grid shows every column as one that cannot be grouped or totalled, and the helper sent that instead of your own column limits, so a question that kept or added a pivot value was refused. While pivoting, the helper now sends the `groupable` and `aggregable` limits the grid has kept for each column (for a column added during the pivot, that column's own), and leaves them out if they cannot be read; a column update made during the pivot should restate `groupable` and `aggregable` if it wants them kept.
