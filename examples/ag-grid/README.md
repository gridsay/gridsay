# Example: AG Grid AI Toolkit (early access)

A Next.js app with AG Grid Enterprise over 500 generated sales deals, and a panel beside it: the
question, the sentence that comes back, a line per change the grid made, a short history and undo.
The browser uses `createAgGridAssistant` from `@gridsay/ag-grid` and posts to the app's own route,
`app/api/ag-grid/route.ts`, which adds your secret key and forwards to
`https://api.gridsay.com/api/v1/aggrid/prompt`.

**Early access.** The AG Grid endpoint is not open to customers yet. It is not part of any plan yet and
may change without notice. Join the list at [gridsay.com/ag-grid](https://gridsay.com/ag-grid).

**You need your own AG Grid Enterprise licence.** The AI Toolkit is an Enterprise feature; without
a licence key AG Grid shows its watermark and a console notice, and its trial terms allow
evaluation only. Put your key in `NEXT_PUBLIC_AG_GRID_LICENSE_KEY`.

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
| `app/api/ag-grid/route.ts` | Adds the secret key and forwards to Gridsay. |

Not affiliated with or endorsed by AG Grid. AG Grid is a trademark of its owner.
