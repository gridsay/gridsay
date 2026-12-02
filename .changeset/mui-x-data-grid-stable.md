---
'@gridsay/mui-x-data-grid': major
---

The first stable release. The API now follows semver under the rule in the README: error codes are the contract, and sentences may be reworded in a minor. Tested with `@mui/x-data-grid-premium` 9.18.0; you need your own MUI X Premium licence. The README's "What leaves the browser" lists everything a question sends.

What changes from 0.1.0:

- **A grid version this release was not tested with.** When the grid's private API or a root prop the helper reads is missing, or reading part of the grid's state or one of the helper's own steps on the grid throws, the helper prints one console warning per resolver and the question goes ahead with what it could read. It skips its own steps that depend on what it could not read (moving a grouped column's sort to the grouping column, selecting the top rows, keeping a chart's aggregation). 0.1.0 treated every feature as switched on.
- **A question is refused only when its columns cannot be read**: `getAllColumns` throws, or one of your own column functions (`getOptionValue`, `getOptionLabel`) throws while the helper reads a column. The panel then shows the helper's sentence with `unexpected_error`, the original in `cause`, instead of the thrown text.
- **An unmounted grid is left alone.** The helper no longer changes it or waits for it, and a grid mounted on the same `apiRef` starts its own queue and conversation.
- **`PromptResolver` and what `apiRef` accepts are declared in this package**, so a grid release no longer changes them.

Ordinary code keeps compiling. Against `@mui/x-data-grid-premium` 9.18.0, these compile as they did with 0.1.0: the 0.1.0 README's usage; `PromptResolver` assigned to and from the grid's `onPrompt`; the stock `unstable_gridDefaultPromptResolver` wrapped as the grid's docs show and typed as `PromptResolver`; and a `RefObject<GridApiPremium>` as `apiRef`. A `GridApiPro` ref is not accepted, as in 0.1.0.
