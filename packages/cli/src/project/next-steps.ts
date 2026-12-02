import type { NextStep } from '../output-schema';
import type { PackageManager } from './detect';
import { routeFile, TABLES, type Table } from './tables';

export function installCommand(manager: PackageManager, pkg: string): string[] {
  return manager === 'npm' ? ['npm', 'install', pkg] : [manager, 'add', pkg];
}

/** What remains after init: the component change, the sign-in check, and checking it works. */
export function nextSteps(options: {
  table: Table;
  typescript: boolean;
  authorizeFile: string;
  envFile: string;
  envWritten: boolean;
  /** The install command, when init did not run it; null when the package is installed. */
  install: { command: string; managerKnown: boolean } | null;
}): NextStep[] {
  const { table } = options;
  const steps: NextStep[] = [];
  if (options.install)
    steps.push({
      id: 'install',
      title: `Install ${table.package}`,
      detail: `${options.install.managerKnown ? 'Run this in the project' : "Run this in the project, or your package manager's equivalent"}. init does not run it: the package manager runs the project's own code. ${table.package} is not on npm yet; until it is, this fails.`,
      code: options.install.command,
      language: 'sh',
    });
  steps.push({
    id: 'component',
    title: `Connect your ${table.name} component`,
    detail: `${table.component.detail} The route /api/${table.route} is already in place.`,
    code: table.component.code,
    language: options.typescript ? 'tsx' : 'jsx',
  });
  steps.push({
    id: 'authorize',
    title: 'Add your sign-in check before you deploy',
    detail:
      "The route refuses every request outside `next dev` until you replace the body of authorize with your app's own sign-in check: anyone who can reach the route could otherwise spend your credits.",
    file: options.authorizeFile,
  });
  if (options.envWritten)
    steps.push({
      id: 'restart',
      title: 'Restart your dev server',
      detail: `Next.js reads ${options.envFile} when it starts.`,
    });
  steps.push({
    id: 'verify',
    title: 'Ask your grid a question, then check it',
    detail:
      'Open the page with the grid under `next dev`, ask a question, then run `gridsay verify`: it waits for the first answered question and says why one was refused.',
    code: 'gridsay verify',
    language: 'sh',
  });
  return steps;
}

/** For a project init does not set up: everything to do by hand, nothing guessed. */
export function manualSteps(site: string, table: Table | null): NextStep[] {
  const pkg =
    table?.package ?? '@gridsay/mui-x-data-grid, @gridsay/tanstack-table or @gridsay/ag-grid';
  const steps: NextStep[] = [
    {
      id: 'key',
      title: 'Create a secret key',
      detail: `Create a secret key at ${site}/app/keys. Keep it on your server only.`,
    },
    {
      id: 'env',
      title: 'Set the server environment',
      detail:
        'Set both variables where your server reads its environment, in a file that is not committed.',
      code: 'GRIDSAY_URL=https://api.gridsay.com\nGRIDSAY_SECRET_KEY=<your secret key>',
      language: 'dotenv',
    },
    {
      id: 'route',
      title: 'Add a server route',
      detail: `Add a POST endpoint that first checks your user's sign-in, then forwards the request body to \${GRIDSAY_URL}${table?.endpoint ?? '/api/v1/datagrid/prompt (or /api/v1/aggrid/prompt for AG Grid)'} with the header x-api-key: GRIDSAY_SECRET_KEY, and returns the answer and its status as they came. This is the Next.js version.`,
      code: routeFile(table ?? TABLES['mui-x'], true),
      language: 'ts',
    },
    {
      id: 'install',
      title: `Install ${pkg}`,
      detail: 'Install the package for your table with your package manager.',
    },
  ];
  if (table)
    steps.push({
      id: 'component',
      title: `Connect your ${table.name} component`,
      detail: `${table.component.detail} Point url at your route.`,
      code: table.component.code,
      language: 'tsx',
    });
  return steps;
}
