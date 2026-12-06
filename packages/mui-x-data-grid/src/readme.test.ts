/// <reference types="node" />
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import type { PromptData, PromptRequest } from '@gridsay/core';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { fakeGrid } from './fake-grid';
import { createPromptResolver } from './index';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const readme = read('../README.md');
const squash = (text: string) => text.replace(/\s+/g, ' ');

/**
 * The release notes: the changeset until the release step runs `changeset version`, which
 * removes it and writes the notes into CHANGELOG.md.
 */
const releaseNotes = () => {
  const changeset = new URL('../../../.changeset/mui-x-data-grid-stable.md', import.meta.url);
  return existsSync(changeset) ? readFileSync(changeset, 'utf8') : read('../CHANGELOG.md');
};

/** The release notes for showing and hiding columns, until `changeset version` moves them. */
const HIDDEN_COLUMNS_NOTES = new URL(
  '../../../.changeset/mui-x-data-grid-hidden-columns.md',
  import.meta.url,
);

const ANSWER: PromptData = {
  conversationId: 'c1',
  select: -1,
  filters: [{ column: 'country', operator: 'is', value: 'Germany' }],
  aggregation: {},
  sorting: [],
  grouping: [],
  pivoting: {},
  chart: null,
};

describe('the usage sample, run against a mocked server', () => {
  afterEach(() => vi.unstubAllGlobals());

  const usage = readme.match(/```tsx\n([\s\S]*?)```/)?.[1] ?? '';
  const call =
    usage.match(
      /useMemo\(\s*\(\) => (createPromptResolver\(\{[^}]*\}\)),\s*\[apiRef\],?\s*\)/,
    )?.[1] ?? '';

  /** Builds `onPrompt` as the sample does, asks once, and returns what the grid gets and what went out. */
  async function ask(expression: string, reply: Response) {
    const upstream = vi.fn(async (..._: [string, RequestInit]) => reply);
    vi.stubGlobal('fetch', upstream);
    const { api } = fakeGrid();
    const build = new Function('createPromptResolver', 'apiRef', `return ${expression};`);
    const onPrompt = build(createPromptResolver, { current: api }) as ReturnType<
      typeof createPromptResolver
    >;
    const result = await onPrompt('orders from Germany', '[]').then(
      (value) => ({ applied: value as PromptData }),
      (error: Error) => ({ shown: error.message }),
    );
    const [url, init] = upstream.mock.calls[0] ?? [];
    return { ...result, url, body: JSON.parse(String(init?.body)) as PromptRequest };
  }

  test('the sample is in the README and gives the grid both apiRef and onPrompt', () => {
    expect(call).toContain('createPromptResolver(');
    expect(usage).toContain('apiRef={apiRef}');
    expect(usage).toContain('onPrompt={onPrompt}');
    // The CLI prints the same sample, so this run covers it too.
    const cli = read('../../cli/src/project/tables.ts').match(
      /code: `(import \{ createPromptResolver \}[\s\S]*?)`,/,
    )?.[1];
    expect(cli?.trim()).toBe(usage.trim());
  });

  test('the grid gets the answer, and the server gets the question and the grid', async () => {
    const result = await ask(call, Response.json({ ok: true, data: ANSWER }, { status: 201 }));
    expect(result.url).toBe('/api/ai-assistant');
    expect(readme).toContain('`/api/ai-assistant` is your server route');
    expect(result.body.query).toBe('orders from Germany');
    expect(result.body.grid?.state).toEqual({});
    expect(result).toMatchObject({ applied: ANSWER });
  });

  test('a refusal shows the server sentence in the panel', async () => {
    const refusal = { ok: false, code: 'query_not_understood', message: "I can't delete rows." };
    const result = await ask(call, Response.json(refusal, { status: 422 }));
    expect(result).toMatchObject({ shown: "I can't delete rows." });
  });

  test('choosing what questions may change: the eight names, and what the sample sends', async () => {
    const section =
      readme.split('\n## Choosing what questions may change\n')[1]?.split('\n## ')[0] ?? '';
    expect([...section.matchAll(/^\| `(\w+)` \|/gm)].map((match) => match[1])).toEqual([
      'filtering',
      'sorting',
      'grouping',
      'aggregation',
      'pivoting',
      'selection',
      'charts',
      'columnVisibility',
    ]);
    const expression =
      section.match(
        /\(\) =>\s*(createPromptResolver\(\{[\s\S]*?\}\)),\s*\[apiRef, grouping\]/,
      )?.[1] ?? '';
    expect(expression).toContain('features:');
    for (const [grouping, features] of [
      [false, { charts: false }],
      [true, { charts: false, grouping: true }],
    ] as const) {
      const upstream = vi.fn(async (..._: [string, RequestInit]) =>
        Response.json({ ok: true, data: ANSWER }, { status: 201 }),
      );
      vi.stubGlobal('fetch', upstream);
      const build = new Function(
        'createPromptResolver',
        'apiRef',
        'grouping',
        `return ${expression};`,
      );
      const onPrompt = build(
        createPromptResolver,
        { current: fakeGrid().api },
        grouping,
      ) as ReturnType<typeof createPromptResolver>;
      await onPrompt('orders by country', '[]');
      const body = JSON.parse(String(upstream.mock.calls[0]?.[1]?.body)) as PromptRequest;
      expect(body.options).toEqual({ features });
    }
  });

  test('the check catches a sample that leaves out apiRef', async () => {
    const mutated = call.replace(/,\s*apiRef\s*\}/, ' }');
    expect(mutated).not.toBe(call);
    const result = await ask(mutated, Response.json({ ok: true, data: ANSWER }, { status: 201 }));
    expect(result.body.grid).toBeUndefined();
  });
});

