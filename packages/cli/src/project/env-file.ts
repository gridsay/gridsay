import { lstatSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { CliError } from '../errors';
import { type Destination, destination, writePrivateFile } from '../safe-fs';

export const VARIABLES = ['GRIDSAY_URL', 'GRIDSAY_SECRET_KEY'] as const;
export type Variable = (typeof VARIABLES)[number];

/** Values that only hold the place of a real one, as in the examples' .env.example. */
const PLACEHOLDERS = new Set(['', 'your-secret-key', '""', "''"]);
/** Names whose values are treated as secrets, so the tool never prints them. */
const SECRET_NAME = /SECRET|KEY|TOKEN|PASSWORD|PASSWD|PRIVATE|CREDENTIAL|AUTH|DSN|DATABASE_URL/i;

const lineOf = (name: string) => new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=(.*)$`);
const anyLine = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/;

/** The env file, inside the project, not a link. The name may hold only plain characters. */
export function resolveEnvFile(root: string, requested: string | undefined): Destination {
  const relative = requested ?? '.env.local';
  if (!/^[\w./@+-]+$/.test(relative))
    throw new CliError(
      'usage',
      '--env-file takes a path inside the project of letters, digits and . _ - / @ + only.',
    );
  return destination(root, relative);
}

export type EnvContents = {
  set: Record<Variable, boolean>;
  /** Values that look secret, for the printer to redact; never printed or returned elsewhere. */
  secrets: string[];
};

export async function readEnvFile(file: Destination): Promise<EnvContents> {
  const text = file.exists ? await readFile(file.real, 'utf8') : '';
  const lines = text.split(/\r?\n/);
  const isSet = (name: Variable) =>
    lines.some((line) => {
      const match = line.match(lineOf(name));
      return match !== null && !PLACEHOLDERS.has((match[1] ?? '').trim());
    });
  const secrets = lines.flatMap((line) => {
    const match = line.match(anyLine);
    const value = (match?.[2] ?? '').trim().replace(/^(['"])(.*)\1$/, '$2');
    return match && (SECRET_NAME.test(match[1] ?? '') || value.startsWith('sk_')) ? [value] : [];
  });
  return {
    set: { GRIDSAY_URL: isSet('GRIDSAY_URL'), GRIDSAY_SECRET_KEY: isSet('GRIDSAY_SECRET_KEY') },
    secrets,
  };
}

/**
 * Sets the variables in the env file: replaces a variable's line where it is, else appends it.
 * The file is rewritten readable only by the user. Returns the old mode when it was wider.
 */
export async function writeVariables(
  root: string,
  file: Destination,
  values: Partial<Record<Variable, string>>,
): Promise<number | null> {
  const text = file.exists ? await readFile(file.real, 'utf8') : '';
  const oldMode = file.exists ? lstatSync(file.real).mode & 0o777 : 0o600;
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text === '' ? [] : text.replace(/\r?\n$/, '').split(/\r?\n/);
  const appended: string[] = [];
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) continue;
    const index = lines.findIndex((line) => lineOf(name).test(line));
    if (index >= 0) lines[index] = `${name}=${value}`;
    else appended.push(`${name}=${value}`);
  }
  if (appended.length > 0) {
    if (lines.length > 0 && lines.at(-1)?.trim() !== '') lines.push('');
    lines.push('# Gridsay, written by gridsay init. Server only: never commit this file.');
    lines.push(...appended);
  }
  await writePrivateFile(root, file, `${lines.join(newline)}${newline}`);
  return oldMode === 0o600 ? null : oldMode;
}
