// The Cercles' rules: pure, no I/O. A Cercle is a community with text channels.

export const CERCLE_MEMBERS_MAX = 500;
export const CERCLE_NAME_MAX = 40;
export const CERCLE_DESCRIPTION_MAX = 200;
export const CHANNEL_NAME_MAX = 30;
export const CERCLE_CHANNELS_MAX = 20;
export const CERCLE_INVITES_MAX = 5;
// A Cercle invitation link lives 7 days.
export const CERCLE_INVITE_DAYS = 7;
// A page of the Explorer, at most.
export const EXPLORE_PAGE = 20;
export const REPORT_NOTE_MAX = 500;
export const REPORTS_PAGE = 20;

export const cercleRoles = ["OWNER", "MODERATOR", "MEMBER"] as const;
export type CercleRole = (typeof cercleRoles)[number];

export const cercleVisibilities = ["PUBLIC", "PRIVATE"] as const;
export type CercleVisibility = (typeof cercleVisibilities)[number];

export const reportKinds = ["MESSAGE", "MEMBER", "CERCLE"] as const;
export type ReportKind = (typeof reportKinds)[number];

export const reportReasons = [
  "SPAM",
  "HARASSMENT",
  "ADULT_CONTENT",
  "ILLEGAL",
  "OTHER",
] as const;
export type ReportReason = (typeof reportReasons)[number];

export const reportStatuses = [
  "OPEN",
  "DISMISSED",
  "CONTENT_REMOVED",
  "CERCLE_CLOSED",
  "SUSPENDED",
] as const;
export type ReportStatus = (typeof reportStatuses)[number];

export const reportDecisions = [
  "DISMISS",
  "REMOVE_CONTENT",
  "CLOSE_CERCLE",
  "SUSPEND",
] as const;
export type ReportDecision = (typeof reportDecisions)[number];

export const decisionStatus: Record<ReportDecision, ReportStatus> = {
  DISMISS: "DISMISSED",
  REMOVE_CONTENT: "CONTENT_REMOVED",
  CLOSE_CERCLE: "CERCLE_CLOSED",
  SUSPEND: "SUSPENDED",
};

const DAY_MS = 86_400_000;
export const cercleInviteExpiry = (now: Date) =>
  new Date(now.getTime() + CERCLE_INVITE_DAYS * DAY_MS);

export const isModerator = (role: CercleRole | null) =>
  role === "OWNER" || role === "MODERATOR";

// Whom a moderator may remove: members only; the owner removes moderators too;
// nobody removes the owner.
export function mayRemove(actor: CercleRole | null, target: CercleRole | null) {
  if (actor === null || target === null || target === "OWNER") return false;
  if (actor === "OWNER") return true;
  return actor === "MODERATOR" && target === "MEMBER";
}

// The role a Cercle member has in the message pipeline: owners and moderators
// moderate (they may remove any message, add personas), members do not.
export const groupRoleOf = (role: CercleRole) =>
  role === "MEMBER" ? ("MEMBER" as const) : ("ADMIN" as const);

// A channel name: trimmed, lower case, inner runs of spaces turned to `-`.
export const cleanChannelName = (raw: string) =>
  raw.trim().toLowerCase().replace(/\s+/g, "-");

// Whether a decision fits a report (what the report names decides it).
export function decisionFits(
  decision: ReportDecision,
  report: {
    kind: ReportKind;
    cercleId: string | null;
    subjectId: string | null;
  },
) {
  switch (decision) {
    case "DISMISS":
      return true;
    case "REMOVE_CONTENT":
      return report.kind === "MESSAGE";
    case "CLOSE_CERCLE":
      return report.cercleId !== null;
    case "SUSPEND":
      return report.cercleId !== null && report.subjectId !== null;
  }
}

export const escapeRegex = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
