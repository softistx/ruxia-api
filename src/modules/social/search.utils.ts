import type { CercleCardView } from "./cercles.utils";
import type { DirectMessageDocument } from "./models";
import type { ProfileView } from "./social.utils";

export type SearchSpaceKind = "DIRECT" | "GROUP" | "CHANNEL";

// A conversation the viewer may open, found by its name.
export type SearchSpaceView = {
  id: string;
  kind: SearchSpaceKind;
  name: string;
  // The Cercle of a channel, else null.
  cercleId: string | null;
  // The other member of a direct conversation, else null.
  memberId: string | null;
};

// A message the viewer may read, found by its words.
export type SearchMessageView = {
  messageId: string;
  conversationId: string;
  kind: SearchSpaceKind;
  spaceName: string;
  senderId: string;
  senderName: string;
  messageKind: DirectMessageDocument["kind"];
  snippet: string;
  createdAt: Date;
};

export type SearchResultView = {
  people: ProfileView[];
  spaces: SearchSpaceView[];
  cercles: CercleCardView[];
  messages: SearchMessageView[];
};

export const emptySearch = (): SearchResultView => ({
  people: [],
  spaces: [],
  cercles: [],
  messages: [],
});
