import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { opener } from './context';
import { outputSchema } from './output-schema';
import { routeFiles, TABLES } from './project/tables';

const examples = path.resolve(import.meta.dirname, '../../../examples');

describe('the route init writes', () => {
  test.each([
    ['mui-x', 'mui-x-data-grid'],
    ['tanstack-table', 'tanstack-table'],
    ['ag-grid', 'ag-grid'],
  ] as const)('is the %s example route, with env.ts beside it', (table, example) => {
    const info = TABLES[table];
    const [route, authorize, env] = routeFiles(info, 'app', true);
    const exampleFile = (file: string) => readFileSync(path.join(examples, example, file), 'utf8');
    const routeDir = `app/api/${info.route}`;
    expect(route?.content).toBe(
      exampleFile(`${routeDir}/route.ts`).replace("from '../../../env'", "from './env'"),
    );
    expect(authorize?.content).toBe(
      exampleFile(`${routeDir}/authorize.ts`).replace("from '../../../env'", "from './env'"),
    );
    expect(env?.content).toBe(exampleFile('env.ts').replace("import 'server-only';\n\n", ''));
  });

  test('in JavaScript, is valid JavaScript', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'gridsay-js-'));
    for (const file of routeFiles(TABLES['mui-x'], 'app', false)) {
      const target = path.join(directory, `${path.basename(file.path, '.js')}.mjs`);
      writeFileSync(target, file.content);
      execFileSync(process.execPath, ['--check', target]);
    }
  });
});

test('output.schema.json is the published schema of every --json output', async () => {
  const schema = `${JSON.stringify(z.toJSONSchema(outputSchema, { io: 'output' }), null, 2)}\n`;
  await expect(schema).toMatchFileSnapshot('../output.schema.json');
});

test('the browser is opened without a shell that could read the link as commands', () => {
  const link = 'https://gridsay.com/app/cli?code=ABCD-EFGH&x=1|calc';
  expect(opener('win32', link)).toEqual(['rundll32', ['url.dll,FileProtocolHandler', link]]);
  expect(opener('darwin', link)).toEqual(['open', [link]]);
  expect(opener('linux', link)).toEqual(['xdg-open', [link]]);
});
