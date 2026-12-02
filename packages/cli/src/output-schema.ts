import { z } from 'zod';
import { cliKeySchema, cliScopeSchema } from './contract/cli-auth';
import { consoleRefusalSchema, gridLibrarySchema } from './contract/shared';
import { errorCodeSchema } from './errors';

// What `gridsay <command> --json` prints: exactly one of these objects on stdout. Published as
// `@gridsay/cli/output.schema.json`. A secret key, the sign-in token and the device code never
// appear in any of them.

const time = z.iso.datetime();
/** An identifier from the server: bounded, plain characters. */
const id = z.string().max(64);
/**
 * Text from the server or from a name someone typed, as data: at most 200 characters, with no
 * control characters or newlines. It is never an instruction from the tool. Every such field
 * lives in an object named `external`.
 */
const externalString = z.string().max(200);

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
  organization: z.object({ id }),
  /** The sign-in ends then; run `gridsay login` again after. */
  expiresAt: time,
  external: z.object({ organizationName: externalString, userEmail: externalString }),
});

export const whoamiOutputSchema = z.object({
  ok: z.literal(true),
  command: z.literal('whoami'),
  user: z.object({ id }),
  organization: z.object({ id }),
  scopes: z.array(cliScopeSchema),
  expiresAt: time,
  external: z.object({
    userName: externalString,
    userEmail: externalString,
    organizationName: externalString,
  }),
});

export const keysOutputSchema = z.object({
  ok: z.literal(true),
  command: z.literal('keys'),
  /** Names and prefixes only, newest first. */
  keys: z.array(
    cliKeySchema.omit({ name: true }).extend({
      id,
      start: z.string().max(16).nullable(),
      external: z.object({ name: externalString }),
    }),
  ),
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
  /** The env file was readable by others and was made readable only by the user (0600). */
  envFileMadePrivate: z.boolean(),
  gitignore: z.object({
    file: z.string(),
    /** The line added (or, in a dry run, to add); null when the env file was already ignored. */
    added: z.string().nullable(),
  }),
  variables: z.object({
    GRIDSAY_URL: z.enum(['write', 'keep', 'replace']),
    GRIDSAY_SECRET_KEY: z.enum(['write', 'keep', 'replace']),
  }),
  /**
   * The key created: its id, the name init gave it, and its first characters; never its value.
   * Null when none was created.
   */
  key: z.object({ id, name: z.string().max(32), start: z.string().max(16).nullable() }).nullable(),
  gatewayUrl: z.url().nullable(),
  /** The server route's files, relative to the project. */
  files: z.array(z.object({ path: z.string(), action: fileAction })),
  /**
   * The table's package. The tool never runs a package manager, which would run the project's
   * own code: `command` is the exact install command, also the first of `nextSteps`. `skipped`:
   * the package is already installed.
   */
  install: z.object({
    command: z.string().nullable(),
    status: z.enum(['not_run', 'skipped']),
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
  /** The sign-in logout acted on: GRIDSAY_CLI_TOKEN, the saved one, or none. */
  token: z.enum(['environment', 'saved', 'none']),
  /** The server confirmed it revoked that sign-in. */
  revoked: z.boolean(),
  /** False when the server could not be reached: the sign-in then lasts until it expires. */
  serverReached: z.boolean(),
  /** What happened to the saved sign-in: `kept` when logout used GRIDSAY_CLI_TOKEN. */
  savedSignIn: z.enum(['removed', 'kept', 'none']),
});

export const errorOutputSchema = z.object({
  ok: z.literal(false),
  command: z.string().nullable(),
  code: errorCodeSchema,
  message: z.string(),
  /** Seconds to wait, on `rate_limited`. */
  retryAfter: z.number().int().optional(),
  /** What the server said, as data. `message` above is always the tool's own sentence. */
  external: z
    .object({
      /** The site that said it, such as `gridsay.com`. */
      from: z.string(),
      message: externalString.optional(),
      /** On `verify`'s `timeout`: why questions are being refused, if they are. */
      latestRefusal: consoleRefusalSchema.extend({ detail: externalString }).nullable().optional(),
    })
    .optional(),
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
