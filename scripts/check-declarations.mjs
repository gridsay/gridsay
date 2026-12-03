// A patch must not change types. For every published package whose next release is a patch, or
// no release at all, the built declaration files must be byte for byte those of its latest
// version on npm. Run after the build: before `changeset version` (the pending changesets say the
// release type) and after it (the versions say it).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const ORDER = { none: 0, patch: 1, minor: 2, major: 3 };

/** The release type each pending changeset gives a package: the highest wins. */
async function pending() {
  const dir = join(root, '.changeset');
  const types = new Map();
  for (const name of await readdir(dir)) {
    if (!name.endsWith('.md') || name === 'README.md') continue;
    const front = (await readFile(join(dir, name), 'utf8')).split('---')[1] ?? '';
    for (const [, pkg, type] of front.matchAll(
      /^\s*['"]?([^'":\s]+)['"]?\s*:\s*(patch|minor|major)/gm,
    )) {
      if ((ORDER[type] ?? 0) > (ORDER[types.get(pkg)] ?? 0)) types.set(pkg, type);
    }
  }
  return types;
}

function releaseType(local, published) {
  const [a, b] = [local, published].map((v) => v.split('.').map(Number));
  if (a[0] !== b[0]) return 'major';
  if (a[1] !== b[1]) return 'minor';
  return a[2] === b[2] ? 'none' : 'patch';
}

async function declarations(dir) {
  const files = new Map();
  const walk = async (path) => {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const full = join(path, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (/\.d\.(m|c)?ts$/.test(entry.name))
        files.set(relative(dir, full), await readFile(full, 'utf8'));
    }
  };
  await walk(dir);
  return files;
}

const view = (spec, field) => {
  const result = spawnSync('pnpm', ['view', spec, field, '--json'], { encoding: 'utf8' });
  if (result.status !== 0) return undefined;
  return JSON.parse(result.stdout);
};

const types = await pending();
const temp = await mkdtemp(join(tmpdir(), 'declarations-'));
let failed = false;
try {
  for (const name of await readdir(join(root, 'packages'))) {
    const dir = join(root, 'packages', name);
    const manifest = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
    if (manifest.private) continue;
    const published = view(manifest.name, 'version');
    if (!published) {
      console.log(`${manifest.name}: not on npm, nothing to compare`);
      continue;
    }
    const type = types.get(manifest.name) ?? releaseType(manifest.version, published);
    if (ORDER[type] > ORDER.patch) {
      console.log(`${manifest.name}: ${type} release, types may change`);
      continue;
    }
    const tarball = view(`${manifest.name}@${published}`, 'dist.tarball');
    const response = await fetch(tarball);
    assert.ok(response.ok, `${tarball}: ${response.status}`);
    const file = join(temp, `${name}.tgz`);
    await writeFile(file, Buffer.from(await response.arrayBuffer()));
    const out = join(temp, name);
    spawnSync('mkdir', ['-p', out]);
    assert.equal(spawnSync('tar', ['-xzf', file, '-C', out]).status, 0);
    const theirs = await declarations(join(out, 'package', 'dist'));
    const ours = await declarations(join(dir, 'dist'));
    const names = new Set([...theirs.keys(), ...ours.keys()]);
    const differing = [...names].filter((key) => theirs.get(key) !== ours.get(key));
    if (differing.length > 0) {
      failed = true;
      console.error(
        `${manifest.name}: a ${type} release changes ${differing.join(', ')} from ${published}`,
      );
    } else {
      console.log(
        `${manifest.name}: ${type === 'none' ? 'no release' : 'patch'}, declarations identical to ${published}`,
      );
    }
  }
} finally {
  await rm(temp, { recursive: true, force: true });
}
if (failed) process.exit(1);
