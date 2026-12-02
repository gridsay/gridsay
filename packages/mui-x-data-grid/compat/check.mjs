import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const version = process.argv[2];
assert(version === '9.18.0' || version === '9', 'Choose 9.18.0 or the latest 9.x (9)');
const root = fileURLToPath(new URL('../../../', import.meta.url));
const directory = await mkdtemp(join(tmpdir(), 'mui-x-compat-'));

function run(args, cwd = root) {
  const result = spawnSync('pnpm', args, { cwd, encoding: 'utf8' });
  if (result.error) throw result.error;
  process.stdout.write(result.stdout + result.stderr);
  return result;
}

try {
  await writeFile(
    join(directory, 'package.json'),
    JSON.stringify({
      name: 'mui-x-type-compat',
      private: true,
      dependencies: {
        '@mui/x-data-grid-premium': version,
        '@mui/material': '^9',
        '@emotion/react': '^11',
        '@emotion/styled': '^11',
        react: '^19',
        'react-dom': '^19',
        '@types/react': '^19',
      },
    }),
  );
  assert.equal(run(['install', '--ignore-scripts'], directory).status, 0);
  const grid = join(directory, 'node_modules/@mui/x-data-grid-premium');
  const manifest = JSON.parse(await readFile(join(grid, 'package.json'), 'utf8'));
  console.log(`Typecheck only: @mui/x-data-grid-premium ${manifest.version}`);
  const config = {
    extends: join(root, 'tsconfig.base.json'),
    compilerOptions: { paths: { '@mui/x-data-grid-premium': [join(grid, manifest.types)] } },
    files: [fileURLToPath(new URL('./grid-types.ts', import.meta.url))],
  };
  const configPath = join(directory, 'tsconfig.json');
  const compile = async () => {
    await writeFile(configPath, JSON.stringify(config));
    return run(['exec', 'tsc', '--project', configPath, '--pretty', 'false']);
  };
  assert.equal((await compile()).status, 0, "The package's types must fit the grid's");
  // Not blind: a grid whose onPrompt and API differ must fail the same check.
  const stub = join(directory, 'different-grid.d.ts');
  await writeFile(
    stub,
    'export type DataGridPremiumProps = { onPrompt?: (prompt: string) => Promise<{ other: true }> };\n' +
      'export declare const useGridApiRef: () => { current: { other: true } | null };\n',
  );
  config.compilerOptions.paths['@mui/x-data-grid-premium'] = [stub];
  const result = await compile();
  assert.notEqual(result.status, 0, 'A grid with a different onPrompt and API must fail');
  assert.match(result.stdout, /TS2322/);
  console.log('Confirmed: a grid with a different onPrompt and API fails the check.');
} finally {
  await rm(directory, { recursive: true, force: true });
}
