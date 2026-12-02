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
