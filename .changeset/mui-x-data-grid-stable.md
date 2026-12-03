---
'@gridsay/mui-x-data-grid': major
---

The first stable release. The API now follows semver under the rule in the README: error codes are the contract, and sentences may be reworded in a minor. Tested with `@mui/x-data-grid-premium` 9.18.0; you need your own MUI X Premium licence. The README's "What leaves the browser" lists everything a question sends.

**What this package promises.** It is tested with `@mui/x-data-grid-premium` 9.18.0. With that version, `apiRef` passed, callbacks of yours that do not throw, and any controlled state (such as `filterModel`) updated from the grid's change callbacks, an answer the panel shows as applied is what the grid shows. Without `apiRef` the helper cannot see the grid: an answer that leaves pivot mode can be overwritten when the grid restores what it showed before the pivot. With controlled state your callbacks do not update, the grid keeps your state while the panel reports the answer applied. An error thrown by the grid or by your own callbacks during the helper's own steps (reading the grid, leaving pivot mode, selecting the top rows, keeping a chart's aggregation) is reported in the console and that step is skipped; while the grid applies the answer itself, an error from your callbacks (such as `onSortModelChange`) is the grid's: it stops the answer there, the panel shows its text, and the helper does not see it. On other grid versions the behaviour is best effort and failures are reported the same way; a change that makes nothing fail is not noticed.

What changes from 0.1.0:

- **Part of the grid fails: a grid version this release was not tested with, or a callback of yours.** After the columns, every call into the grid goes through one guarded path. When part of the grid is missing, in another shape or throws, including your own callbacks such as `onPivotActiveChange`, the question goes ahead with what could be read, the steps that depend on the failed one are skipped (moving a grouped column's sort to the grouping column, selecting the top rows, keeping a chart's aggregation), and each part that fails is reported once per resolver in the console, with the error itself: the first in a full warning, any later one in a short line. Every wait on the grid has a bound and always ends. 0.1.0 treated every feature as switched on when its settings could not be read.
- **A question is refused only when its columns cannot be read**: `getAllColumns` throws, or one of your own column functions (`getOptionValue`, `getOptionLabel`) throws while the helper reads a column. The panel then shows the helper's sentence with `unexpected_error`, the original in `cause`, instead of the thrown text.
- **An unmounted grid is left alone.** The helper no longer changes it or waits for it, and a grid mounted on the same `apiRef` starts its own queue and conversation. A reply that arrives after its grid was unmounted or replaced rejects with the new code `unmounted` (`UNMOUNTED_CODE`), so the grid never applies it and none of it reaches your state.
- **`PromptResolver` and what `apiRef` accepts are declared in this package**, so a grid release no longer changes them.

Ordinary code keeps compiling. Against `@mui/x-data-grid-premium` 9.18.0, these compile as they did with 0.1.0: the 0.1.0 README's usage; `PromptResolver` assigned to and from the grid's `onPrompt`; the stock `unstable_gridDefaultPromptResolver` wrapped as the grid's docs show and typed as `PromptResolver`; and a `RefObject<GridApiPremium>` as `apiRef`, with `strict` and with `exactOptionalPropertyTypes`. A `GridApiPro` ref is not accepted, as in 0.1.0.

What can stop compiling for a 0.1.0 user, because `PromptResolver` and what `apiRef` accepts are now this package's own types rather than MUI's (code that types its ref as MUI's `useGridApiRef()` is not affected):

- `PromptResolver` resolves Gridsay's `PromptData`, whose pivot is the whole model or `{}`: a resolver of your own typed as `PromptResolver` must return one of those.
- Through `PromptResolverOptions['apiRef']`, a filter item's `value` and `getOptionValue`'s result read as `unknown` (MUI: `any`): narrow them before use.
- Through it, `logicOperator` reads as a string (MUI: its `GridLogicOperator` enum): compare it with `'and'` or `'or'`.
- Through it, `getRowNode` gives `{ type: string } | null`: read other node members from your own `GridApiPremium` reference.
- The options accept an explicit `undefined`: with `exactOptionalPropertyTypes`, `'publishableKey' in options` no longer proves the option is set; check `options.publishableKey !== undefined`.