import { z } from 'zod';
import { cliKeySchema, cliScopeSchema } from './contract/cli-auth';
import { consoleRefusalSchema, gridLibrarySchema } from './contract/shared';
import { errorCodeSchema } from './errors';

// What `gridsay <command> --json` prints: exactly one of these objects on stdout. Published as
// `@gridsay/cli/output.schema.json`. A secret key, the sign-in token and the device code never
// appear in any of them.

const time = z.iso.datetime();
const organization = z.object({ id: z.string(), name: z.string() });

export const loginPendingOutputSchema = z.object({
  ok: z.literal(true),
  command: z.literal('login'),
  status: z.literal('pending'),
  /** Show this to the developer: the approval screen shows the same code. */
  userCode: z.string(),
  verificationUri: z.url(),
  /** The approval screen with the code filled in. */
  verificationUriComplete: z.url(),
  expiresAt: time,
});

export const loginApprovedOutputSchema = z.object({
  ok: z.literal(true),
  command: z.literal('login'),
  status: z.literal('approved'),
  organization,
  user: z.object({ email: z.string() }),
  /** The sign-in ends then; run `gridsay login` again after. */
  expiresAt: time,
});

export const whoamiOutputSchema = z.object({
  ok: z.literal(true),
  command: z.literal('whoami'),
  user: z.object({ id: z.string(), name: z.string(), email: z.string() }),
  organization,
  scopes: z.array(cliScopeSchema),
  expiresAt: time,
});

export const keysOutputSchema = z.object({
  ok: z.literal(true),
  command: z.literal('keys'),
  /** Names and prefixes only, newest first. */
  keys: z.array(cliKeySchema),
});

export const nextStepSchema = z.object({
  id: z.enum(['install', 'component', 'authorize', 'restart', 'verify', 'key', 'env', 'route']),
  title: z.string(),
  detail: z.string(),
  /** The file this step is about, relative to the project, when there is one. */
  file: z.string().optional(),
  code: z.string().optional(),
  language: z.enum(['tsx', 'jsx', 'ts', 'js', 'sh', 'dotenv']).optional(),
});
export type NextStep = z.infer<typeof nextStepSchema>;

/** `keep`: a different file is there already, and is left as it is. */
const fileAction = z.enum(['create', 'unchanged', 'keep']);

export const initOutputSchema = z.object({
  ok: z.literal(true),
  command: z.literal('init'),
  /** `--dry-run`: this is the plan, and nothing was written. */
  dryRun: z.boolean(),
  /** Whether anything was written. */
  changed: z.boolean(),
  project: z.object({
    framework: z.object({ id: z.string(), name: z.string(), supported: z.boolean() }),
    typescript: z.boolean(),
    packageManager: z.enum(['npm', 'pnpm', 'yarn', 'bun']).nullable(),
    table: gridLibrarySchema.nullable(),
  }),
  /** The env file, relative to the project. */
  envFile: z.string().nullable(),
  gitignore: z.object({
    file: z.string(),
    /** The line added (or, in a dry run, to add); null when the env file was already ignored. */
    added: z.string().nullable(),
  }),
  variables: z.object({
    GRIDSAY_URL: z.enum(['write', 'keep', 'replace']),
    GRIDSAY_SECRET_KEY: z.enum(['write', 'keep', 'replace']),
  }),
  /** The key created, by name and prefix; never its value. Null when none was created. */
  key: z.object({ id: z.string(), name: z.string(), start: z.string().nullable() }).nullable(),
  gatewayUrl: z.url().nullable(),
  /** The server route's files, relative to the project. */
  files: z.array(z.object({ path: z.string(), action: fileAction })),
  install: z.object({
    command: z.string().nullable(),
    status: z.enum(['planned', 'installed', 'not_published', 'failed', 'skipped']),
    message: z.string().optional(),
  }),
  /** What remains for the developer or their agent, in order. */
  nextSteps: z.array(nextStepSchema),
  notes: z.array(z.string()),
});
export type InitOutput = z.infer<typeof initOutputSchema>;

export const verifyOutputSchema = z.object({
  ok: z.literal(true),
  command: z.literal('verify'),
  status: z.literal('answered'),
  firstAnswerAt: time,
});

export const logoutOutputSchema = z.object({
  ok: z.literal(true),
  command: z.literal('logout'),
  status: z.literal('signed_out'),
  /** False when there was no sign-in to revoke. */
  revoked: z.boolean(),
});

export const errorOutputSchema = z.object({
  ok: z.literal(false),
  command: z.string().nullable(),
  code: errorCodeSchema,
  message: z.string(),
  /** Seconds to wait, on `rate_limited`. */
  retryAfter: z.number().int().optional(),
  /** On `verify`'s `timeout`: why questions are being refused, if they are. */
  latestRefusal: consoleRefusalSchema.nullable().optional(),
  /** On `login`'s `timeout`: the sign-in still waiting, to show the developer again. */
  pending: loginPendingOutputSchema
    .pick({ userCode: true, verificationUriComplete: true, expiresAt: true })
    .optional(),
});
export type ErrorOutput = z.infer<typeof errorOutputSchema>;

export const outputSchema = z.union([
  loginPendingOutputSchema,
  loginApprovedOutputSchema,
  whoamiOutputSchema,
  keysOutputSchema,
  initOutputSchema,
  verifyOutputSchema,
  logoutOutputSchema,
  errorOutputSchema,
]);
export type Output = z.infer<typeof outputSchema>;
