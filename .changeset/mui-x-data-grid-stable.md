---
'@gridsay/mui-x-data-grid': major
---

The first stable release. The API now follows semver under the rule in the README: error codes are the contract, and sentences may be reworded in a minor. Tested with `@mui/x-data-grid-premium` 9.18.0; you need your own MUI X Premium licence. The README's "What leaves the browser" lists everything a question sends.

**What this package promises.** It is tested with `@mui/x-data-grid-premium` 9.18.0. With that version, and callbacks of yours that do not throw, an answer the panel shows as applied is what the grid shows. An error thrown by the grid or by your own callbacks is reported in the console and the step is skipped. On other grid versions the behaviour is best effort and failures are reported the same way; a change that makes nothing fail is not noticed.

What changes from 0.1.0:

- **Part of the grid fails: a grid version this release was not tested with, or a callback of yours.** After the columns, every call into the grid goes through one guarded path. When part of the grid is missing, in another shape or throws, including your own callbacks such as `onPivotActiveChange`, the question goes ahead with what could be read, the steps that depend on the failed one are skipped (moving a grouped column's sort to the grouping column, selecting the top rows, keeping a chart's aggregation), and each part that fails is reported once per resolver in the console, with the error itself: the first in a full warning, any later one in a short line. Every wait on the grid has a bound and always ends. 0.1.0 treated every feature as switched on when its settings could not be read.
- **A question is refused only when its columns cannot be read**: `getAllColumns` throws, or one of your own column functions (`getOptionValue`, `getOptionLabel`) throws while the helper reads a column. The panel then shows the helper's sentence with `unexpected_error`, the original in `cause`, instead of the thrown text.
- **An unmounted grid is left alone.** The helper no longer changes it or waits for it, and a grid mounted on the same `apiRef` starts its own queue and conversation.
- **`PromptResolver` and what `apiRef` accepts are declared in this package**, so a grid release no longer changes them.

Ordinary code keeps compiling. Against `@mui/x-data-grid-premium` 9.18.0, these compile as they did with 0.1.0: the 0.1.0 README's usage; `PromptResolver` assigned to and from the grid's `onPrompt`; the stock `unstable_gridDefaultPromptResolver` wrapped as the grid's docs show and typed as `PromptResolver`; and a `RefObject<GridApiPremium>` as `apiRef`, with `strict` and with `exactOptionalPropertyTypes`. A `GridApiPro` ref is not accepted, as in 0.1.0.
