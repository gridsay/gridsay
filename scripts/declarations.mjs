// A patch must not change types. Every published package that is about to be released as a
// patch, or not released at all, must ship declaration files byte for byte equal to those of its
// latest version on npm. A minor or a major may change them.
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

const ORDER = { none: 0, patch: 1, minor: 2, major: 3 };

/** The release type each pending changeset gives a package: the highest wins. */
export async function pendingChangesets(root) {
  const dir = join(root, '.changeset');
  const types = new Map();
  let names = [];
  try {
    names = await readdir(dir);
  } catch {
    return types;
  }
  for (const name of names) {
    if (!name.endsWith('.md') || name === 'README.md') continue;
    const front = (await readFile(join(dir, name), 'utf8')).split('---')[1] ?? '';
    for (const [, pkg, type] of front.matchAll(
      /^\s*['"]?([^'":\s]+)['"]?\s*:\s*(patch|minor|major)/gm,
    )) {
      if (ORDER[type] > (ORDER[types.get(pkg)] ?? 0)) types.set(pkg, type);
    }
  }
  return types;
}

export function difference(local, published) {
  const [a, b] = [local, published].map((v) => v.split('.').map(Number));
  if (a[0] !== b[0]) return 'major';
  if (a[1] !== b[1]) return 'minor';
  return a[2] === b[2] ? 'none' : 'patch';
}

/**
 * What the next publish of a package is, against its latest version on npm. Once versioned
 * (`changeset version` has run), the version in package.json is what will be published, and any
 * changeset still pending is for a later release. Before that, the pending changesets say.
 */
export function releaseType(local, published, pending) {
  const versioned = difference(local, published);
  if (versioned !== 'none') return versioned;
  return pending ?? 'none';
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

/**
 * The npm registry over HTTP, decided from the status alone: `lookup` gives `null` for a 404 (the
 * registry does not have the package) and the latest version with its tarball otherwise; any
 * other status, or a failed request, throws.
 */
export function npmRegistry(
  base = process.env.npm_config_registry || 'https://registry.npmjs.org/',
) {
  const root = base.endsWith('/') ? base : `${base}/`;
  return {
    async lookup(name) {
      const url = new URL(name.replace('/', '%2f'), root);
      const response = await fetch(url, {
        headers: { accept: 'application/vnd.npm.install-v1+json' },
      });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
      const packument = await response.json();
      const version = packument['dist-tags']?.latest;
      const tarball = packument.versions?.[version]?.dist?.tarball;
      if (typeof version !== 'string' || typeof tarball !== 'string') {
        throw new Error(`${url}: no latest version with a tarball`);
      }
      return { version, tarball };
    },
    async download(url) {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    },
  };
}

/** Checks every package under `packages/`; resolves with what it found, one line each. */
export async function checkDeclarations(root, registry, log = console.log) {
  const pending = await pendingChangesets(root);
  const temp = await mkdtemp(join(tmpdir(), 'declarations-'));
  const failures = [];
  try {
    for (const name of (await readdir(join(root, 'packages'))).sort()) {
      const dir = join(root, 'packages', name);
      let manifest;
      try {
        manifest = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
      } catch {
        continue;
      }
      if (manifest.private) continue;
      const latest = await registry.lookup(manifest.name);
      if (!latest) {
        log(`${manifest.name}: not on the registry, nothing to compare`);
        continue;
      }
      const published = latest.version;
      const type = releaseType(manifest.version, published, pending.get(manifest.name));
      if (ORDER[type] > ORDER.patch) {
        log(`${manifest.name}: ${type} release, its types may change`);
        continue;
      }
      const file = join(temp, `${name}.tgz`);
      await writeFile(file, await registry.download(latest.tarball));
      const out = join(temp, name);
      await mkdir(out, { recursive: true });
      const untar = spawnSync('tar', ['-xzf', file, '-C', out]);
      if (untar.status !== 0) throw new Error(`${file}: tar failed`);
      const theirs = await declarations(join(out, 'package', 'dist'));
      const ours = await declarations(join(dir, 'dist'));
      const differing = [...new Set([...theirs.keys(), ...ours.keys()])].filter(
        (key) => theirs.get(key) !== ours.get(key),
      );
      if (differing.length > 0) {
        failures.push(manifest.name);
        log(
          `${manifest.name}: a ${type} release changes ${differing.join(', ')} from ${published}`,
        );
      } else {
        log(`${manifest.name}: ${type}, declarations identical to ${published}`);
      }
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
  return failures;
}
