import { z } from 'zod';
import {
  API_KEY_PREFIX,
  apiKeyTypeSchema,
  autoCeilingSchema,
  consoleRefusalSchema,
  gridLibrarySchema,
  keyTierSchema,
} from './shared';

// The command-line sign-in and setup API of gridsay.com. The tool calls
// `/api/cli/*` with a CLI token; the approval and setup screens call `/api/console/cli/*`
// with the console session. Every success body is `{ ok: true, data }`, every error
// `errorResponseSchema`.

/** The only client allowed to start a sign-in. Fixed on the server, never taken from the tool. */
export const CLI_CLIENT_ID = 'gridsay-cli';
/** What the approval screen calls the client. */
export const CLI_CLIENT_NAME = 'Gridsay CLI';
export const CLI_TOKEN_PREFIX = 'cli_gs_';
/** How long a started sign-in waits for approval. */
export const CLI_AUTHORIZATION_TTL_SECONDS = 600;
/** The least time between two polls of one sign-in; each `slow_down` adds 5. */
export const CLI_POLL_INTERVAL_SECONDS = 5;
/** A CLI token's whole life, from approval. It is never extended or refreshed. */
export const CLI_TOKEN_TTL_SECONDS = 3600;
/** Keys one CLI token may create, on top of the plan's own key limits. */
export const CLI_KEYS_PER_TOKEN = 5;

/** Everything a CLI token can do. Fixed: the tool cannot ask for more or less. */
export const cliScopeSchema = z.enum(['keys:read', 'keys:create', 'setup:read']);
export type CliScope = z.infer<typeof cliScopeSchema>;
export const CLI_SCOPES = cliScopeSchema.options;

// The user-code alphabet: no 0, 1, I or O.
const userCodeCharacters = '[A-HJ-NP-Z2-9]';
/** The code the terminal and the approval screen both show, as `ABCD-EFGH`. */
export const cliUserCodeSchema = z
  .string()
  .regex(new RegExp(`^${userCodeCharacters}{4}-${userCodeCharacters}{4}$`));
/** A code as a person types it: any case, with or without the hyphen. Parses to `ABCD-EFGH`. */
export const cliUserCodeInputSchema = z
  .string()
  .max(32)
  .transform((value) => value.replace(/[^a-z0-9]/gi, '').toUpperCase())
  .pipe(z.string().regex(new RegExp(`^${userCodeCharacters}{8}$`)))
  .transform((value) => `${value.slice(0, 4)}-${value.slice(4)}`);
/** The tool's secret for polling. Never printed, logged or shown. */
export const cliDeviceCodeSchema = z.string().regex(/^[A-Za-z0-9]{40}$/);
/** `cli_gs_` and 32 random bytes, base64url. Stored only as its SHA-256. */
export const cliTokenSchema = z
  .string()
  .regex(new RegExp(`^${CLI_TOKEN_PREFIX}[A-Za-z0-9_-]{43}$`));
