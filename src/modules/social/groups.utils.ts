import { createHash, randomBytes } from "node:crypto";
import type { EphemeralTimer } from "./ephemeral.rules";
import type { GroupColor, GroupRole } from "./groups.rules";
import type { GroupDocument } from "./models";
import type { ProfileView } from "./social.utils";

// A group in the viewer's inbox. Its members, personas and last message are
// read by their own fields, so a list of groups stays cheap.
export type GroupView = {
  id: string;
  name: string;
  color: GroupColor;
  adultsOnly: boolean;
  memberCount: number;
  myRole: GroupRole;
  lastMessageId: string | null;
  lastMessageAt: Date | null;
  unreadCount: number;
  muted: boolean;
  ephemeral: EphemeralTimer;
};

export type GroupMemberView = {
  member: ProfileView;
  role: GroupRole;
  joinedAt: Date;
};

// An invited persona: its name and avatar are read live from the persona.
export type GroupPersonaView = {
  personaId: string;
  name: string;
  avatarKey: string | null;
  mature: boolean;
  invitedBy: string;
  respondsToAll: boolean;
  // Whether the viewer may remove it or change its answering (an admin, or
  // the member who invited it).
  mayManage: boolean;
};

export type GroupMemoryView = {
  id: string;
  personaId: string;
  text: string;
};

export type GroupInviteView = { token: string; expiresAt: Date };

// What a link shows before joining.
export type GroupInvitePreview = {
  name: string;
  color: GroupColor;
  adultsOnly: boolean;
  memberCount: number;
  alreadyMember: boolean;
};

export const roleIn = (
  group: Pick<GroupDocument, "members">,
  memberId: string,
) => group.members.find((m) => m.memberId === memberId)?.role ?? null;

// A new invitation token (shown once) and the hash the group keeps.
export function newInviteToken() {
  const token = randomBytes(24).toString("base64url");
  return { token, hash: hashToken(token) };
}

export const hashToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");
