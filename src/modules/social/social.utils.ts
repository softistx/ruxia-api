import type { FriendshipDocument } from "./models";

// How the viewer stands with a member.
export type FriendState =
  | "SELF"
  | "NONE"
  | "FRIEND"
  | "REQUEST_SENT"
  | "REQUEST_RECEIVED"
  | "BLOCKED";

// A member as the GraphQL `Profile` shows them. `handle` is null for a member
// who has not chosen a pseudo yet (a friend made by an invitation).
export type ProfileView = {
  memberId: string;
  handle: string | null;
  name: string;
  bio: string;
  // The picture at Clavix: only for the viewer and their friends (and the
  // other side of a direct conversation); null otherwise.
  pictureUrl: string | null;
  relationship: FriendState;
  // The pending request between the two, to answer or cancel it.
  requestId: string | null;
  // Only on the viewer's own profile: when the pseudo may change again.
  handleChangeableAt: Date | null;
};

export type RequestDirection = "INCOMING" | "OUTGOING";

export type FriendRequestView = {
  id: string;
  direction: RequestDirection;
  createdAt: Date;
  member: ProfileView;
};

// The member on the other side of a friendship.
export const otherOf = (friendship: FriendshipDocument, viewerId: string) =>
  friendship.requesterId === viewerId
    ? friendship.addresseeId
    : friendship.requesterId;

// How the viewer stands with the other side of a friendship.
export function relationshipOf(
  friendship: Pick<FriendshipDocument, "status" | "requesterId">,
  viewerId: string,
): FriendState {
  if (friendship.status === "ACCEPTED") return "FRIEND";
  return friendship.requesterId === viewerId
    ? "REQUEST_SENT"
    : "REQUEST_RECEIVED";
}
