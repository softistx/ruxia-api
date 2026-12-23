// What the limits mean to the rest of the app: ports, and the errors a refusal
// raises. Nothing here is a GraphQL error: the module that asks maps
// `Throttled` to its own error.
export type ClientFamily = "mail" | "credentials" | "tokens";
export type LimitKind =
  | ClientFamily
  | "uploads"
  | "sends"
  | "exports"
  | "resets"
  | "transcriptions"
  | "speeches"
  | "voice-sessions"
  | "drafts"
  | "social"
  | "call-starts"
  | "transcription-starts"
  | "assistant-invites"
  | "integration-requests";

// A refusal. `retryAfter` is in seconds.
export class Throttled extends Error {
  readonly limit: LimitKind;
  readonly retryAfter: number;
  constructor(limit: LimitKind, retryAfter: number) {
    super(`rate limit ${limit}: retry in ${retryAfter}s`);
    this.name = "Throttled";
    this.limit = limit;
    this.retryAfter = retryAfter;
  }
}

// The store that counts cannot answer, and the limit fails closed.
export class LimitsUnavailable extends Error {
  constructor() {
    super("rate limits unavailable");
    this.name = "LimitsUnavailable";
  }
}

// Throws `Throttled` on refusal. The client families fail open when the store
// is down: a visitor is never locked out by an outage.
export type ClientLimit = (family: ClientFamily) => Promise<void>;
// What a member's upload costs, counted before a byte is read (the media
// routes). Fails open when the store is down: nobody is locked out by an outage.
export type UploadLimit = () => Promise<void>;
// What a member's message costs, counted before a run starts. Fails open when
// the store is down: nobody is locked out of a conversation by an outage.
export type SendLimit = () => Promise<void>;
// What an export costs, counted before the file is built. Fails open when the
// store is down.
export type ExportLimit = () => Promise<void>;
// What a companion reset costs, counted before anything is erased. Fails open
// when the store is down.
export type ResetLimit = () => Promise<void>;
// What a transcription costs, counted before the audio is read. Fails open when
// the store is down.
export type TranscriptionLimit = () => Promise<void>;
// What a spoken message costs, counted before the voice server is called.
// Fails open when the store is down.
export type SpeechLimit = () => Promise<void>;
// What a live voice session costs, counted before the agent is called. Fails
// open when the store is down.
export type VoiceSessionLimit = () => Promise<void>;
// What a persona draft costs, counted before the model is called. Fails open
// when the store is down.
export type DraftLimit = () => Promise<void>;
// What a friend request or an invitation costs, counted before it is written.
// Fails open when the store is down.
export type SocialLimit = () => Promise<void>;
// What a call start costs, counted before the call is written. Fails open when
// the store is down.
export type CallStartLimit = () => Promise<void>;
// What a service key's request costs, counted once the key is proved. Fails
// open when the store is down.
export type IntegrationLimit = () => Promise<void>;
// The factory the registry binds, per request.
export type Throttle = {
  client: (ip: string | undefined) => ClientLimit;
  uploads: (viewerId: string) => UploadLimit;
  sends: (viewerId: string) => SendLimit;
  exports: (viewerId: string) => ExportLimit;
  resets: (viewerId: string) => ResetLimit;
  transcriptions: (viewerId: string) => TranscriptionLimit;
  speeches: (viewerId: string) => SpeechLimit;
  voiceSessions: (viewerId: string) => VoiceSessionLimit;
  drafts: (viewerId: string) => DraftLimit;
  social: (viewerId: string) => SocialLimit;
  callStarts: (viewerId: string) => CallStartLimit;
  // Transcriptions a member starts.
  transcriptionStarts: (viewerId: string) => CallStartLimit;
  // Assistants a member invites into calls.
  assistantInvites: (viewerId: string) => CallStartLimit;
  // Keyed by the service key's public id.
  integrations: (keyId: string) => IntegrationLimit;
};

// For development and tests without Redis: nothing is ever refused.
export const unthrottled: Throttle = {
  client: () => async () => {},
  uploads: () => async () => {},
  sends: () => async () => {},
  exports: () => async () => {},
  resets: () => async () => {},
  transcriptions: () => async () => {},
  speeches: () => async () => {},
  voiceSessions: () => async () => {},
  drafts: () => async () => {},
  social: () => async () => {},
  callStarts: () => async () => {},
  transcriptionStarts: () => async () => {},
  assistantInvites: () => async () => {},
  integrations: () => async () => {},
};
