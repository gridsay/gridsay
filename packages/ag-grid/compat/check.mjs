import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const version = process.argv[2];
assert(version === '36.0.0' || version === '36', 'Choose 36.0.0 or the latest 36.x (36)');
const root = fileURLToPath(new URL('../../../', import.meta.url));
const directory = await mkdtemp(join(tmpdir(), 'ag-grid-compat-'));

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
      name: 'ag-grid-type-compat',
      private: true,
      dependencies: { 'ag-grid-community': version },
    }),
  );
  assert.equal(run(['install', '--ignore-scripts'], directory).status, 0);
  const community = join(directory, 'node_modules/ag-grid-community');
  const manifest = JSON.parse(await readFile(join(community, 'package.json'), 'utf8'));
  console.log(`Typecheck only: ag-grid-community ${manifest.version}`);
  const original = join(community, manifest.types);
  const config = {
    extends: join(root, 'tsconfig.base.json'),
    compilerOptions: { paths: { 'ag-grid-community': [original] } },
    files: [fileURLToPath(new URL('./grid-api.ts', import.meta.url))],
  };
  const configPath = join(directory, 'tsconfig.json');
  const compile = async () => {
    await writeFile(configPath, JSON.stringify(config));
    return run(['exec', 'tsc', '--project', configPath, '--pretty', 'false']);
  };
  assert.equal((await compile()).status, 0, 'Community GridApi must fit the assistant');
  const stub = join(directory, 'without-getColumn.d.ts');
  await writeFile(
    stub,
    `import type { GridApi as RealGridApi } from ${JSON.stringify(original)};\n` +
      "export type GridApi<TData = unknown> = Omit<RealGridApi<TData>, 'getColumn'>;\n",
  );
  config.compilerOptions.paths['ag-grid-community'] = [stub];
  const result = await compile();
  assert.notEqual(result.status, 0, 'Removing getColumn must fail typechecking');
  assert.match(result.stdout, /TS2741/);
  assert.match(result.stdout, /Property 'getColumn' is missing.*required in type 'AgGridApi'/);
  console.log('Confirmed: a stand-in without getColumn fails at createAgGridAssistant.');
} finally {
  await rm(directory, { recursive: true, force: true });
}