describe('what the README must say', () => {
  test('the conversation id, the line and headers(): what is true, and no number', () => {
    const text = squash(readme);
    expect(text).toContain(
      "Each request carries exactly the conversation id the grid gave the prompt, as with MUI's own resolver",
    );
    expect(text).toContain(
      'If that time passes, both prompts are in flight and each answer is applied when it is ready, so the two can interleave.',
    );
    expect(text).toContain(
      'The one thing the helper does on a grid that has left the document is remove its own listeners.',
    );
    expect(squash(releaseNotes())).toContain(
      'a prompt sent before the first answer of a new conversation starts its own conversation',
    );
    expect(text).toContain(
      'The helper describes the grid after your `headers` and `getToken` have resolved',
    );
    expect(text).not.toMatch(
      /60 seconds|always builds on the previous answer|joins that conversation|it is applied last/,
    );
  });

  test('the Exports section names every export and entry point, and only those', () => {
    const source = read('./index.ts');
    const named = new Set<string>();
    for (const [, name] of source.matchAll(
      /^export (?:declare )?(?:const|function|class|type) (\w+)/gm,
    )) {
      named.add(name ?? '');
    }
    for (const [, list] of source.matchAll(/^export (?:type )?\{([^}]*)\}/gm)) {
      for (const item of (list ?? '').split(',')) {
        const name = item.replace(/^\s*type\s+/, '').trim();
        if (name) named.add(name);
      }
    }
    const section = readme.split('\n## Exports\n')[1]?.split('\n## ')[0] ?? '';
    const documented = new Set([...section.matchAll(/`(\w+)`/g)].map((m) => m[1] ?? ''));
    for (const name of named) expect(documented, name).toContain(name);
    const exportsField = JSON.parse(read('../package.json')).exports as Record<string, unknown>;
    expect(Object.keys(exportsField).sort()).toEqual(['.', './package.json']);
    expect(section).toContain('`@gridsay/mui-x-data-grid`');
    expect(section).toContain('`@gridsay/mui-x-data-grid/package.json`');
  });

  test('what leaves the browser, and that the helper sends no rows', () => {
    const text = squash(readme);
    expect(text).toContain(
      'always `content-type: application/json` (your own `headers` can replace it), then your own `headers`, `x-api-key` when you set `publishableKey`',
    );
    // The release notes say the same as the README about what refuses a question.
    expect(squash(releaseNotes())).toContain('**Nothing read from the grid refuses a question.**');
    expect(text).toContain(
      "Example values go only if you turn on the grid's `allowAiAssistantDataSampling` (the grid then picks values from random rows) or write `examples` on a column;",
    );
    expect(text).toContain(
      'the filters (with the values typed or picked in them, when they are text, numbers, booleans or dates)',
    );
    expect(text).toContain(
      'for `singleSelect` and `multiSelect` columns only, the value and label of each of the first 500 options, the same whether data sampling is on or off',
    );
    expect(text).toContain('The helper sends no rows, row ids or selection of its own.');
    expect(text).toContain(
      "A column whose field contains `>->` is treated as a pivot column and left out of the helper's description",
    );
    expect(text).toContain(
      "Pivoting on a column turns that column's values into column names (pivot on an id column, and the ids become column names), and the grid puts these names in its context even with data sampling off; the helper's own description leaves them out. Of any option list in this context, the helper sends only the first 500 options, and of each only its value and label, when its value is text, a number or a boolean; an option with any other value is left out and still counts toward the 500.",
    );
  });

  test('MUI X is a compatible third-party table, with its tested version and licence', () => {
    const text = squash(readme);
    expect(text).toContain(
      "MUI X Data Grid Premium is MUI's commercial product, not part of Gridsay's service.",
    );
    expect(text).toContain('tested with 9.18.0');
    expect(text).toContain('You need your own MUI X Premium licence');
    const { devDependencies, peerDependencies } = JSON.parse(read('../package.json'));
    expect(devDependencies['@mui/x-data-grid-premium']).toBe('9.18.0');
    expect(peerDependencies['@mui/x-data-grid-premium']).toBe('^9.18.0');
  });

  test('a refused answer: the grid has no rollback, and the README promises none', () => {
    const text = squash(readme);
    expect(text).toContain('It has no rollback: if it throws partway, the parts before stay');
    expect(text).toContain('Nothing undoes an answer');
    expect(text).toContain(
      "the panel shows the grid's own error text, not one of this helper's sentences",
    );
    expect(text).toContain(
      'It runs after the panel has shown the answer as applied, so its error cannot be shown there',
    );
    expect(text).toContain(
      "If the grid unmounts or is replaced while a question is in flight, the answer is handled by MUI exactly as with MUI's own resolver; the helper's own steps are applied only to a grid that is still in the document.",
    );
    expect(text).not.toMatch(/`unmounted`|UNMOUNTED|abandoned|never settles/);
    expect(text).toContain(
      'An error thrown by the grid or by your own callbacks (such as `onPivotActiveChange`) during these steps is reported in the console and the step is skipped',
    );
    expect(text).toContain(
      "If reading them throws, or the grid has left the page by the end of that read, the question is sent without a description and settles as MUI's resolver would; what was thrown is reported in the console. Nothing read from the grid refuses a question.",
    );
    expect(text).toContain(
      'Column definitions whose getters or functions throw only sometimes, return different values on each call, or change the grid while being read are outside what the helper supports.',
    );
    expect(text).toContain(
      'A change that makes nothing fail, such as a prop that keeps its name but changes its meaning, is not noticed.',
    );
    expect(text).toContain(
      'npm 7 and later stop the install with an `ERESOLVE` error, and so does pnpm with strict peer dependencies on; otherwise pnpm and yarn warn. Earlier versions, 9.17 included, are not supported.',
    );
    expect(text).toContain(
      "the browser adds your cookies only when `url` is on the page's own origin",
    );
    expect(text).not.toMatch(/may go unnoticed|is not held up/);
    expect(text).toContain(
      'A part already reported is never reported again, so the output is bounded by the number of parts the helper touches',
    );
    expect(text).not.toMatch(/refuses (before sending|with `unexpected_error`)/);
    expect(text).not.toContain('treats every feature as switched on');
  });

  test('showing and hiding columns: off unless switched on, what it needs, the lock, its limits', () => {
    const text = squash(readme);
    const notes = squash(
      existsSync(HIDDEN_COLUMNS_NOTES)
        ? readFileSync(HIDDEN_COLUMNS_NOTES, 'utf8')
        : read('../CHANGELOG.md'),
    );
    for (const sentence of [
      'Off unless you switch it on:',
      'features: { columnVisibility: true }',
      'the column panel is on (`disableColumnSelector` is not set);',
      'Set `hideable: false` on a column',
      'a column you show or hide by hand while the question is out stays as you left it',
      'if one has been removed or locked while the question was out, it changes nothing',
      'the helper tries once to put the columns back',
      'if putting them back fails too, the columns can stay as the answer set them, in part or in whole',
      '`useKeepGroupedColumnsHidden`',
      'The change stays if the grid then refuses another part of the same answer',
      'With a controlled `columnVisibilityModel`, update it from `onColumnVisibilityModelChange`',
      'The assistant panel has no entry for showing or hiding columns',
      'An app that imports `GridsayError` from `@gridsay/core`',
      'still in the grid when the question is asked',
      'whose field is over 255 characters, contains the pivot separator `>->`, or is `__proto__`',
      'a `hideable` (or `type`) that throws then is reported, the description is kept, and the question cannot show or hide columns',
      'a column that cannot be read again when the answer arrives makes that answer fail with `cannot_apply`',
    ]) {
      expect(text).toContain(sentence);
    }
    for (const sentence of [
      'Off unless you switch it on',
      '`features: { columnVisibility: true }`',
      'the helper tries once to put the columns back',
      '`useKeepGroupedColumnsHidden`',
      'still in the grid when the question is asked',
      'whose field is over 255 characters, contains the pivot separator `>->`, or is `__proto__`',
      'An app that imports `GridsayError` from `@gridsay/core` upgrades `@gridsay/core` to 0.2.0 as well, or imports it from `@gridsay/mui-x-data-grid`.',
    ]) {
      expect(notes).toContain(sentence);
    }
    // Nothing says it is on by itself, or that the grid applies nothing after a failed write.
    for (const said of [text, notes]) {
      expect(said).not.toMatch(/With `apiRef`, a question can show|has no list of changes/);
      expect(said).not.toContain('the grid applies nothing of that answer');
    }
  });

  test('the versioning rule: codes are the contract, majors only for breaks', () => {
    const text = squash(readme);
    for (const sentence of [
      '`@gridsay/mui-x-data-grid` follows semver from its first major release. It pins `@gridsay/core` exactly.',
      '**Codes are the contract; sentences are not.** Match on `error.code`. The sentences (`error.message`, and the exported `INVALID_ANSWER`, `CONNECTION_FAILED` and the others) are for people and may be reworded in a minor.',
      '**A major** for anything that breaks what this package exports, whether the change is here or in `@gridsay/core`: a removed or changed export, type, option or error code, or a new required method or prop on what it accepts from the grid (`apiRef`).',
      '**A minor** for what only adds: a new optional field on `GridsayError` or on an answer, a new option, a new error code.',
    ]) {
      expect(text).toContain(sentence);
    }
    expect(text).toContain(
      "**What this package promises.** It is tested with `@mui/x-data-grid-premium` 9.18.0. With that version, `apiRef` passed, callbacks of yours that do not throw, and any controlled state (such as `filterModel`) updated from the grid's change callbacks, an answer the panel shows as applied is what the grid shows, except a chart when no chart is active: the panel lists \"Charts\" among the applied changes, as with MUI's own resolver, while the grid has no chart to fill. Without `apiRef` the helper cannot see the grid: an answer that leaves pivot mode can be overwritten when the grid restores what it showed before the pivot. With controlled state your callbacks do not update, the grid keeps your state while the panel reports the answer applied. An error thrown by the grid or by your own callbacks during the helper's own steps (reading the grid, leaving pivot mode, selecting the top rows, keeping a chart's aggregation) is reported in the console and that step is skipped; when it is thrown while reading your column definitions, the question goes out without a description of the grid. While the grid applies the answer itself, an error from your callbacks (such as `onSortModelChange`) is the grid's: it stops the answer there, the panel shows its text, and the helper does not see it. On other grid versions the behaviour is best effort and failures are reported the same way; a change that makes nothing fail is not noticed.",
    );
    expect(text).not.toMatch(/messages may change|may change before 1\.0|follows the `@mui/);
  });

  test('the packed package.json pins @gridsay/core to its exact version', () => {
    const dir = mkdtempSync(`${tmpdir()}/mui-x-pack-`);
    const pack = spawnSync('pnpm', ['pack', '--pack-destination', dir], {
      cwd: new URL('..', import.meta.url),
      encoding: 'utf8',
    });
    expect(pack.status, pack.stderr).toBe(0);
    const tarball = readdirSync(dir).find((name) => name.endsWith('.tgz')) ?? '';
    const untar = spawnSync('tar', [
      '-xzf',
      `${dir}/${tarball}`,
      '-C',
      dir,
      'package/package.json',
    ]);
    expect(untar.status).toBe(0);
    const packed = JSON.parse(readFileSync(`${dir}/package/package.json`, 'utf8'));
    const { version } = JSON.parse(read('../../core/package.json')) as { version: string };
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(packed.dependencies).toEqual({ '@gridsay/core': version });
  }, 30_000);
});
