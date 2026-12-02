import type { GridLibrary } from '../contract/shared';

export type Table = {
  id: GridLibrary;
  name: string;
  package: string;
  /** The route's folder under app/api, also the URL the grid posts to. */
  route: string;
  /** The gateway endpoint the route forwards to. */
  endpoint: string;
  /** The change to the developer's grid component, from the package's README. */
  component: { detail: string; code: string };
  note?: string;
};

export const TABLES: Record<GridLibrary, Table> = {
  'mui-x': {
    id: 'mui-x',
    name: 'MUI X Data Grid Premium',
    package: '@gridsay/mui-x-data-grid',
    route: 'ai-assistant',
    endpoint: '/api/v1/datagrid/prompt',
    component: {
      detail:
        'In the component that renders DataGridPremium (a client component), create the prompt resolver and pass it to the grid with the AI Assistant switched on. Keep your own rows and columns.',
      code: `import { createPromptResolver } from '@gridsay/mui-x-data-grid';
import { DataGridPremium, GridAiAssistantPanel, useGridApiRef } from '@mui/x-data-grid-premium';
import { useMemo } from 'react';

const apiRef = useGridApiRef();
const onPrompt = useMemo(
  () => createPromptResolver({ url: '/api/ai-assistant', apiRef }),
  [apiRef],
);

<DataGridPremium
  apiRef={apiRef}
  rows={rows}
  columns={columns}
  aiAssistant
  onPrompt={onPrompt}
  slots={{ aiAssistantPanel: GridAiAssistantPanel }}
  showToolbar
/>;`,
    },
  },
  'tanstack-table': {
    id: 'tanstack-table',
    name: 'TanStack Table',
    package: '@gridsay/tanstack-table',
    route: 'tanstack-table',
    endpoint: '/api/v1/datagrid/prompt',
    component: {
      detail:
        'In the component that calls useTable (TanStack Table v9), set assistantColumn as the default column, use assistantGroupedRowModel() in place of createGroupedRowModel() if you group, and ask through useTableAssistant. Render a question box and the error as fits your page.',
      code: `import {
  assistantColumn,
  assistantGroupedRowModel,
  useTableAssistant,
} from '@gridsay/tanstack-table/react';

const features = tableFeatures({
  // ...your features...
  groupedRowModel: assistantGroupedRowModel(), // in place of createGroupedRowModel(), if you group
});

const table = useTable({
  features,
  columns,
  data,
  defaultColumn: assistantColumn, // the one line the assistant needs to filter and sort
});
const { ask, undo, canUndo, pending, error } = useTableAssistant(table, {
  url: '/api/tanstack-table',
});
// ask('orders over 500 from Germany, newest first') resolves true, or false with \`error\` set.`,
    },
  },
  'ag-grid': {
    id: 'ag-grid',
    name: 'AG Grid Enterprise',
    package: '@gridsay/ag-grid',
    route: 'ag-grid',
    endpoint: '/api/v1/aggrid/prompt',
    component: {
      detail:
        "Register AiToolkitModule and GridStateModule with your grid, then create the assistant from the grid's API (from onGridReady or createGrid) and show the explanation ask resolves with.",
      code: `import { createAgGridAssistant } from '@gridsay/ag-grid';

// \`api\` is the grid's API, from \`onGridReady\` or \`createGrid\`.
// Register AiToolkitModule and GridStateModule.
const { ask, undo } = createAgGridAssistant(api, {
  url: '/api/ag-grid', // your route, which adds your secret key and forwards to Gridsay
});

const { explanation } = await ask('orders over 500 from Germany, newest first'); // show it to the user
const restored = await undo(); // false when there is nothing to undo`,
    },
    note: 'AG Grid is in early access: the endpoint answers today and uses your credits, but is not supported yet; its behaviour and price may change.',
  },
};

// The server route, as in this repository's examples (examples/<table>/app/api/<route>), with
// env.ts moved next to it and without the `server-only` import, which the project may not have.

