import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { type InitOutput, initOutputSchema } from './output-schema';
import { routeFiles, TABLES } from './project/tables';
import { createHarness, fixture, GATEWAY, git, type Harness } from './testing/harness';

let harness: Harness;
afterEach(() => {
  harness.expectNoSecrets();
  vi.restoreAllMocks();
});

const NEXT = { next: '16.4.6', react: '19.3.1' };
const read = (root: string, file: string) => readFileSync(path.join(root, file), 'utf8');

async function signedIn(root: string) {
  harness = createHarness({ cwd: root });
  await harness.signIn();
  return harness;
}

function initOutput(): InitOutput {
  return initOutputSchema.parse(harness.json());
}

/** The key the fake created, the only place a test may see it. */
function createdKey(): string {
  const key = [...harness.secrets].filter((secret) => secret.startsWith('sk_gs_')).at(-1);
  if (!key) throw new Error('No key was created');
  return key;
}

describe('init on a Next.js App Router project', () => {
  test.each([
    ['mui-x', '@mui/x-data-grid-premium', 'pnpm-lock.yaml', 'pnpm', true],
    ['tanstack-table', '@tanstack/react-table', 'yarn.lock', 'yarn', true],
    ['ag-grid', 'ag-grid-enterprise', 'bun.lock', 'bun', true],
    ['tanstack-table', '@tanstack/table-core', 'package-lock.json', 'npm', false],
  ] as const)(
    '%s from %s, with %s, TypeScript %s',
    async (table, dependency, lockfile, manager, typescript) => {
      const root = fixture({
        dependencies: { ...NEXT, [dependency]: '9.0.0' },
        lockfile,
        typescript,
      });
      await signedIn(root);
      expect(await harness.run('init', '--json', '--yes')).toBe(0);
      const output = initOutput();
      const info = TABLES[table];
      const extension = typescript ? 'ts' : 'js';

      expect(output.project).toEqual({
        framework: { id: 'next-app', name: 'Next.js App Router', supported: true },
        typescript,
        packageManager: manager,
        table,
      });
      // The env file: both variables, the key nowhere else, readable only by the user.
      expect(read(root, '.env.local')).toBe(
        `# Gridsay, written by gridsay init. Server only: never commit this file.\nGRIDSAY_URL=${GATEWAY}\nGRIDSAY_SECRET_KEY=${createdKey()}\n`,
      );
      expect(statSync(path.join(root, '.env.local')).mode & 0o777).toBe(0o600);
      expect(output.key).toMatchObject({
        name: 'CLI · dev-laptop',
        start: createdKey().slice(0, 12),
      });
      expect(output.variables).toEqual({ GRIDSAY_URL: 'write', GRIDSAY_SECRET_KEY: 'write' });
      expect(output.gatewayUrl).toBe(GATEWAY);
      // .gitignore did not exist: it is created, and git now ignores the file.
      expect(output.gitignore).toEqual({ file: '.gitignore', added: '/.env.local' });
      expect(read(root, '.gitignore')).toBe('/.env.local\n');
      // The route, from the example, including authorize.
      expect(output.files).toEqual([
        { path: `app/api/${info.route}/route.${extension}`, action: 'create' },
        { path: `app/api/${info.route}/authorize.${extension}`, action: 'create' },
        { path: `app/api/${info.route}/env.${extension}`, action: 'create' },
      ]);
      for (const file of routeFiles(info, 'app', typescript))
        expect(read(root, file.path)).toBe(file.content);
      expect(read(root, `app/api/${info.route}/authorize.${extension}`)).toContain(
        'if (isDevelopment()) return null;',
      );
      // The install runs the project's code, so it is not run: its exact command is a next step.
      const command =
        manager === 'npm' ? `npm install ${info.package}` : `${manager} add ${info.package}`;
      expect(harness.installs).toEqual([]);
      expect(output.install).toEqual({ command, status: 'not_run' });
      expect(output.nextSteps[0]).toMatchObject({ id: 'install', code: command });
      expect(harness.stdout).toBe(`${JSON.stringify(output)}\n`);
      // What is left, for an agent to apply.
      expect(output.nextSteps.map((step) => step.id)).toEqual([
        'install',
        'component',
        'authorize',
        'restart',
        'verify',
      ]);
      const component = output.nextSteps.find((step) => step.id === 'component');
      expect(component?.code).toContain(`url: '/api/${info.route}'`);
      expect(component?.language).toBe(typescript ? 'tsx' : 'jsx');
    },
  );

  test('for a person: says what it will do, the key prefix and the file, never the key', async () => {
    const root = fixture({
      dependencies: { ...NEXT, '@mui/x-data-grid-premium': '9.18.0' },
      lockfile: 'pnpm-lock.yaml',
      files: { '.gitignore': 'node_modules\n.env*\n' },
    });
    await signedIn(root);
    expect(await harness.run('init', '--yes')).toBe(0);
    expect(harness.stdout).toContain('init will:');
    expect(harness.stdout).toContain(
      `Wrote GRIDSAY_SECRET_KEY (${createdKey().slice(0, 12)}…) and GRIDSAY_URL to .env.local.`,
    );
    expect(harness.stdout).toContain('createPromptResolver');
    // Already ignored by `.env*`: .gitignore is left alone.
    expect(read(root, '.gitignore')).toBe('node_modules\n.env*\n');
  });

  test('src/app, and a monorepo whose lockfile is above the app', async () => {
    const repo = fixture({ dependencies: {}, dirs: [], lockfile: 'pnpm-lock.yaml' });
    const root = path.join(repo, 'apps/web');
    mkdirSync(path.join(root, 'src/app'), { recursive: true });
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ dependencies: { ...NEXT, '@tanstack/react-table': '9.3.1' } }),
    );
    await signedIn(root);
    expect(await harness.run('init', '--json', '--yes')).toBe(0);
    const output = initOutput();
    expect(output.project).toMatchObject({ packageManager: 'pnpm', typescript: false });
    expect(output.files[0]?.path).toBe('src/app/api/tanstack-table/route.js');
    expect(read(root, 'src/app/api/tanstack-table/authorize.js')).toContain(
      'src/app/api/tanstack-table/authorize.js',
    );
  });
});

