# @gridsay/cli

The `gridsay` command connects a project to [Gridsay](https://gridsay.com). It signs you in
through your browser, creates a secret key and writes it to your env file without ever printing
it, adds the server route for your table, installs the table's package, and tells you (or your
coding agent) the one change left to make in your grid component.

> **Not published yet.** Until it is on npm, run it from this repository:
> `pnpm --filter @gridsay/cli build`, then `node packages/cli/dist/cli.js`.

Node.js 20 or later.

## The three commands

```sh
npx @gridsay/cli init      # sign in, create a key, write .env.local, add the route
npx @gridsay/cli verify    # ask your grid a question, and this confirms it was answered
npx @gridsay/cli logout    # revoke the sign-in on this machine
```

`bunx` and `pnpm dlx` work as well. `init` first shows what it will do and asks before doing it;
`--dry-run` shows the plan and stops.

**Supported:** Next.js with the App Router (`app/` or `src/app/`), TypeScript or JavaScript, with
npm, pnpm, Yarn or Bun, for MUI X Data Grid Premium (`@mui/x-data-grid-premium`), TanStack Table
v9 (`@tanstack/react-table` or `@tanstack/table-core`) and AG Grid Enterprise (`ag-grid-enterprise`,
early access). **Not set up automatically:** the Next.js Pages Router, Vite, Remix, React Router,
SvelteKit, Nuxt, Astro, Express and anything else. For those, `init` changes nothing and prints the
steps to do by hand.

## What `init` writes, and where

All inside the folder you run it in (the one with `package.json`), never outside it:

| File | What |
|---|---|
| `.env.local` (or `--env-file`) | `GRIDSAY_URL` and `GRIDSAY_SECRET_KEY`. Lines already there are kept; a new file is created readable only by you (0600). A variable that is already set is left alone unless you pass `--force`. |
| `.gitignore` | One line, `/.env.local`, if git does not already ignore the env file; created if missing. If the env file is already committed, `init` stops (exit 7) and writes nothing. |
| `app/api/<route>/route.ts` | The server route: it adds your secret key and forwards each question to Gridsay. `<route>` is `ai-assistant` (MUI X), `tanstack-table` or `ag-grid`. `.js` in a JavaScript project. |
| `app/api/<route>/authorize.ts` | Who may spend your credits. As written it allows requests under `next dev` and **refuses every request anywhere else until you replace it with your app's own sign-in check**. |
| `app/api/<route>/env.ts` | Reads the two variables. |
| `package.json` and your lockfile | Through your package manager: `@gridsay/mui-x-data-grid`, `@gridsay/tanstack-table` or `@gridsay/ag-grid`. These are not on npm yet; when the install fails for that reason, `init` says so and carries on. |

It never edits your components. It prints the change to make, taken from the table package's
README, and in JSON mode returns it as data. An existing route file is always left as it is, even
with `--force`, since `authorize.ts` may hold your sign-in check: delete a file to get a new one.

The secret key is written to the env file and nowhere else: not to the terminal, a log, the JSON
output or an error. `init` prints only that it wrote the key, the file, and the key's first
characters (`sk_gs_AbCd1…`), so you can find it at
[gridsay.com/app/keys](https://gridsay.com/app/keys).

## Signing in

`gridsay login` (or `init`, when it needs to) prints a link and a code, and opens the link if it
can. On the page, check the code matches, pick the organization, and approve. Only owners and
admins of an organization can approve. The sign-in then lasts **one hour** and can only list the
organization's keys (names and prefixes), create up to five secret keys, and read the setup status.
It cannot read existing keys, delete anything, or reach billing or members.

The sign-in is kept in `~/.config/gridsay/credentials.json` (`$XDG_CONFIG_HOME/gridsay`, or
`%APPDATA%\gridsay` on Windows), readable only by you, so `verify` can use it later. It is never
written inside your project. `GRIDSAY_CLI_TOKEN` in the environment is used instead when set.

**To revoke it:** `gridsay logout`. An owner or admin can also revoke any command-line sign-in at
[gridsay.com/app/keys](https://gridsay.com/app/keys), under "Command-line sign-ins". Keys it created
stay until you delete them there.

## For coding agents: `--json`

With `--json`, every command prints exactly one JSON object on stdout, described by the JSON
Schema in [`output.schema.json`](output.schema.json) (also `@gridsay/cli/output.schema.json`, and
as zod schemas from `@gridsay/cli`). Successes have `"ok": true`; failures are
`{ "ok": false, "command", "code", "message" }`, with the exit code below. In JSON mode the tool
never asks a question: what it cannot decide (several tables, no lockfile) is an error naming the
flag to pass, and `init` needs `--yes` to change anything.

```sh
gridsay login --no-wait --json        # → { status: "pending", userCode, verificationUriComplete, … }
# Show the developer verificationUriComplete and userCode, then, until it exits 0, 4 or 5:
gridsay login --continue --json --timeout 90
gridsay init --json --dry-run         # the plan, changing nothing
gridsay init --json --yes             # → { key: { name, start }, files, nextSteps: [ { id, title, detail, file?, code? } ], … }
gridsay verify --json --timeout 120   # → { status: "answered" }, or exit 10 with latestRefusal
```

Apply `nextSteps` in order: `component` is the change to the grid component (with code), and
`authorize` is the file the developer must finish before deploying.

| Command | Flags |
|---|---|
| `init` | `--table mui-x\|tanstack-table\|ag-grid`, `--package-manager npm\|pnpm\|yarn\|bun`, `--env-file <file>`, `--name <key name>` (default `CLI · <machine>`), `--tier fast\|standard\|max\|auto` (default `fast`), `--force`, `--dry-run`, `--yes`, `--no-install`, `--no-open` |
| `verify` | `--timeout <seconds>` (120), `--since <ISO time>` (default: when you signed in) |
| `login` | `--no-wait`, `--continue`, `--timeout <seconds>` (600), `--device-name <name>`, `--no-open` |
| `whoami`, `keys`, `logout` | none |

Every command also takes `--json` and `--debug` (stack traces on unexpected errors).

| Exit | Meaning |
|---|---|
| 0 | Done |
| 1 | Unexpected error |
| 2 | Usage: a flag is wrong or missing, no `package.json`, a path outside the project |
| 3 | Not signed in, or the sign-in ended or was revoked: run `gridsay login` |
| 4 | The sign-in was denied |
| 5 | The sign-in expired or is no longer valid: start again |
| 6 | Refused: not an owner or admin, five keys already created, or the plan's limit |
| 7 | The env file is committed to git |
| 8 | Network failure, Gridsay unavailable, or rate-limited |
| 10 | Still waiting at `--timeout`: run the same command again |

## Testing against another server

`GRIDSAY_API_URL` points the tool at another Gridsay site, for testing (https, or http for
localhost). The tool says so on every run. It is never read from a project file.

## Licence

MIT
