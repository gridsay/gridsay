import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkDeclarations, releaseType } from './declarations.mjs';

const PUBLISHED = 'export type Options = { publishableKey?: string };\n';
const WIDENED = 'export type Options = { publishableKey?: string | undefined };\n';

/**
 * A repository with one package `@scope/core` and a registry that has `published` of it with
 * PUBLISHED declarations. `lookup` decides what the registry answers for the package's version.
 */
async function fixture({ local, published = '0.1.0', declarations, changeset, lookup = 'found' }) {
  const root = await mkdtemp(join(tmpdir(), 'declarations-test-'));
  const dir = join(root, 'packages', 'core');
  await mkdir(join(dir, 'dist'), { recursive: true });
  await writeFile(
    join(dir, 'package.json'),
    JSON.stringify({ name: '@scope/core', version: local }),
  );
  await writeFile(join(dir, 'dist', 'index.d.ts'), declarations);
  await mkdir(join(root, '.changeset'));
  if (changeset) {
    await writeFile(
      join(root, '.changeset', 'next.md'),
      `---\n'@scope/core': ${changeset}\n---\n\nNext.\n`,
    );
  }
  const packed = join(root, 'packed');
  await mkdir(join(packed, 'package', 'dist'), { recursive: true });
  await writeFile(join(packed, 'package', 'dist', 'index.d.ts'), PUBLISHED);
  const tgz = join(root, 'core.tgz');
  assert.equal(spawnSync('tar', ['-czf', tgz, '-C', packed, 'package']).status, 0);
  const registry = {
    view(spec, field) {
      if (lookup === 'missing') return { found: false };
      if (lookup === 'unreachable') throw new Error('getaddrinfo ENOTFOUND registry.npmjs.org');
      if (field === 'version') return { found: true, value: published };
      return { found: true, value: `https://registry.example/${spec}.tgz` };
    },
    tarball: async () => readFile(tgz),
  };
  const lines = [];
  const run = () => checkDeclarations(root, registry, (line) => lines.push(line));
  return { run, lines, done: () => rm(root, { recursive: true, force: true }) };
}

test('a patch with the published declarations passes', async () => {
  const f = await fixture({ local: '0.1.1', declarations: PUBLISHED });
  assert.deepEqual(await f.run(), []);
  await f.done();
});

test('a patch that widens a type fails, versioned or pending', async () => {
  for (const options of [
    { local: '0.1.1', declarations: WIDENED },
    { local: '0.1.0', declarations: WIDENED, changeset: 'patch' },
    { local: '0.1.0', declarations: WIDENED },
  ]) {
    const f = await fixture(options);
    assert.deepEqual(await f.run(), ['@scope/core'], JSON.stringify(options));
    await f.done();
  }
});

test('a versioned patch is checked even when a minor is pending for a later release', async () => {
  const f = await fixture({ local: '0.1.1', declarations: WIDENED, changeset: 'minor' });
  assert.deepEqual(await f.run(), ['@scope/core']);
  await f.done();
});

test('a versioned major is exempt even when a patch is pending', async () => {
  const f = await fixture({ local: '1.0.0', declarations: WIDENED, changeset: 'patch' });
  assert.deepEqual(await f.run(), []);
  assert.match(f.lines.join('\n'), /major release/);
  await f.done();
});

test('a pending minor or major, not yet versioned, is exempt', async () => {
  for (const changeset of ['minor', 'major']) {
    const f = await fixture({ local: '0.1.0', declarations: WIDENED, changeset });
    assert.deepEqual(await f.run(), [], changeset);
    await f.done();
  }
});

test('a package the registry does not have (404) is skipped', async () => {
  const f = await fixture({ local: '0.1.0', declarations: WIDENED, lookup: 'missing' });
  assert.deepEqual(await f.run(), []);
  assert.match(f.lines.join('\n'), /not on the registry/);
  await f.done();
});

test('a registry that cannot be asked fails the check', async () => {
  const f = await fixture({ local: '0.1.1', declarations: WIDENED, lookup: 'unreachable' });
  await assert.rejects(f.run(), /ENOTFOUND/);
  await f.done();
});

test('the release type: the version once versioned, the pending changeset before', () => {
  assert.equal(releaseType('0.1.1', '0.1.0', 'minor'), 'patch');
  assert.equal(releaseType('1.0.0', '0.1.0', 'patch'), 'major');
  assert.equal(releaseType('0.1.0', '0.1.0', 'major'), 'major');
  assert.equal(releaseType('0.1.0', '0.1.0', undefined), 'none');
});
