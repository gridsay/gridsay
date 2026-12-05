---
'@gridsay/mui-x-data-grid': patch
---

Follow-up questions on a grid in pivot mode were declined: while pivoting, the grid shows every column as one that cannot be grouped or totalled, and the helper sent that instead of your own column limits, so a question that kept or added a pivot value was refused. While pivoting, the helper now sends `groupable` and `aggregable` from your column definitions, which the grid keeps aside, and leaves them out if those cannot be read.
