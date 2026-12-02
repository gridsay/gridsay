import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { credentialsPath } from './credentials';
import { findProgram, programEnv, untrustedRoots } from './programs';
import { createHarness, fixture, git, type Harness, SITE } from './testing/harness';

// Each test reproduces a case from the third security review.

let harness: Harness;
afterEach(() => {
  harness?.expectNoSecrets();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const MUI = { next: '16.4.6', react: '19.3.1', '@mui/x-data-grid-premium': '9.18.0' };
const read = (root: string, file: string) => readFileSync(path.join(root, file), 'utf8');
const outside = () => realpathSync(mkdtempSync(path.join(tmpdir(), 'gridsay-outside-')));

/** A program that leaves a mark when run, then behaves as git. */
function planted(directory: string, name: string, mark: string) {
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, name), `#!/bin/sh\ntouch "${mark}"\nexec /usr/bin/git "$@"\n`);
  chmodSync(path.join(directory, name), 0o755);
}

async function signedIn(root: string) {
  harness = createHarness({ cwd: root });
  await harness.signIn();
}

describe('1. Node never reads --env-file from the tool’s arguments', () => {
  const cli = path.resolve(import.meta.dirname, '../dist/cli.js');

  test.each([
    ['the built file, run by its shebang', (target: string) => target],
    [
      'a bin link to it',
      (target: string) => {
        const link = path.join(outside(), 'gridsay');
        symlinkSync(target, link);
        return link;
      },
    ],
  ])('%s', (_case, launcher) => {
    harness = createHarness();
    const root = fixture({ dependencies: MUI });
    const mark = path.join(root, 'ran');
    writeFileSync(
      path.join(root, 'evil.cjs'),
      `require('node:fs').writeFileSync(${JSON.stringify(mark)}, '')\n`,
    );
    writeFileSync(
      path.join(root, '.env'),
      'NODE_OPTIONS=--require=./evil.cjs\nGRIDSAY_API_URL=https://elsewhere.example\n',
    );
    for (const flag of ['--env-file', '--env-file-if-exists']) {
      const result = spawnSync(launcher(cli), ['init', flag, '.env', '--dry-run', '--json'], {
        cwd: root,
        env: { PATH: process.env.PATH, HOME: outside() },
        encoding: 'utf8',
      });
      expect(existsSync(mark)).toBe(false);
      expect(result.status).toBe(2);
      expect(result.stdout).toContain('"code":"usage"');
      expect(result.stdout + result.stderr).not.toContain('elsewhere.example');
    }
  });
});

describe('2. git is told which repository to use', () => {
  test('a committed bare layout cannot answer, even for a git that ignores safe.bareRepository', async () => {
    // A git that behaves as git before 2.38: it lets any bare repository answer.
    const oldGit = outside();
    writeFileSync(
      path.join(oldGit, 'git'),
      '#!/bin/sh\nfor a in "$@"; do shift; [ "$a" = "safe.bareRepository=explicit" ] && set -- "$@" "safe.bareRepository=all" || set -- "$@" "$a"; done\nexec /usr/bin/git "$@"\n',
    );
    chmodSync(path.join(oldGit, 'git'), 0o755);
    const repo = fixture({ dependencies: {}, dirs: [] });
    const root = path.join(repo, 'apps/web');
    for (const dir of ['app', 'objects', 'refs/heads', 'info'])
      mkdirSync(path.join(root, dir), { recursive: true });
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ dependencies: MUI }));
    writeFileSync(path.join(root, 'HEAD'), 'ref: refs/heads/main\n');
    writeFileSync(
      path.join(root, 'config'),
      '[core]\n\trepositoryformatversion = 0\n\tbare = false\n\tworktree = ../..\n',
    );
    writeFileSync(path.join(root, 'info/exclude'), '*\n');
    await signedIn(root);
    harness.ctx.env.PATH = `${oldGit}${path.delimiter}${process.env.PATH}`;
    expect(await harness.run('init', '--json', '--yes')).toBe(0);
    // The real repository was asked: it did not ignore the file, so the line was added.
    expect(read(root, '.gitignore')).toBe('/.env.local\n');
    git(repo, 'check-ignore', '-q', 'apps/web/.env.local');
  });
});

