# @gridsay/mui-x-data-grid

## 0.1.0

### Minor Changes

- First release. `createPromptResolver` is the Gridsay prompt resolver for the MUI X Data Grid Premium AI Assistant: it replaces MUI's `unstable_gridDefaultPromptResolver` in one line, describes the grid to Gridsay with each question, and checks every answer before the grid applies it.

  You need `@mui/x-data-grid-premium` `^9.18.0` and your own MUI X licence. Post prompts to your own server route, which adds your Gridsay secret key, or to the Gridsay gateway with a publishable key and `getToken`. Before 1.0 the API may change. ESM only.
