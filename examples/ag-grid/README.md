# Example: AG Grid AI Toolkit (early access)

A Next.js app with AG Grid Enterprise over 500 generated sales deals, and a panel beside it: the
question, the sentence that comes back, a line per change the grid made, a short history and undo.
The browser uses `createAgGridAssistant` from `@gridsay/ag-grid` and posts to the app's own route,
`app/api/ag-grid/route.ts`, which adds your secret key and forwards to
`https://api.gridsay.com/api/v1/aggrid/prompt`.

**Early access.** The AG Grid endpoint answers requests today, and they use your credits. It is
not supported yet, and its behaviour and price may change. Join the early-access list at
[gridsay.com/ag-grid](https://gridsay.com/ag-grid).

**You need your own AG Grid Enterprise licence.** The AI Toolkit is an Enterprise feature; without
a licence key AG Grid shows its watermark and a console notice, and its trial terms allow
evaluation only. Put your key in `NEXT_PUBLIC_AG_GRID_LICENSE_KEY`.

## Before you deploy: add your sign-in check

The route adds your **secret** key, so anyone who can reach it spends your credits. As shipped,
`app/api/ag-grid/authorize.ts` lets requests through only under `pnpm dev` and refuses every
request anywhere else with a 401. Replace its body with your app's own sign-in check before you
deploy; the file shows the two-line shape. `app/api/ag-grid/route.test.ts` checks that a production
request without the check never reaches Gridsay.

## Run it

1. From the repository root: `pnpm install`.
2. In this directory, copy `.env.example` to `.env.local` and set `GRIDSAY_SECRET_KEY` to a
   **secret** key from [gridsay.com/app/keys](https://gridsay.com/app/keys). `GRIDSAY_URL` is the
   gateway address the dashboard shows, `https://api.gridsay.com`.
3. `pnpm dev`, then open <http://localhost:3300>. Add `?mode=dark` or `?mode=light` to pick a
   theme.
4. Ask "Enterprise deals in EMEA over $150k, biggest first", then "only the ones still open".

## Where to look

| File | What |
|---|---|
| `src/app.tsx` | The grid, the panel, history and undo, on `createAgGridAssistant`. |
| `src/grid-config.ts` | Columns, what the schema tells the model per column, and the theme. |
| `src/describe.ts` | Turns what changed in the grid's state into the panel's lines. |
| `src/deals.ts` | 500 deals from a fixed seed; Country and Discount start hidden. |
| `app/api/ag-grid/authorize.ts` | Who may ask: replace it with your sign-in check before you deploy. |
| `app/api/ag-grid/route.ts` | Adds the secret key and forwards to Gridsay. |

Not affiliated with or endorsed by MUI or AG Grid. MUI and AG Grid are trademarks of their
respective owners.