/** The machine's name as the tool reports it. Shown as reported, never trusted. */
export const cliDeviceNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[\p{L}\p{N} ._()@'-]+$/u);

const time = z.iso.datetime();
const seconds = z.number().int().positive();
const organizationRef = z.object({ id: z.string(), name: z.string() });
const person = z.object({ id: z.string(), name: z.string(), email: z.string() });

// ---- The tool: POST /api/cli/authorizations, no credential.

export const cliAuthorizationStartSchema = z.strictObject({
  deviceName: cliDeviceNameSchema.optional(),
});
export type CliAuthorizationStart = z.infer<typeof cliAuthorizationStartSchema>;

export const cliAuthorizationSchema = z.object({
  deviceCode: cliDeviceCodeSchema,
  userCode: cliUserCodeSchema,
  /** `https://gridsay.com/app/cli`. */
  verificationUri: z.url(),
  /** The same page with `?code=ABCD-EFGH`; the screen still shows the code to compare. */
  verificationUriComplete: z.url(),
  expiresAt: time,
  /** Seconds to wait between polls. */
  interval: seconds,
});
export type CliAuthorization = z.infer<typeof cliAuthorizationSchema>;

// ---- The tool: POST /api/cli/token, no credential. Every outcome is a 200 with a status.

export const cliTokenRequestSchema = z.strictObject({ deviceCode: cliDeviceCodeSchema });
export type CliTokenRequest = z.infer<typeof cliTokenRequestSchema>;

export const cliTokenPollSchema = z.discriminatedUnion('status', [
  /** Not decided yet. Poll again after `interval` seconds. */
  z.object({ status: z.literal('pending'), interval: seconds }),
  /** Polled too soon. Use the new, longer `interval` from now on. */
  z.object({ status: z.literal('slow_down'), interval: seconds }),
  z.object({
    status: z.literal('approved'),
    /** Returned this once. The tool stores it and never prints it. */
    token: cliTokenSchema,
    expiresAt: time,
    scopes: z.array(cliScopeSchema),
    organization: organizationRef,
    user: person,
  }),
  /** Terminal: the person denied it. */
  z.object({ status: z.literal('denied') }),
  /** Terminal: nobody approved it in time. */
  z.object({ status: z.literal('expired') }),
  /** Terminal: unknown, already redeemed, or already reported as denied or expired. */
  z.object({ status: z.literal('invalid') }),
]);
export type CliTokenPoll = z.infer<typeof cliTokenPollSchema>;

// ---- The tool, with `Authorization: Bearer cli_gs_…`.

/** GET /api/cli/me */
export const cliSessionSchema = z.object({
  tokenId: z.string(),
  user: person,
  organization: organizationRef,
  scopes: z.array(cliScopeSchema),
  createdAt: time,
  expiresAt: time,
});
export type CliSession = z.infer<typeof cliSessionSchema>;

/** A key as the tool sees it. Never the key itself, except once in the create response. */
export const cliKeySchema = z.object({
  id: z.string(),
  name: z.string(),
  type: apiKeyTypeSchema,
  /** The key's first characters, such as `sk_gs_AbCd1`. */
  start: z.string().nullable(),
  /** Null when the stored settings cannot be read. */
  tier: keyTierSchema.nullable(),
  createdAt: time,
  lastUsedAt: time.nullable(),
});
export type CliKey = z.infer<typeof cliKeySchema>;

/** GET /api/cli/keys: the organization's keys, newest first. */
export const cliKeyListSchema = z.object({ keys: z.array(cliKeySchema) });
export type CliKeyList = z.infer<typeof cliKeyListSchema>;

/** POST /api/cli/keys. Always a secret key, with no allowed origins. */
export const cliCreateKeyRequestSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(32),
    tier: keyTierSchema.default('fast'),
    autoCeiling: autoCeilingSchema.optional(),
  })
  .refine((body) => body.autoCeiling === undefined || body.tier === 'auto', {
    message: 'autoCeiling is only allowed with tier auto',
    path: ['autoCeiling'],
  });
export type CliCreateKeyRequest = z.input<typeof cliCreateKeyRequestSchema>;

/** 201 from POST /api/cli/keys. `key` goes straight into the env file, never to output. */
export const cliCreatedKeySchema = cliKeySchema.extend({
  type: z.literal('secret'),
  key: z.string().startsWith(API_KEY_PREFIX.secret),
});
export type CliCreatedKey = z.infer<typeof cliCreatedKeySchema>;

/** GET /api/cli/setup?since=<ISO time> */
export const cliSetupQuerySchema = z.object({ since: time.optional() });

export const cliSetupSchema = z.object({
  organization: organizationRef,
  /** The grid chosen in the console; null until someone chooses. */
  grid: gridLibrarySchema.nullable(),
  /** The gateway origin the project's server calls, written to the env file as GRIDSAY_URL. */
  gatewayUrl: z.url(),
  servedGrids: z.array(gridLibrarySchema),
  keys: z.object({
    secret: z.number().int().nonnegative(),
    publishable: z.number().int().nonnegative(),
  }),
  /** The first answered question at or after `since` (default: ever); null while none has. */
  firstAnswerAt: time.nullable(),
  /** Why questions are being refused, while none has been answered since `since`. */
  latestRefusal: consoleRefusalSchema.nullable(),
});
export type CliSetup = z.infer<typeof cliSetupSchema>;

