import { defineRateLimit } from "@softistx/redis";
import { ipKey } from "../http/client-ip";

// The rate limits, as @softistx/redis describes them: `defineRedis` wires every
// export of this file as `redis.limits.<export name>` (src/config/redis.ts),
// so it holds nothing else that is a limit. `per` is in milliseconds. A client
// limit counts by the caller's address (`ipKey`: an IPv6 one by its /64).
const minute = 60_000;
const hour = 60 * minute;

export type IpParams = { ip: string | undefined };
export type ViewerParams = { viewerId: string };

// What a caller who is not signed in may ask the mailer for: password resets,
// invitation previews.
export const clientMail = defineRateLimit({
  name: "client-mail",
  key: (p: IpParams) => ipKey(p.ip),
  limit: 30,
  per: hour,
  burst: 10,
});

// Attempts that check a secret: sign-in.
export const clientCredentials = defineRateLimit({
  name: "client-credentials",
  key: (p: IpParams) => ipKey(p.ip),
  limit: 100,
  per: 15 * minute,
  burst: 40,
});

// Attempts with a token from a link: invitation, e-mail verification, reset.
export const clientTokens = defineRateLimit({
  name: "client-tokens",
  key: (p: IpParams) => ipKey(p.ip),
  limit: 30,
  per: 15 * minute,
  burst: 10,
});

// What a member may upload to the media routes (persona pictures): per account,
// counted before the body is read. The burst lets a whole gallery (12 pictures)
// go up in one go.
export const mediaUploads = defineRateLimit({
  name: "media-uploads",
  key: (p: ViewerParams) => p.viewerId,
  limit: 60,
  per: hour,
  burst: 15,
});

// What a member may send to a conversation: per account, counted before a run
// starts (30 a minute, a burst of 10).
export const messageSends = defineRateLimit({
  name: "message-sends",
  key: (p: ViewerParams) => p.viewerId,
  limit: 30,
  per: minute,
  burst: 10,
});

// What a member may export: per account, counted before the file is built
// (10 an hour, a burst of 3).
export const conversationExports = defineRateLimit({
  name: "conversation-exports",
  key: (p: ViewerParams) => p.viewerId,
  limit: 10,
  per: hour,
  burst: 3,
});

// What a member may reset companion threads: per account, counted before
// anything is erased (6 an hour, a burst of 3). A reset is irreversible.
export const companionResets = defineRateLimit({
  name: "companion-resets",
  key: (p: ViewerParams) => p.viewerId,
  limit: 6,
  per: hour,
  burst: 3,
});

// What a member may have written as persona drafts: per account, counted
// before the model is called (20 an hour, a burst of 8).
export const personaDrafts = defineRateLimit({
  name: "persona-drafts",
  key: (p: ViewerParams) => p.viewerId,
  limit: 20,
  per: hour,
  burst: 8,
});

// What a member may do to others: friend requests and invitations by e-mail,
// per account, counted before the request is written or the mail is made (30
// an hour, a burst of 10).
export const socialActions = defineRateLimit({
  name: "social-actions",
  key: (p: ViewerParams) => p.viewerId,
  limit: 30,
  per: hour,
  burst: 10,
});

// What a member may ring: calls started per account, counted before the call
// is written (10 a minute, a burst of 10).
export const callStarts = defineRateLimit({
  name: "call-starts",
  key: (p: ViewerParams) => p.viewerId,
  limit: 10,
  per: minute,
  burst: 10,
});

// Transcriptions a member starts (each one starts an agent).
export const transcriptionStarts = defineRateLimit({
  name: "transcription-starts",
  key: (p: ViewerParams) => p.viewerId,
  limit: 10,
  per: minute,
  burst: 10,
});

// Assistants a member invites into calls.
export const assistantInvites = defineRateLimit({
  name: "assistant-invites",
  key: (p: ViewerParams) => p.viewerId,
  limit: 10,
  per: minute,
  burst: 10,
});

// What a service key may ask: requests per key, counted once the key is
// proved (300 a minute, a burst of 100). `viewerId` carries the key id.
export const integrationRequests = defineRateLimit({
  name: "integration-requests",
  key: (p: ViewerParams) => p.viewerId,
  limit: 300,
  per: minute,
  burst: 100,
});

// What a member may have transcribed: per account, counted before the audio is
// read (60 an hour, a burst of 20).
export const voiceTranscriptions = defineRateLimit({
  name: "voice-transcriptions",
  key: (p: ViewerParams) => p.viewerId,
  limit: 60,
  per: hour,
  burst: 20,
});

// What a member may have read aloud: per account, counted before the voice
// server is called (120 an hour, a burst of 30).
export const voiceSpeeches = defineRateLimit({
  name: "voice-speeches",
  key: (p: ViewerParams) => p.viewerId,
  limit: 120,
  per: hour,
  burst: 30,
});

// What a member may start as live voice sessions: per account, counted before
// the agent is called (20 an hour, a burst of 6).
export const voiceSessions = defineRateLimit({
  name: "voice-sessions",
  key: (p: ViewerParams) => p.viewerId,
  limit: 20,
  per: hour,
  burst: 6,
});
