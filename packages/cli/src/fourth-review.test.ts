import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createHarness, fixture, git, type Harness } from './testing/harness';

// Each test reproduces a case from the fourth review.

let harness: Harness;
afterEach(() => {
  harness?.expectNoSecrets();
  vi.restoreAllMocks();
});

const MUI = { next: '16.4.6', react: '19.3.1', '@mui/x-data-grid-premium': '9.18.0' };
const read = (root: string, file: string) => readFileSync(path.join(root, file), 'utf8');

async function signedIn(root: string) {
  harness = createHarness({ cwd: root });
  await harness.signIn();
}

describe('1. outside git, only trailing ASCII spaces are dropped from a .gitignore line', () => {
  test.each([
    ['a tab', '.env.local\t'],
    ['a non-breaking space', '.env.local '],
  ])('%s after the name does not ignore the file', async (_case, line) => {
    const root = fixture({ dependencies: MUI, git: false, files: { '.gitignore': `${line}\n` } });
    await signedIn(root);
    expect(await harness.run('init', '--json', '--yes')).toBe(0);
    expect(read(root, '.gitignore')).toBe(`${line}\n/.env.local\n`);
  });
});

describe('2. the home folder is not a project', () => {
  test('a home folder with package.json and .git, and git only under it', async () => {
    harness = createHarness();
    const home = harness.home;
    writeFileSync(path.join(home, 'package.json'), '{}');
    git(home, 'init', '-q');
    mkdirSync(path.join(home, '.local/bin'), { recursive: true });
    symlinkSync('/usr/bin/git', path.join(home, '.local/bin/git'));
    const root = path.join(home, 'code/app');
    mkdirSync(path.join(root, 'app'), { recursive: true });
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ dependencies: MUI }));
    git(root, 'init', '-q');
    harness.ctx.cwd = root;
    await harness.signIn();
    // Only the git under the home folder: on Linux /bin is /usr/bin, which has one too.
    harness.ctx.env.PATH = path.join(home, '.local/bin');
    expect(await harness.run('init', '--json', '--yes')).toBe(0);
    expect(read(root, '.gitignore')).toBe('/.env.local\n');
  });

  test('a skipped git is named, with the folder that made it untrusted', async () => {
    const root = fixture({ dependencies: MUI });
    const bin = path.join(root, 'node_modules/.bin');
    mkdirSync(bin, { recursive: true });
    symlinkSync('/usr/bin/git', path.join(bin, 'git'));
    await signedIn(root);
    harness.ctx.env.PATH = bin;
    expect(await harness.run('init', '--yes')).toBe(7);
    expect(harness.stderr).toContain(`${path.join(bin, 'git')}`);
    expect(harness.stderr).toContain('inside a node_modules folder');
  });
});

describe('3. a key that may have been created is always announced', () => {
  const keysAnswer = (response: () => Response) => (pathname: string) =>
    pathname === '/api/cli/keys' ? response() : undefined;

  test('201 with a body the tool cannot read', async () => {
    const root = fixture({ dependencies: MUI, files: { '.gitignore': '.env*\n' } });
    await signedIn(root);
    harness.state.intercept = keysAnswer(() => new Response('not json', { status: 201 }));
    expect(await harness.run('init', '--yes')).toBe(8);
    expect(harness.stderr).toContain('was created but not saved: delete it at');
  });

  test.each([
    [
      'a network error',
      () => {
        throw new TypeError('fetch failed');
      },
    ],
    ['a 503', () => new Response('', { status: 503 })],
  ])('%s', async (_case, answer) => {
    const root = fixture({ dependencies: MUI, files: { '.gitignore': '.env*\n' } });
    await signedIn(root);
    harness.state.intercept = keysAnswer(answer);
    expect(await harness.run('init', '--yes')).toBe(8);
    expect(harness.stderr).toContain('may have been created: look for it at');
  });
});

describe('5. --json and the help agree', () => {
  test('the help says --help and --version print text', async () => {
    harness = createHarness();
    expect(await harness.run('--help', '--json')).toBe(0);
    expect(harness.stdout).toContain('--help and --version print text');
  });
});