describe('init and an existing env file', () => {
  test('with both variables: keeps them, creates no key, needs no sign-in', async () => {
    const env =
      'OTHER=1\nGRIDSAY_URL=https://api.gridsay.com\nGRIDSAY_SECRET_KEY=sk_gs_existing_value\n';
    const root = fixture({
      dependencies: { ...NEXT, '@mui/x-data-grid-premium': '9.18.0' },
      files: { '.env.local': env, '.gitignore': '.env.local\n' },
    });
    harness = createHarness({ cwd: root });
    harness.secrets.add('sk_gs_existing_value');
    expect(await harness.run('init', '--json', '--yes')).toBe(0);
    const output = initOutput();
    expect(output.variables).toEqual({ GRIDSAY_URL: 'keep', GRIDSAY_SECRET_KEY: 'keep' });
    expect(output.key).toBeNull();
    expect(read(root, '.env.local')).toBe(env);
    expect(harness.requests).toEqual([]);
    expect(output.install).toEqual({
      command: 'npm install @gridsay/mui-x-data-grid',
      status: 'not_run',
    });
  });

  test('with --force: replaces both and says the old key still works', async () => {
    const root = fixture({
      dependencies: { ...NEXT, '@mui/x-data-grid-premium': '9.18.0' },
      files: {
        '.env.local':
          'GRIDSAY_SECRET_KEY=sk_gs_old_value_1\nOTHER=1\nGRIDSAY_URL=https://old.example\n',
        '.gitignore': '.env.local\n',
      },
    });
    await signedIn(root);
    harness.secrets.add('sk_gs_old_value_1');
    expect(await harness.run('init', '--yes', '--force')).toBe(0);
    expect(read(root, '.env.local')).toBe(
      `GRIDSAY_SECRET_KEY=${createdKey()}\nOTHER=1\nGRIDSAY_URL=${GATEWAY}\n`,
    );
    expect(harness.stdout).toContain('The key it replaced still works: delete it at');
  });

  test('without the variables: appends them and keeps every other line', async () => {
    const root = fixture({
      dependencies: { ...NEXT, '@mui/x-data-grid-premium': '9.18.0' },
      files: {
        '.env.local': 'DATABASE_URL=postgres://x\nGRIDSAY_SECRET_KEY=\n',
        '.gitignore': '.env*\n',
      },
    });
    await signedIn(root);
    expect(await harness.run('init', '--json', '--yes')).toBe(0);
    expect(read(root, '.env.local')).toBe(
      `DATABASE_URL=postgres://x\nGRIDSAY_SECRET_KEY=${createdKey()}\n\n# Gridsay, written by gridsay init. Server only: never commit this file.\nGRIDSAY_URL=${GATEWAY}\n`,
    );
  });

  test('committed to git: exits 7 and creates no key', async () => {
    const root = fixture({
      dependencies: { ...NEXT, '@mui/x-data-grid-premium': '9.18.0' },
      files: { '.env': 'A=1\n' },
    });
    git(root, 'add', '.env');
    git(root, 'commit', '-q', '-m', 'env');
    await signedIn(root);
    expect(await harness.run('init', '--json', '--yes', '--env-file', '.env')).toBe(7);
    expect(harness.json()).toMatchObject({ ok: false, code: 'env_not_ignored' });
    expect(harness.requests.filter((request) => request.path === '/api/cli/keys')).toEqual([]);
    expect(read(root, '.env')).toBe('A=1\n');
  });

  test('outside the project: refused', async () => {
    const root = fixture({ dependencies: { ...NEXT, '@mui/x-data-grid-premium': '9.18.0' } });
    harness = createHarness({ cwd: root });
    expect(await harness.run('init', '--json', '--yes', '--env-file', '../.env')).toBe(2);
    expect(harness.json()).toMatchObject({ code: 'unsafe_path' });
  });

  test('not a git repository and no .gitignore: creates one', async () => {
    const root = fixture({
      dependencies: { ...NEXT, '@mui/x-data-grid-premium': '9.18.0' },
      git: false,
    });
    await signedIn(root);
    expect(await harness.run('init', '--json', '--yes')).toBe(0);
    expect(read(root, '.gitignore')).toBe('/.env.local\n');
  });
});

