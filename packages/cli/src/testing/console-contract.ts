import { z } from 'zod';
import { cliDeviceNameSchema, cliScopeSchema, cliUserCodeSchema } from '../contract/cli-auth';

// The console's side of the command-line sign-in: the approval screen and the live setup status.
// The tool never calls it; the fake server serves it, so tests can approve and deny.

/** What the approval screen calls the client. */
export const CLI_CLIENT_NAME = 'Gridsay CLI';

const userCodeCharacters = '[A-HJ-NP-Z2-9]';
/** A code as a person types it: any case, with or without the hyphen. Parses to `ABCD-EFGH`. */
export const cliUserCodeInputSchema = z
  .string()
  .max(32)
  .transform((value) => value.replace(/[^a-z0-9]/gi, '').toUpperCase())
  .pipe(z.string().regex(new RegExp(`^${userCodeCharacters}{8}$`)))
  .transform((value) => `${value.slice(0, 4)}-${value.slice(4)}`);

const time = z.iso.datetime();
const seconds = z.number().int().positive();
const organizationRef = z.object({ id: z.string(), name: z.string() });
const person = z.object({ id: z.string(), name: z.string(), email: z.string() });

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