/** POST /api/cli/logout: revokes the calling token. */
export const cliLogoutSchema = z.object({ revoked: z.literal(true) });

// ---- The approval screen, with the console session.

/** One organization the signed-in person could approve for; `canApprove` needs `apiKey:create`. */
export const cliApprovalOrganizationSchema = organizationRef.extend({
  role: z.string(),
  canApprove: z.boolean(),
});

/** GET /api/console/cli/authorizations/:userCode. Opening it ties the request to this person. */
export const cliAuthorizationReviewSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('pending'),
    userCode: cliUserCodeSchema,
    clientName: z.literal(CLI_CLIENT_NAME),
    deviceName: cliDeviceNameSchema.nullable(),
    /** The address the request came from, as the site saw it. */
    requestedFromIp: z.string().nullable(),
    expiresAt: time,
    scopes: z.array(cliScopeSchema),
    /** How long the token lives once approved. */
    tokenTtlSeconds: seconds,
    organizations: z.array(cliApprovalOrganizationSchema),
  }),
  z.object({ status: z.literal('approved'), userCode: cliUserCodeSchema }),
  z.object({ status: z.literal('denied'), userCode: cliUserCodeSchema }),
  z.object({ status: z.literal('expired'), userCode: cliUserCodeSchema }),
]);
export type CliAuthorizationReview = z.infer<typeof cliAuthorizationReviewSchema>;

/** POST /api/console/cli/authorizations/:userCode/approve */
export const cliApproveRequestSchema = z.strictObject({ organizationId: z.string().min(1) });
export const cliApprovedSchema = z.object({
  status: z.literal('approved'),
  organization: organizationRef,
});
/** POST /api/console/cli/authorizations/:userCode/deny */
export const cliDeniedSchema = z.object({ status: z.literal('denied') });

// ---- The console: who has signed in from the command line, and the live setup status.

/** GET /api/console/cli/tokens: the active organization's unexpired, unrevoked tokens. */
export const cliTokenInfoSchema = z.object({
  id: z.string(),
  /** `cli_gs_` and four characters. */
  start: z.string(),
  deviceName: cliDeviceNameSchema.nullable(),
  approvedBy: person,
  createdFromIp: z.string().nullable(),
  createdAt: time,
  expiresAt: time,
  lastUsedAt: time.nullable(),
});
export type CliTokenInfo = z.infer<typeof cliTokenInfoSchema>;
export const cliTokenListSchema = z.object({ tokens: z.array(cliTokenInfoSchema) });

/** DELETE /api/console/cli/tokens/:id */
export const cliTokenRevokedSchema = z.object({ revoked: z.literal(true) });

const eventBase = {
  id: z.string(),
  createdAt: time,
  deviceName: cliDeviceNameSchema.nullable(),
};
export const cliEventSchema = z.discriminatedUnion('type', [
  /** Someone approved a sign-in for this organization. The token is issued on the next poll. */
  z.object({ ...eventBase, type: z.literal('approved'), user: person }),
  z.object({
    ...eventBase,
    type: z.literal('key_created'),
    tokenId: z.string(),
    key: z.object({ id: z.string(), name: z.string(), start: z.string().nullable() }),
  }),
  z.object({
    ...eventBase,
    type: z.literal('revoked'),
    tokenId: z.string(),
    /** The console's revoke button, the tool's logout, Gridsay staff, or the account's own
     * password reset. */
    by: z.enum(['console', 'tool', 'staff', 'account']),
  }),
]);
export type CliEvent = z.infer<typeof cliEventSchema>;

/** GET /api/console/cli/events?after=<ISO time, at most 24 hours ago> */
export const cliEventsQuerySchema = z.object({ after: time });

export const cliEventsSchema = z.object({
  /** At most 100, oldest first. */
  events: z.array(cliEventSchema),
  /** Sign-ins this person opened and has not decided, unexpired. */
  pending: z.array(
    z.object({
      userCode: cliUserCodeSchema,
      deviceName: cliDeviceNameSchema.nullable(),
      expiresAt: time,
    }),
  ),
  /** The organization's first answered question at or after `after`. */
  firstAnswerAt: time.nullable(),
});
export type CliEvents = z.infer<typeof cliEventsSchema>;