export function routeFile(table: Table, typescript: boolean): string {
  return `import { loadEnv } from './env';
import { authorize } from './authorize';

/**
 * Forwards the browser's request to Gridsay with your secret key and returns the answer as it came,
 * status included. Every question spends credits, so \`authorize\` runs first: see authorize.ts.
 */
export async function POST(request${typescript ? ': Request' : ''}) {
  const refused = await authorize(request);
  if (refused) return refused;
  const env = loadEnv();
  if (!env) {
    console.error('[Gridsay] Set GRIDSAY_URL and GRIDSAY_SECRET_KEY in .env.local, then restart.');
    return Response.json(
      { ok: false, message: 'The assistant is not configured. Please contact the app owner.' },
      { status: 500 },
    );
  }
  const origin = request.headers.get('origin');
  let response${typescript ? ': Response' : ''};
  try {
    response = await fetch(\`\${env.GRIDSAY_URL}${table.endpoint}\`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': env.GRIDSAY_SECRET_KEY,
        // A key restricted to your sites checks the browser's origin.
        ...(origin ? { origin } : {}),
      },
      body: await request.text(),
      // Never send the key on to wherever a redirect points.
      redirect: 'error',
    });
  } catch {
    console.error('[Gridsay] Could not reach the gateway. Check GRIDSAY_URL and your network.');
    return Response.json(
      { ok: false, message: 'The assistant cannot connect right now. Try again later.' },
      { status: 503 },
    );
  }
  return new Response(response.body, {
    status: response.status,
    headers: { 'content-type': 'application/json' },
  });
}
`;
}

export function authorizeFile(authorizePath: string, typescript: boolean): string {
  const message = `'[Gridsay] Refused: add your sign-in check to ${authorizePath}.'`;
  const refusedLine =
    `  console.error(${message});`.length > 100
      ? `  console.error(\n    ${message},\n  );`
      : `  console.error(${message});`;
  return `import { isDevelopment } from './env';

/**
 * Decides who may spend your Gridsay credits through this route. As shipped, it lets requests
 * through under \`next dev\` and refuses every request anywhere else, because anyone who can reach
 * the route could otherwise ask on your key. Replace the body with your app's own sign-in check:
 *
 *   const user = await getSignedInUser(request); // your sign-in, from its session cookie
 *   return user ? null : Response.json({ ok: false, code: 'unauthenticated_user', message: 'Sign in to use the assistant.' }, { status: 401 });
 *
 * Return \`null\` to let the request through, or the response to send instead.
 */
export async function authorize(_request${typescript ? ': Request): Promise<Response | null>' : ')'} {
  if (isDevelopment()) return null;
${refusedLine}
  return Response.json(
    {
      ok: false,
      code: 'unauthenticated_user',
      statusCode: 401,
      message:
        "This example refuses requests outside development. Add your app's sign-in check to authorize.ts.",
    },
    { status: 401 },
  );
}
`;
}

export function envFile(): string {
  return `/** The only place this app reads the environment. Set both variables in \`.env.local\`. */
export function loadEnv() {
  const url = process.env.GRIDSAY_URL;
  const key = process.env.GRIDSAY_SECRET_KEY;
  if (!url || !key) return null;
  return { GRIDSAY_URL: new URL(url).origin, GRIDSAY_SECRET_KEY: key };
}

/** True only under \`next dev\`. A production build, \`next start\` and tests are not development. */
export const isDevelopment = () => process.env.NODE_ENV === 'development';
`;
}

/** The route's files, relative to the project: `<appDir>/api/<route>/{route,authorize,env}.ts`. */
export function routeFiles(table: Table, appDir: string, typescript: boolean) {
  const directory = `${appDir}/api/${table.route}`;
  const extension = typescript ? 'ts' : 'js';
  return [
    { path: `${directory}/route.${extension}`, content: routeFile(table, typescript) },
    {
      path: `${directory}/authorize.${extension}`,
      content: authorizeFile(`${directory}/authorize.${extension}`, typescript),
    },
    { path: `${directory}/env.${extension}`, content: envFile() },
  ];
}
