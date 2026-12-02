import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { GridLibrary } from '../contract/shared';
import { CliError } from '../errors';

export const PACKAGE_MANAGERS = ['npm', 'pnpm', 'yarn', 'bun'] as const;
export type PackageManager = (typeof PACKAGE_MANAGERS)[number];

export type Framework =
  | { id: 'next-app'; name: string; supported: true; appDir: string }
  | { id: string; name: string; supported: false; reason: string };

export type Project = {
  root: string;
  framework: Framework;
  typescript: boolean;
  /** Null when no lockfile or `packageManager` field decides it, or several do. */
  packageManager: PackageManager | null;
  packageManagerCandidates: PackageManager[];
  /** Tables found in package.json that a Gridsay package serves. */
  tables: GridLibrary[];
  notes: string[];
};

const packageJsonSchema = z.object({
  dependencies: z.record(z.string(), z.string()).optional(),
  devDependencies: z.record(z.string(), z.string()).optional(),
  packageManager: z.string().optional(),
});

const LOCKFILES: [string, PackageManager][] = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['pnpm-workspace.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['package-lock.json', 'npm'],
  ['npm-shrinkwrap.json', 'npm'],
];

/** Frameworks init recognises but does not set up; it prints the manual steps for them. */
const OTHER_FRAMEWORKS: [string, string][] = [
  ['@remix-run/react', 'Remix'],
  ['@react-router/dev', 'React Router'],
  ['@sveltejs/kit', 'SvelteKit'],
  ['nuxt', 'Nuxt'],
  ['astro', 'Astro'],
  ['gatsby', 'Gatsby'],
  ['@tanstack/react-start', 'TanStack Start'],
  ['react-scripts', 'Create React App'],
  ['vite', 'Vite'],
  ['express', 'Express'],
];

const isDirectory = (file: string) => existsSync(file) && statSync(file).isDirectory();

function packageManagerOf(root: string, field: string | undefined) {
  const named = field?.split('@')[0];
  const known = PACKAGE_MANAGERS.find((manager) => manager === named);
  if (known) return [known];
  // A lockfile in the project or, in a monorepo, in a folder above it, up to the repository root.
  for (let directory = root; ; directory = path.dirname(directory)) {
    const found = new Set(
      LOCKFILES.filter(([file]) => existsSync(path.join(directory, file))).map(
        ([, manager]) => manager,
      ),
    );
    if (found.size > 0) return [...found];
    if (existsSync(path.join(directory, '.git')) || path.dirname(directory) === directory)
      return [];
  }
}

function frameworkOf(root: string, dependencies: Record<string, string>): Framework {
  if (dependencies.next) {
    for (const appDir of ['app', 'src/app'])
      if (isDirectory(path.join(root, appDir)))
        return { id: 'next-app', name: 'Next.js App Router', supported: true, appDir };
    const pages =
      isDirectory(path.join(root, 'pages')) || isDirectory(path.join(root, 'src/pages'));
    return {
      id: pages ? 'next-pages' : 'next',
      name: pages ? 'Next.js Pages Router' : 'Next.js',
      supported: false,
      reason: pages
        ? 'init sets up the App Router only; a Pages Router project needs the server route added by hand.'
        : 'No app/ or src/app/ folder was found, so init cannot tell where the route goes.',
    };
  }
  const other = OTHER_FRAMEWORKS.find(([dependency]) => dependencies[dependency]);
  return {
    id: other ? other[1].toLowerCase().replaceAll(' ', '-') : 'unknown',
    name: other ? other[1] : 'an unrecognised project',
    supported: false,
    reason: 'init sets up Next.js App Router projects only.',
  };
}

export function detectProject(root: string): Project {
  const file = path.join(root, 'package.json');
  if (!existsSync(file))
    throw new CliError(
      'no_project',
      `There is no package.json in ${root}. Run gridsay init from your app's folder.`,
    );
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new CliError('no_project', 'package.json is not valid JSON. Fix it and run init again.');
  }
  const parsed = packageJsonSchema.safeParse(json);
  if (!parsed.success)
    throw new CliError('no_project', 'package.json has dependencies in an unexpected form.');
  const dependencies = { ...parsed.data.devDependencies, ...parsed.data.dependencies };
  const has = (name: string) => dependencies[name] !== undefined;
  const notes: string[] = [];

  const tables: GridLibrary[] = [];
  if (has('@mui/x-data-grid-premium')) tables.push('mui-x');
  else if (has('@mui/x-data-grid') || has('@mui/x-data-grid-pro'))
    notes.push(
      'MUI X Data Grid is installed, but its AI Assistant needs Data Grid Premium (@mui/x-data-grid-premium).',
    );
  const tanstack = dependencies['@tanstack/react-table'] ?? dependencies['@tanstack/table-core'];
  if (tanstack !== undefined) {
    tables.push('tanstack-table');
    if (/^[\^~]?8\./.test(tanstack))
      notes.push(
        'TanStack Table v8 is installed; @gridsay/tanstack-table works with v9 (9.3.1 or later).',
      );
  }
  if (has('ag-grid-enterprise')) tables.push('ag-grid');
  else if (has('ag-grid-community') || has('ag-grid-react'))
    notes.push(
      'AG Grid is installed, but its AI Toolkit needs AG Grid Enterprise (ag-grid-enterprise).',
    );

  const candidates = packageManagerOf(root, parsed.data.packageManager);
  return {
    root,
    framework: frameworkOf(root, dependencies),
    typescript: existsSync(path.join(root, 'tsconfig.json')) || has('typescript'),
    packageManager: candidates.length === 1 ? (candidates[0] ?? null) : null,
    packageManagerCandidates: candidates,
    tables,
    notes,
  };
}
