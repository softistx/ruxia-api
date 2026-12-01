import type { ConversationsService } from "@/modules/conversations/services/conversations.service";

// What the artifacts need of the conversations, as a port the registry passes
// (never defaulted): `find` answers the member's own live conversation, else
// `conversations.errors.not-found`. `ConversationsService` implements it.
export type ArtifactConversations = Pick<ConversationsService, "find">;
