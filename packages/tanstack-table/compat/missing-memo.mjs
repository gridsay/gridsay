import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = await mkdtemp(join(tmpdir(), 'tanstack-missing-memo-'));
try {
  const original = import.meta.resolve('@tanstack/table-core');
  const exports = Object.keys(await import(original)).filter((name) => name !== 'tableMemo');
  assert(exports.length > 0);
  const stub = join(directory, 'table-core.mjs');
  await writeFile(stub, `export { ${exports.join(', ')} } from ${JSON.stringify(original)};\n`);
  const config = join(directory, 'vitest.config.mjs');
  await writeFile(
    config,
    `export default { resolve: { alias: [{ find: /^@tanstack\\/table-core$/, replacement: ${JSON.stringify(stub)} }] } };\n`,
  );
  const result = spawnSync(
    'pnpm',
    ['exec', 'vitest', 'run', 'src/group.test.ts', '--config', config],
    {
      cwd: fileURLToPath(new URL('../', import.meta.url)),
      encoding: 'utf8',
    },
  );
  if (result.error) throw result.error;
  const output = result.stdout + result.stderr;
  process.stdout.write(output);
  assert.notEqual(result.status, 0, 'Grouping must fail without tableMemo');
  assert.match(output, /tableMemo/);
  assert.match(output, /no .*export|not.*function|does not provide an export/i);
  console.log('Confirmed: removing tableMemo breaks the real grouping tests.');
} finally {
  await rm(directory, { recursive: true, force: true });
}
