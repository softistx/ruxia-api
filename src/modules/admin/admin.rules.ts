// The pure rules of the admin (docs/spec.md, section 4.15).

// How long a deleted conversation or project is kept before its purge, in
// days: 30 until an administrator sets another, within these bounds.
export const PURGE_DAYS = 30;
export const MIN_PURGE_DAYS = 7;
export const MAX_PURGE_DAYS = 365;

// How many people a member may invite by e-mail while the administrator has
// set no quota, and the most an administrator may set.
export const DEFAULT_INVITATION_QUOTA = 5;
export const MAX_INVITATION_QUOTA = 100;
// How many Cercles a member makes (an administrator's setting).
export const DEFAULT_CERCLE_QUOTA = 3;
export const MAX_CERCLE_QUOTA = 20;

// Every mutation an administrator alone may call, and what its audit entry
// names as the target: an argument of the call, the id of its result, or
// nothing. The registry wraps exactly these (`auditedResolvers`), and a spec
// proves every other mutation is a member's, so a new administrator mutation
// cannot go unaudited.
export type AuditTarget = { arg: string } | { result: string } | { none: true };

const none: AuditTarget = { none: true };
const arg = (name: string): AuditTarget => ({ arg: name });

export const AUDITED_MUTATIONS: Readonly<Record<string, AuditTarget>> = {
  closeCercle: arg("id"),
  createIntegrationApp: { result: "_id" },
  createIntegrationKey: arg("appId"),
  createMcpServer: { result: "_id" },
  decideReport: arg("id"),
  deleteMcpServer: arg("id"),
  disableMember: arg("id"),
  enableMember: arg("id"),
  inviteMember: { result: "id" },
  reorderFeatured: none,
  revokeIntegrationKey: arg("id"),
  rotateIntegrationWebhookSecret: arg("id"),
  sendIntegrationTestWebhook: arg("appId"),
  revokeInvitation: arg("id"),
  setDefaultBudget: none,
  setIntegrationAppClavixClient: arg("id"),
  setIntegrationAppMessageRetention: arg("id"),
  setIntegrationAppStatus: arg("id"),
  setIntegrationAppWebhook: arg("id"),
  setMcpServerEnabled: arg("id"),
  setMemberBudget: arg("memberId"),
  setMemberRole: arg("id"),
  setModelEnabled: arg("id"),
  setModelLabel: arg("id"),
  setModelUnfiltered: arg("id"),
  setModelUsage: arg("id"),
  setPersonaFeatured: arg("id"),
  testMcpServer: arg("id"),
  updateAdminSettings: none,
  updateMcpServer: arg("id"),
  updateModelSamplers: arg("id"),
};
