# Contributing

Thank you for helping. Issues and pull requests are welcome.

## Set up

You need Node.js 22.18 or later and pnpm 10 (`corepack enable` picks the version in
`package.json`).

```sh
pnpm install
pnpm check   # lint, typecheck, tests, builds and package checks
```

Run one package's tests with `pnpm --filter @gridsay/tanstack-table test`.

## Pull requests

- One pull request does one thing.
- Keep the public surface of each package small: no new options or exports without a use for them.
- Add or update tests next to the code, as `*.test.ts`. Tests make no network requests.
- TypeScript is strict: no `any`, and no casts that hide a type error.
- If you change a published package, run `pnpm changeset` and commit the file it writes.
- Never commit an API key, a licence key or a `.env.local` file.

By contributing you agree that your contribution is licensed under the MIT licence.

## Releases (maintainers)

1. Merge pull requests with their changesets into `main`.
2. Run `pnpm version-packages` on a branch, review the version bumps and changelogs, and merge it.
3. Run the **Release** workflow by hand from the Actions tab, on `main`. It checks everything again
   and publishes the new versions with provenance. Dispatched from any other branch, it does
   nothing.

The Release workflow is not enabled yet: it does nothing until the repository variable
`RELEASE_ENABLED` is `true`.

`@gridsay/cli` is `private` until its own release, so `changeset publish` skips it while CI still
builds and tests it. To release it: remove `"private": true` from `packages/cli/package.json`
(it is at 0.0.0), add a changeset with a `minor` bump for it, and release as above.
