# @gridsay/mui-x-data-grid

## 1.2.0

### Minor Changes

- e08f880: Choose what questions may change. The `features` option now takes eight names, `filtering`, `sorting`, `grouping`, `aggregation`, `pivoting`, `selection`, `charts` and `columnVisibility`. An entry left out follows your key, `false` switches the ability off, and `true` asks for one your key allows only when asked. Your key's Off always wins, and an ability the grid cannot use is unaffected. The grid passes the question, context and optional conversation ID to the resolver. To choose features for subsequent questions, build a resolver with the new map.
  
  The entries set to `true` or `false` are sent as `options.features`. A known entry set to `undefined` counts as omitted. With no entries, this option adds nothing to the request. The same release updates the column limits sent in pivot mode. `columnVisibility: true` still lets questions show and hide columns, and is now sent as well. An unknown name or invalid value fails the question with `unexpected_error` before sending. Its `detail` names the entry. A getter that throws also fails the question, except that an unreadable `columnVisibility` flag is skipped as in 1.1.0. Other entries still apply.
  
  An app that imports `GridsayError` from `@gridsay/core` upgrades `@gridsay/core` to 0.3.0 as well, or imports it from `@gridsay/mui-x-data-grid`.

### Patch Changes

- a2685fc: Follow-up questions on a grid in pivot mode were declined: while pivoting, the grid shows every column as one that cannot be grouped or totalled, and the helper sent that instead of your own column limits, so a question that kept or added a pivot value was refused. While pivoting, the helper now sends the `groupable` and `aggregable` limits the grid has kept for each column (for a column added during the pivot, that column's own), and leaves them out if they cannot be read; a column update made during the pivot should restate `groupable` and `aggregable` if it wants them kept.
- Updated dependencies [81829c1]
  - @gridsay/core@0.3.0

## 1.1.0

### Minor Changes

- a6aa7e9: Questions can show and hide columns: "hide the email column", "show all columns", "only show name and amount". Off unless you switch it on with the new option `features: { columnVisibility: true }`:
  
  ```ts
  createPromptResolver({ url: '/api/ai-assistant', apiRef, features: { columnVisibility: true } });
  ```
  
  Switched on, the helper offers it on a question when the grid's settings and current view can be read, the grid is not in pivot mode, its column panel is on (`disableColumnSelector` is not set), it has its column visibility model and `setColumnVisibilityModel`, at most 500 of its columns are hidden, and at least one column a question can change can be hidden. Otherwise, and whenever it is switched off, the request is exactly what 1.0.0 sends. A question can change the columns in the context the grid builds for it that are still in the grid when the question is asked, other than columns listed only as derived for pivoting, the grid's own columns, `actions` columns, and columns whose field is over 255 characters, contains the pivot separator `>->`, or is `__proto__`.
  
  Set `hideable: false` on a column and the helper never shows or hides it; "show all columns" leaves it hidden if it is. With MUI's `useKeepGroupedColumnsHidden`, the grid itself still shows a grouped column when an answer removes its grouping. The helper applies the change with one `setColumnVisibilityModel` call before the grid applies the rest of the answer, and changes only what the answer changed compared with what the question sent, so a column shown or hidden by hand while the question is out stays as it was left.
  
  A new code, `cannot_apply` (exported as `CANNOT_APPLY_CODE`): a column the answer changes was removed or locked while the question was out, the grid was in pivot mode by the time the answer came, or the grid did not take the change (what it threw is in `cause`). The grid then gets nothing else of that answer. After a throw the helper tries once to put the columns back; if that fails too, the columns can stay as the answer set them, in part or in whole. The assistant panel has no entry for showing or hiding columns.
  
  What `apiRef` accepts gains optional members only (`setColumnVisibilityModel`, `state.columns` and a column's `hideable`), so a stand-in for the grid written for 1.0.0 still compiles. An app that imports `GridsayError` from `@gridsay/core` upgrades `@gridsay/core` to 0.2.0 as well, or imports it from `@gridsay/mui-x-data-grid`.

### Patch Changes

- Updated dependencies [512eeec]
  - @gridsay/core@0.2.0

## 1.0.0

### Major Changes

- a257706: The first stable release. The API now follows semver under the rule in the README: error codes are the contract, and sentences may be reworded in a minor. Tested with `@mui/x-data-grid-premium` 9.18.0; you need your own MUI X Premium licence. The README's "What leaves the browser" lists everything a question sends.
  
  **What this package promises.** It is tested with `@mui/x-data-grid-premium` 9.18.0. With that version, `apiRef` passed, callbacks of yours that do not throw, and any controlled state (such as `filterModel`) updated from the grid's change callbacks, an answer the panel shows as applied is what the grid shows, except a chart when no chart is active: the panel lists "Charts" among the applied changes, as with MUI's own resolver, while the grid has no chart to fill. Without `apiRef` the helper cannot see the grid: an answer that leaves pivot mode can be overwritten when the grid restores what it showed before the pivot. With controlled state your callbacks do not update, the grid keeps your state while the panel reports the answer applied. An error thrown by the grid or by your own callbacks during the helper's own steps (reading the grid, leaving pivot mode, selecting the top rows, keeping a chart's aggregation) is reported in the console and that step is skipped; when it is thrown while reading your column definitions, the question goes out without a description of the grid. While the grid applies the answer itself, an error from your callbacks (such as `onSortModelChange`) is the grid's: it stops the answer there, the panel shows its text, and the helper does not see it. On other grid versions the behaviour is best effort and failures are reported the same way; a change that makes nothing fail is not noticed.
  
  What changes from 0.1.0:
  
  - **Part of the grid fails: a grid version this release was not tested with, or a callback of yours.** Every read of the grid and of your column functions goes through one guarded path; the one thing the helper does on a grid that has left the document is remove its own listeners. When part of the grid is missing, in another shape or throws, including your own callbacks such as `onPivotActiveChange`, the question goes ahead with what could be read, the steps that depend on the failed one are skipped (moving a grouped column's sort to the grouping column, selecting the top rows, keeping a chart's aggregation), and each part that fails is reported once per resolver in the console, with the error itself: the first in a full warning, any later one in a short line. Every wait on the grid has a bound and always ends. 0.1.0 treated every feature as switched on when its settings could not be read.
  - **Nothing read from the grid refuses a question.** The helper reads your column definitions once, before the request, as MUI reads them. If reading them (or `getAllColumns`) throws, or the grid has left the page by the end of that read, the question is sent without a description and settles as MUI's resolver would; what was thrown is reported in the console. 0.1.0 refused such a question with `unexpected_error`. Options are sent for `singleSelect` and `multiSelect` columns only, the first 500. Column definitions whose getters or functions throw only sometimes, return different values on each call, or change the grid while being read are outside what the helper supports.
  - **A grid that unmounts or is replaced while a question is in flight.** If the grid unmounts or is replaced while a question is in flight, the answer is handled by MUI exactly as with MUI's own resolver; the helper's own steps are applied only to a grid that is still in the document. Questions are queued per grid instance, shared by every resolver created for it; a question waits for the one before it for a bounded time, and each request carries exactly the conversation id the grid gave it, as with MUI's own resolver: a prompt sent before the first answer of a new conversation starts its own conversation. If the wait's bound passes, both prompts are in flight and each answer is applied when it is ready.
  - **`PromptResolver` and what `apiRef` accepts are declared in this package**, so a grid release no longer changes them.
  
  Ordinary code keeps compiling. Against `@mui/x-data-grid-premium` 9.18.0, these compile as they did with 0.1.0: the 0.1.0 README's usage; `PromptResolver` assigned to and from the grid's `onPrompt`; the stock `unstable_gridDefaultPromptResolver` wrapped as the grid's docs show and typed as `PromptResolver`; and a `RefObject<GridApiPremium>` as `apiRef`, with `strict` and with `exactOptionalPropertyTypes`. A `GridApiPro` ref is not accepted, as in 0.1.0.
  
  What can stop compiling for a 0.1.0 user, because `PromptResolver` and what `apiRef` accepts are now this package's own types rather than MUI's (code that types its ref as MUI's `useGridApiRef()` is not affected):
  
  - `PromptResolver` resolves Gridsay's `PromptData`, whose pivot is the whole model or `{}`: a resolver of your own typed as `PromptResolver` must return one of those.
  - Through `PromptResolverOptions['apiRef']`, a filter item's `value` reads as `unknown` (MUI: `any`): narrow it before use.
  - Through it, an object option is any object (MUI: one with `any` members): test `'label' in option` before reading `option.label`.
  - What `apiRef` accepts now includes `rootElementRef`: a hand-written stand-in for the grid's API needs it.
  - The options accept an explicit `undefined`: with `exactOptionalPropertyTypes`, `'publishableKey' in options` no longer proves the option is set; check `options.publishableKey !== undefined`.

### Patch Changes

- Updated dependencies [9a14e67]
  - @gridsay/core@0.1.1

## 0.1.0

### Minor Changes

- First release. `createPromptResolver` is the Gridsay prompt resolver for the MUI X Data Grid Premium AI Assistant: it replaces MUI's `unstable_gridDefaultPromptResolver` in one line, describes the grid to Gridsay with each question, and checks every answer before the grid applies it.

  You need `@mui/x-data-grid-premium` `^9.18.0` and your own MUI X licence. Post prompts to your own server route, which adds your Gridsay secret key, or to the Gridsay gateway with a publishable key and `getToken`. Before 1.0 the API may change. ESM only.