describe('init asks, or requires flags', () => {
  const both = { ...NEXT, '@mui/x-data-grid-premium': '9.18.0', 'ag-grid-enterprise': '36.0.0' };

  test('--dry-run: prints the plan, signs in to nothing and writes nothing', async () => {
    const root = fixture({ dependencies: both, lockfile: 'pnpm-lock.yaml' });
    harness = createHarness({ cwd: root });
    expect(await harness.run('init', '--json', '--dry-run', '--table', 'ag-grid')).toBe(0);
    const output = initOutput();
    expect(output).toMatchObject({
      dryRun: true,
      changed: false,
      key: null,
      gitignore: { added: '/.env.local' },
      install: { command: 'pnpm add @gridsay/ag-grid', status: 'not_run' },
    });
    expect(output.notes.join(' ')).toContain('early access');
    expect(harness.requests).toEqual([]);
    expect(harness.installs).toEqual([]);
    expect(existsSync(path.join(root, '.env.local'))).toBe(false);
    expect(existsSync(path.join(root, '.gitignore'))).toBe(false);
    expect(existsSync(path.join(root, 'app/api'))).toBe(false);
  });

  test('non-interactive: several tables need --table, and changes need --yes', async () => {
    const root = fixture({ dependencies: both, lockfile: 'pnpm-lock.yaml' });
    harness = createHarness({ cwd: root });
    expect(await harness.run('init', '--json', '--yes')).toBe(2);
    expect(harness.json()).toMatchObject({
      code: 'choice_required',
      message: expect.stringContaining('--table mui-x or --table ag-grid'),
    });
    expect(await harness.run('init', '--json', '--table', 'mui-x')).toBe(2);
    expect(harness.json()).toMatchObject({ code: 'confirmation_required' });
    expect(existsSync(path.join(root, '.gitignore'))).toBe(false);
  });

  test('no lockfile: running the package manager needs --package-manager', async () => {
    const root = fixture({ dependencies: { ...NEXT, 'ag-grid-enterprise': '36.0.0' } });
    harness = createHarness({ cwd: root });
    expect(await harness.run('init', '--json', '--dry-run')).toBe(0);
    expect(initOutput().nextSteps[0]?.detail).toContain("your package manager's equivalent");
    expect(await harness.run('init', '--json', '--dry-run', '--run-package-manager')).toBe(2);
    expect(harness.json()).toMatchObject({ code: 'choice_required' });
    const flags = ['--run-package-manager', '--package-manager', 'bun'];
    expect(await harness.run('init', '--json', '--dry-run', ...flags)).toBe(0);
    expect(initOutput().install).toEqual({
      command: 'bun add @gridsay/ag-grid',
      status: 'planned',
    });
  });

  test('not signed in, non-interactive: exits 3 before writing anything', async () => {
    const root = fixture({ dependencies: { ...NEXT, '@mui/x-data-grid-premium': '9.18.0' } });
    harness = createHarness({ cwd: root });
    expect(await harness.run('init', '--json', '--yes')).toBe(3);
    expect(harness.json()).toMatchObject({ code: 'not_signed_in' });
    expect(existsSync(path.join(root, '.gitignore'))).toBe(false);
    expect(existsSync(path.join(root, 'app/api'))).toBe(false);
  });

  test('interactive: asks for the table, confirms, and signs in on the way', async () => {
    const root = fixture({ dependencies: both, lockfile: 'pnpm-lock.yaml' });
    harness = createHarness({ cwd: root });
    harness.ctx.interactive = true;
    harness.state.answers = ['ag-grid', 'y'];
    harness.state.onSleep = () => harness.fake.control.approve(harness.userCode);
    expect(await harness.run('init')).toBe(0);
    expect(harness.stdout).toContain(`Check that the page shows the code ${harness.userCode}`);
    expect(read(root, 'app/api/ag-grid/route.ts')).toContain('/api/v1/aggrid/prompt');
  });

  test('interactive, declined: changes nothing', async () => {
    const root = fixture({ dependencies: { ...NEXT, '@mui/x-data-grid-premium': '9.18.0' } });
    harness = createHarness({ cwd: root });
    harness.ctx.interactive = true;
    harness.state.answers = ['n'];
    expect(await harness.run('init')).toBe(0);
    expect(harness.stdout).toContain('Nothing was changed.');
    expect(existsSync(path.join(root, '.gitignore'))).toBe(false);
  });

  test('an existing route file is kept, even with --force', async () => {
    const root = fixture({
      dependencies: { ...NEXT, '@mui/x-data-grid-premium': '9.18.0' },
      files: {
        'app/api/ai-assistant/authorize.ts': 'export const mine = true;\n',
        '.env.local':
          'GRIDSAY_URL=https://api.gridsay.com\nGRIDSAY_SECRET_KEY=sk_gs_existing_value\n',
        '.gitignore': '.env.local\n',
      },
    });
    harness = createHarness({ cwd: root });
    harness.secrets.add('sk_gs_existing_value');
    expect(await harness.run('init', '--json', '--yes')).toBe(0);
    expect(initOutput().files.map((file) => file.action)).toEqual(['create', 'keep', 'create']);
    expect(read(root, 'app/api/ai-assistant/authorize.ts')).toBe('export const mine = true;\n');
    expect(await harness.run('init', '--json', '--yes')).toBe(0);
    expect(initOutput().files.map((file) => file.action)).toEqual([
      'unchanged',
      'keep',
      'unchanged',
    ]);
  });
});

describe('init on a project it does not set up', () => {
  test.each([
    ['Vite', { vite: '7.0.0', react: '19.3.1', '@tanstack/react-table': '9.3.1' }, ['src']],
    ['Next.js Pages Router', { ...NEXT, '@tanstack/react-table': '9.3.1' }, ['pages']],
  ])('%s: prints the manual steps and changes nothing', async (name, dependencies, dirs) => {
    const root = fixture({ dependencies, dirs });
    harness = createHarness({ cwd: root });
    expect(await harness.run('init', '--json', '--yes')).toBe(0);
    const output = initOutput();
    expect(output.project.framework).toMatchObject({ name, supported: false });
    expect(output.changed).toBe(false);
    expect(output.nextSteps.map((step) => step.id)).toEqual([
      'key',
      'env',
      'route',
      'install',
      'component',
    ]);
    expect(output.nextSteps[2]?.code).toContain('const refused = await authorize(request);');
    expect(harness.requests).toEqual([]);
    expect(existsSync(path.join(root, '.gitignore'))).toBe(false);
  });

  test('no package.json: exits 2', async () => {
    harness = createHarness();
    expect(await harness.run('init', '--json')).toBe(2);
    expect(harness.json()).toMatchObject({ code: 'no_project' });
  });
});
