import {
  type ClientFamily,
  type Throttle,
  Throttled,
} from "../src/limits/throttle";

// A Throttle for specs: it refuses each family after `after` calls, with a
// fixed `retryAfter` (seconds). The calls of every address add up, so a spec
// counts them by family.
export function countingThrottle({
  after,
  retryAfter = 30,
}: {
  after: number;
  retryAfter?: number;
}): Throttle & {
  calls: (family: ClientFamily) => number;
  // The addresses `client()` was bound with, in order (undefined: no address).
  ips: (string | undefined)[];
  // How many uploads were counted, all accounts together.
  uploadCalls: () => number;
  // How many sends were counted, all accounts together.
  sendCalls: () => number;
} {
  const ips: (string | undefined)[] = [];
  const counts = new Map<ClientFamily, number>();
  let uploads = 0;
  let sends = 0;
  let exports = 0;
  let resets = 0;
  let transcriptions = 0;
  let speeches = 0;
  let voiceSessions = 0;
  let drafts = 0;
  let callStarts = 0;
  let transcriptionStarts = 0;
  let assistantInvites = 0;
  let social = 0;
  let integrations = 0;
  return {
    client: (ip) => {
      ips.push(ip);
      return async (family) => {
        const calls = (counts.get(family) ?? 0) + 1;
        counts.set(family, calls);
        if (calls > after) throw new Throttled(family, retryAfter);
      };
    },
    uploads: () => async () => {
      uploads += 1;
      if (uploads > after) throw new Throttled("uploads", retryAfter);
    },
    sends: () => async () => {
      sends += 1;
      if (sends > after) throw new Throttled("sends", retryAfter);
    },
    exports: () => async () => {
      exports += 1;
      if (exports > after) throw new Throttled("exports", retryAfter);
    },
    resets: () => async () => {
      resets += 1;
      if (resets > after) throw new Throttled("resets", retryAfter);
    },
    transcriptions: () => async () => {
      transcriptions += 1;
      if (transcriptions > after)
        throw new Throttled("transcriptions", retryAfter);
    },
    speeches: () => async () => {
      speeches += 1;
      if (speeches > after) throw new Throttled("speeches", retryAfter);
    },
    voiceSessions: () => async () => {
      voiceSessions += 1;
      if (voiceSessions > after)
        throw new Throttled("voice-sessions", retryAfter);
    },
    callStarts: () => async () => {
      callStarts += 1;
      if (callStarts > after) throw new Throttled("call-starts", retryAfter);
    },
    transcriptionStarts: () => async () => {
      transcriptionStarts += 1;
      if (transcriptionStarts > after)
        throw new Throttled("transcription-starts", retryAfter);
    },
    assistantInvites: () => async () => {
      assistantInvites += 1;
      if (assistantInvites > after)
        throw new Throttled("assistant-invites", retryAfter);
    },
    integrations: () => async () => {
      integrations += 1;
      if (integrations > after)
        throw new Throttled("integration-requests", retryAfter);
    },
    drafts: () => async () => {
      drafts += 1;
      if (drafts > after) throw new Throttled("drafts", retryAfter);
    },
    social: () => async () => {
      social += 1;
      if (social > after) throw new Throttled("social", retryAfter);
    },
    uploadCalls: () => uploads,
    sendCalls: () => sends,
    ips,
    calls: (family) => counts.get(family) ?? 0,
  };
}
