import type { SocialLimit } from "../../limits/ports";

// What the social module takes of the others, passed explicitly (never
// defaulted).
export interface SocialPorts {
  // The names of these members, in the order asked ("" for a member that does
  // not exist): what shows beside a pseudo, and the proof a member exists.
  names: (ids: readonly string[]) => Promise<{ id: string; name: string }[]>;
  // Counts a friend request or a link against the member's social limit.
  limit: (viewerId: string) => SocialLimit;
  now: () => Date;
}