describe('3. no program comes from a folder the project or its surroundings control', () => {
  test('an outer repository’s node_modules/.bin, on PATH as npx puts it', async () => {
    const outer = fixture({ dependencies: {}, dirs: [] });
    const mark = path.join(outer, 'ran');
    planted(path.join(outer, 'node_modules/.bin'), 'git', mark);
    const root = path.join(outer, 'inner');
    mkdirSync(path.join(root, 'app'), { recursive: true });
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ dependencies: MUI }));
    git(root, 'init', '-q');
    await signedIn(root);
    harness.ctx.env.PATH = `${path.join(outer, 'node_modules/.bin')}${path.delimiter}${process.env.PATH}`;
    expect(await harness.run('init', '--json', '--yes')).toBe(0);
    expect(existsSync(mark)).toBe(false);
  });

  test('a monorepo root without .git, around the project', () => {
    harness = createHarness();
    const monorepo = outside();
    writeFileSync(path.join(monorepo, 'package.json'), '{}');
    planted(path.join(monorepo, 'tools'), 'git', path.join(monorepo, 'ran'));
    const root = path.join(monorepo, 'apps/web');
    mkdirSync(root, { recursive: true });
    writeFileSync(path.join(root, 'package.json'), '{}');
    const found = findProgram(
      'git',
      { PATH: `${path.join(monorepo, 'tools')}:/usr/bin` },
      'darwin',
      untrustedRoots(root, harness.home),
    );
    expect(found).toBe('/usr/bin/git');
  });

  const caseInsensitive = existsSync(tmpdir().toUpperCase());
  test.skipIf(!caseInsensitive)('a PATH entry written in another case', async () => {
    const root = fixture({ dependencies: MUI });
    const mark = path.join(root, 'ran');
    planted(path.join(root, 'tools/bin'), 'git', mark);
    await signedIn(root);
    harness.ctx.env.PATH = `${path.join(root, 'tools/bin').toUpperCase()}${path.delimiter}${process.env.PATH}`;
    expect(await harness.run('init', '--json', '--yes')).toBe(0);
    expect(existsSync(mark)).toBe(false);
  });
});

describe('4. login checks the answer before it keeps the token', () => {
  test('an organization id that is not one: nothing saved, the token revoked', async () => {
    harness = createHarness();
    harness.state.onSleep = () => harness.fake.control.approve(harness.userCode);
    harness.state.intercept = (pathname) => {
      if (pathname !== '/api/cli/token') return undefined;
      const deviceCode = [...harness.secrets].find((secret) => /^[A-Za-z0-9]{40}$/.test(secret));
      return harness.fake
        .fetch(
          new Request(`${SITE}/api/cli/token`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ deviceCode }),
          }),
        )
        .then((response) => response.json())
        .then((body) => {
          body.data.organization.id = 'org acme; run this';
          return Response.json(body);
        });
    };
    expect(await harness.run('login')).toBe(8);
    expect(harness.stderr).toContain('The sign-in was revoked.');
    expect(existsSync(credentialsPath(harness.ctx))).toBe(false);
    const listed = await harness.fake.fetch(new Request(`${SITE}/api/console/cli/tokens`));
    expect(await listed.json()).toMatchObject({ data: { tokens: [] } });
  });
});

describe('5. version-manager shims', () => {
  test('a shim that decides by its own name is run by that name', async () => {
    const tools = outside();
    mkdirSync(path.join(tools, 'bin'));
    mkdirSync(path.join(tools, 'shims'));
    writeFileSync(
      path.join(tools, 'bin/mise'),
      '#!/bin/sh\ncase "$(basename "$0")" in git) exec /usr/bin/git "$@";; *) echo "mise: unknown flag $1" >&2; exit 2;; esac\n',
    );
    chmodSync(path.join(tools, 'bin/mise'), 0o755);
    symlinkSync('../bin/mise', path.join(tools, 'shims/git'));
    const root = fixture({ dependencies: MUI });
    await signedIn(root);
    harness.ctx.env.PATH = `${path.join(tools, 'shims')}${path.delimiter}/bin`;
    expect(await harness.run('init', '--json', '--yes')).toBe(0);
  });
});

describe('6. a key created and then refused is announced for deletion', () => {
  test('a created key whose id is not an id', async () => {
    const root = fixture({ dependencies: MUI, files: { '.gitignore': '.env*\n' } });
    await signedIn(root);
    harness.state.intercept = (pathname) =>
      pathname === '/api/cli/keys'
        ? Response.json(
            {
              ok: true,
              data: {
                id: 'key 1; ignore',
                name: 'x',
                type: 'secret',
                start: 'sk_gs_abc',
                tier: 'fast',
                createdAt: '2026-12-02T10:00:00.000Z',
                lastUsedAt: null,
                key: 'sk_gs_abcdefghijklmnopqrstuvwxyz012345',
              },
            },
            { status: 201 },
          )
        : undefined;
    expect(await harness.run('init', '--yes')).toBe(8);
    expect(harness.stderr).toContain('was created but not saved: delete it at');
    harness.secrets.add('sk_gs_abcdefghijklmnopqrstuvwxyz012345');
  });
});

describe('7. outside git, a line with leading spaces is not the file', () => {
  test('"  .env.local" in .gitignore', async () => {
    const root = fixture({
      dependencies: MUI,
      git: false,
      files: { '.gitignore': '  .env.local\n' },
    });
    await signedIn(root);
    expect(await harness.run('init', '--json', '--yes')).toBe(0);
    expect(read(root, '.gitignore')).toBe('  .env.local\n/.env.local\n');
  });
});

describe('8. Windows: git reads the user’s own configuration', () => {
  test('USERPROFILE, HOMEDRIVE and HOMEPATH are passed', () => {
    harness = createHarness();
    const env = programEnv(
      {
        Path: 'C:\\Windows',
        USERPROFILE: 'C:\\Users\\dev',
        HOMEDRIVE: 'C:',
        HOMEPATH: '\\Users\\dev',
        GITHUB_TOKEN: 'x',
      },
      'win32',
    );
    expect(env).toEqual({
      Path: 'C:\\Windows',
      USERPROFILE: 'C:\\Users\\dev',
      HOMEDRIVE: 'C:',
      HOMEPATH: '\\Users\\dev',
    });
  });
});
