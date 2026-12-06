import type {
  CercleRole,
  CercleVisibility,
  ReportKind,
  ReportReason,
  ReportStatus,
} from "./cercles.rules";
import type { EphemeralTimer } from "./ephemeral.rules";
import type { GroupColor } from "./groups.rules";
import type { ProfileView } from "./social.utils";

// A Cercle in the viewer's list. Its channels and members are read by their
// own fields.
export type CercleView = {
  id: string;
  name: string;
  description: string;
  color: GroupColor;
  visibility: CercleVisibility;
  adultsOnly: boolean;
  memberCount: number;
  myRole: CercleRole;
  unreadCount: number;
  muted: boolean;
};

// A public Cercle in the Explorer.
export type CercleCardView = {
  id: string;
  name: string;
  description: string;
  color: GroupColor;
  adultsOnly: boolean;
  memberCount: number;
  joined: boolean;
};

export type CercleCardPageView = {
  nodes: CercleCardView[];
  nextCursor: string | null;
};

export type CercleMemberView = {
  member: ProfileView;
  role: CercleRole;
  joinedAt: Date;
};

// A channel: its last message and personas are read by their own fields.
export type CercleChannelView = {
  id: string;
  cercleId: string;
  name: string;
  topic: string;
  lastMessageId: string | null;
  lastMessageAt: Date | null;
  unreadCount: number;
  muted: boolean;
  ephemeral: EphemeralTimer;
};

export type CercleInviteView = { token: string; expiresAt: Date };

export type CercleInvitePreviewView = {
  name: string;
  description: string;
  color: GroupColor;
  adultsOnly: boolean;
  memberCount: number;
  alreadyMember: boolean;
};

export type ReportView = {
  id: string;
  kind: ReportKind;
  reason: ReportReason;
  note: string;
  status: ReportStatus;
  createdAt: Date;
  reporter: { id: string; name: string };
  subject: { id: string; name: string } | null;
  cercle: { id: string; name: string } | null;
  // The reported message as it was when reported (a moderator's eyes only).
  excerpt: string | null;
  decidedAt: Date | null;
  decisionNote: string;
};

export type ReportPageView = { nodes: ReportView[]; nextCursor: string | null };

export const EXCERPT_MAX = 400;
