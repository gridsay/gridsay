# Gridsay

Gridsay is a hosted backend that turns a user's question, in plain words, into the state of a data
grid: filters, sorting, grouping, selection and, where the grid has them, totals, pivots and charts.
Your page sends the question with what the grid allows and shows; Gridsay answers with state the
grid applies. This repository holds the open-source client packages and one runnable example per
table. See [gridsay.com](https://gridsay.com).

## Packages

| Package | For | Status |
|---|---|---|
| [`@gridsay/mui-x-data-grid`](packages/mui-x-data-grid) | MUI X Data Grid Premium AI Assistant | [Status](https://gridsay.com/features#status) |
| [`@gridsay/tanstack-table`](packages/tanstack-table) | TanStack Table v9, with a React hook at `@gridsay/tanstack-table/react` | [Status](https://gridsay.com/features#status) |
| [`@gridsay/ag-grid`](packages/ag-grid) | AG Grid's AI Toolkit (Enterprise) | [Status](https://gridsay.com/features#status) |
| [`@gridsay/core`](packages/core) | What the table packages share: `GridsayError`, the error sentences, the wire types | Used by the packages above |
| [`@gridsay/cli`](packages/cli) | The `gridsay` command: signs in through your browser, creates a secret key, writes it to `.env.local` and adds the server route to a Next.js app | Not published yet |

`@gridsay/ag-grid` is at 1.0.0 and follows semver under the rule in its README.
`@gridsay/mui-x-data-grid` is at 1.0.0 and follows semver under the rule in its README.
`@gridsay/core` and `@gridsay/tanstack-table` are at 0.1.0; their APIs may change before 1.0. All
packages are ESM only and MIT licensed.

The helpers differ where their grids do. `@gridsay/ag-grid`'s `ask` resolves with an answer object
(`{ explanation }`) and its `undo` is queued and asynchronous; `@gridsay/tanstack-table`'s `ask`
resolves with nothing (its React hook's with `true` or `false`) and its `undo` is synchronous,
returning `false` while a question is pending.

## Examples

| Example | Shows | Grid licence |
|---|---|---|
| [`examples/mui-x-data-grid`](examples/mui-x-data-grid) | `DataGridPremium` with the AI Assistant, answered through a Next.js route | Commercial: your own MUI X licence, or MUI's watermark shows |
| [`examples/tanstack-table`](examples/tanstack-table) | A TanStack Table with a question box and undo | None (MIT) |
| [`examples/ag-grid`](examples/ag-grid) | AG Grid Enterprise with an ask panel, history and undo | Commercial: your own AG Grid Enterprise licence |

Each example is a Next.js app. It needs a Gridsay **secret** key in `.env.local`
(see its `.env.example`) and runs with `pnpm dev` from its directory. Its server route refuses
every request outside `pnpm dev` until you put your app's own sign-in check in its `authorize.ts`:
read "Before you deploy" in the example's README.

## Working on this repository

You need Node.js 22.18 or later and pnpm 10.

```sh
pnpm install
pnpm build        # every package and example, through Turborepo
pnpm typecheck
pnpm lint         # Biome
pnpm test         # Vitest
pnpm check:package  # publint and Are the Types Wrong on each package's packed result
pnpm check        # all of the above
```

Packages are built with [tsdown](https://tsdown.dev). Versions and release notes come from
[Changesets](https://github.com/changesets/changesets): run `pnpm changeset` with each change to a
package. See [CONTRIBUTING.md](CONTRIBUTING.md) and, for security reports, [SECURITY.md](SECURITY.md).

## Planned

Not in the first release, and planned without a date:

- The answer's `meta` (the questions left, when the quota resets), typed and returned.
- A timeout, or an `AbortSignal`, for a question.
- A way to start a new conversation without creating a new assistant (`reset()`) in
  `@gridsay/ag-grid`.

AG Grid is a trademark of AG Grid Ltd. Gridsay is an independent product, not affiliated with,
sponsored or endorsed by AG Grid Ltd. Nor is it affiliated with, sponsored or endorsed by MUI or
TanStack; their names belong to their owners.

## Licence

[MIT](LICENSE)
