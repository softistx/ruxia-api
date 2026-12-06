import type { NoticePort } from "../notifications/notifications.integrity";
import type { DirectEvents } from "./direct.events";
import type { DirectMessageDocument } from "./models";

// The search index of the messages: kept up as they are written, edited and
// deleted. An ephemeral message is never indexed.
export interface MessageSearchPort {
  index: (
    message: Pick<
      DirectMessageDocument,
      | "_id"
      | "conversationId"
      | "senderId"
      | "kind"
      | "createdAt"
      | "expiresAt"
      | "viewOnce"
    >,
    text: string,
  ) => Promise<void>;
  drop: (id: string) => Promise<void>;
}

// What the direct messages take of the others, passed explicitly (never
// defaulted).
export interface DirectPorts {
  // Seals and opens a text stored at rest, bound to the id of its row.
  seal: (id: string, text: string) => string;
  unseal: (id: string, sealed: string) => string | null;
  // The live events of each member (one stream per member).
  events: DirectEvents;
  // The voice clips a member uploaded: read and claimed once, given to the
  // conversation, or given back.
  voice: {
    read: (
      ownerId: string,
      key: string,
    ) => Promise<{ bytes: Uint8Array; type: string } | undefined>;
    adopt: (
      ownerId: string,
      key: string,
      conversationId: string,
    ) => Promise<void>;
    release: (ownerId: string, key: string) => Promise<void>;
    // The text of the audio, null when no speech server answers.
    transcribe: (audio: {
      bytes: Uint8Array;
      type: string;
    }) => Promise<string | null>;
  };
  // Raises the notice of a new message (never throws).
  notices: NoticePort;
  // The index of the messages' words.
  search: MessageSearchPort;
  now: () => Date;
}
