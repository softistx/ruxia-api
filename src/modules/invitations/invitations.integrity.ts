import type { SocialLimit } from "../../limits/ports";

// What the invitations take of the other modules, passed explicitly (never
// defaulted): the members' names, the team's quota, the friendship an accepted
// invitation makes, and the per-member limit on invitations and friend requests.
export interface InvitationPorts {
  // The names of these members, in the order asked ("" for none).
  names: (ids: readonly string[]) => Promise<{ id: string; name: string }[]>;
  // How many people a member may invite.
  quota: () => Promise<number>;
  // Makes the inviter and the invitee friends; never throws a refusal.
  befriend: (inviterId: string, memberId: string) => Promise<void>;
  // Counts an invitation against the member's social limit.
  limit: (viewerId: string) => SocialLimit;
}
