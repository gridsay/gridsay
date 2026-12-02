import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const manager = process.argv[2];
assert(['npm', 'pnpm', 'bun'].includes(manager), 'Choose npm, pnpm or bun');
const root = fileURLToPath(new URL('../../../', import.meta.url));
const directory = await mkdtemp(join(tmpdir(), `tanstack-${manager}-`));

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${command} ${args.join(' ')} failed`);
}

try {
  for (const name of ['core', 'tanstack-table']) {
    run('pnpm', ['pack', '--pack-destination', directory], join(root, 'packages', name));
  }
  const app = join(directory, 'app');
  await cp(new URL('./template/', import.meta.url), app, { recursive: true });
  await cp(new URL('./smoke.tsx', import.meta.url), join(app, 'src/smoke.test.tsx'));
  const manifestPath = join(app, 'package.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  for (const name of ['core', 'tanstack-table']) {
    const tarballs = (await readdir(directory)).filter(
      (file) => file.startsWith(`gridsay-${name}-`) && file.endsWith('.tgz'),
    );
    assert.equal(tarballs.length, 1);
    manifest.dependencies[`@gridsay/${name}`] = `file:${join(directory, tarballs[0])}`;
  }
  // Resolve the unpublished transitive dependency from the same packed build.
  const overrides = { '@gridsay/core': manifest.dependencies['@gridsay/core'] };
  manifest.pnpm = { overrides };
  manifest.overrides = overrides;
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  run(manager, ['install'], app);
  for (const script of ['typecheck', 'test', 'build']) run(manager, ['run', script], app);
  const dist = join(app, 'node_modules/@gridsay/tanstack-table/dist');
  let total = 0;
  for (const entry of (await readdir(dist)).filter((file) => file.endsWith('.js'))) {
    const bytes = await readFile(join(dist, entry));
    const size = gzipSync(bytes).length;
    total += size;
    console.log(`${manager}: ${entry}: ${size} bytes gzip`);
  }
  console.log(`${manager}: all package JS entries and shared chunks: ${total} bytes gzip`);
  for (const file of await readdir(join(app, 'dist/assets'))) {
    if (!file.endsWith('.js')) continue;
    const bytes = await readFile(join(app, 'dist/assets', file));
    console.log(`${manager}: app ${file}: ${gzipSync(bytes).length} bytes gzip`);
  }
} finally {
  await rm(directory, { recursive: true, force: true });
}
