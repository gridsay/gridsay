import { CliError } from './errors';

/** The most characters of any one piece of outside text the tool prints. */
export const EXTERNAL_MAX = 200;

/**
 * Text that came from outside the tool (the server, a name someone typed), made safe to show as
 * data: control and formatting characters removed, whitespace runs and newlines made one space,
 * cut to `max` characters.
 */
export function externalText(value: string, max = EXTERNAL_MAX): string {
  const flat = value
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Outside text as a person reads it: quoted, so it never reads as the tool's own words. */
export function quoted(value: string): string {
  return `"${externalText(value).replaceAll('"', '\\"')}"`;
}

/** An identifier from the server, as the contract makes them: letters, digits, `_` and `-`. */
const ID = /^[A-Za-z0-9_-]{1,64}$/;
/** A created secret key's first characters, such as `sk_gs_AbCd1`. */
export const CREATED_KEY_START = /^sk_gs_[A-Za-z0-9_-]{0,10}$/;
/** Any key's first characters in a listing: secret or publishable, this or an earlier prefix. */
export const KEY_START = /^[a-z]{2}_[a-z]{2,4}_[A-Za-z0-9_-]{0,10}$/;

function refused(host: string, what: string) {
  return new CliError(
    'invalid_response',
    `${host} sent ${what} in a form the tool does not accept, so it was not used or shown. Update @gridsay/cli and try again.`,
  );
}

export const validId = (value: string) => ID.test(value);

export function checkedId(value: string, host: string): string {
  if (!validId(value)) throw refused(host, 'an identifier');
  return value;
}

export function checkedStart(value: string | null, host: string, pattern: RegExp): string | null {
  if (value !== null && !pattern.test(value)) throw refused(host, "a key's first characters");
  return value;
}
