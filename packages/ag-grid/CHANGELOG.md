# @gridsay/ag-grid

## 1.0.1

### Patch Changes

- Updated dependencies [9a14e67]
  - @gridsay/core@0.1.1

## 1.0.0

### Major Changes

- First release, at 1.0.0. The API is frozen: from here the package follows semver under the README's "Versioning" rule. Match failures on `error.code` (the sentences may be reworded in a minor); a major comes for anything that breaks what the package exports, including a new required method on `AgGridApi`. It pins `@gridsay/core` exactly at 0.1.0.

  You need AG Grid 36.x (`ag-grid-community` `>=36 <37`), your own AG Grid Enterprise licence for the AI Toolkit, and a Gridsay secret key on your server. With every question the helper sends the question, the grid's schema and the grid's whole state from `getState()`; the README says what that can include.
