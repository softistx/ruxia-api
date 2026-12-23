import type { BoundRateLimit } from "@softistx/redis";
import type { IpParams, ViewerParams } from "./limits";
import {
  type ClientFamily,
  type LimitKind,
  LimitsUnavailable,
  type Throttle,
  Throttled,
} from "./ports";

export * from "./ports";

// The two calls the policy makes of a bound limit.
type Bound<P> = Pick<BoundRateLimit<P>, "peek" | "consume">;
export type BoundLimits = {
  clientMail: Bound<IpParams>;
  clientCredentials: Bound<IpParams>;
  clientTokens: Bound<IpParams>;
  mediaUploads: Bound<ViewerParams>;
  messageSends: Bound<ViewerParams>;
  conversationExports: Bound<ViewerParams>;
  companionResets: Bound<ViewerParams>;
  voiceTranscriptions: Bound<ViewerParams>;
  voiceSpeeches: Bound<ViewerParams>;
  voiceSessions: Bound<ViewerParams>;
  personaDrafts: Bound<ViewerParams>;
  socialActions: Bound<ViewerParams>;
  callStarts: Bound<ViewerParams>;
  transcriptionStarts: Bound<ViewerParams>;
  assistantInvites: Bound<ViewerParams>;
  integrationRequests: Bound<ViewerParams>;
};

const seconds = (ms: number) => Math.ceil(ms / 1000);

// The deadline of every call to Redis. A call that passes it throws a
// GuardError `TIMEOUT`, which counts as Redis being unavailable. A timed-out
// consume may still have counted its cost (Redis runs the script when it gets
// to it): the cost of failing fast.
export const callTimeoutMs = 250;
const deadline = { timeoutMs: callTimeoutMs };

// The code of a store failure; never its message or the key, which came from
// a request.
function codeOf(error: unknown) {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : error.name;
  }
  return "unknown";
}

// "rate limit <name> unavailable: <code>", at most once a minute per limit.
function skippedLog(log: (message: string) => void, now: () => number) {
  const last = new Map<string, number>();
  return (name: string, error: unknown) => {
    const at = now();
    const before = last.get(name);
    if (before !== undefined && at - before < 60_000) return;
    last.set(name, at);
    log(`rate limit ${name} unavailable: ${codeOf(error)}`);
  };
}

type Verdict = { allowed: boolean; retryAfter: number };

// One call to the store, within `callTimeoutMs`: a failure becomes
// `LimitsUnavailable` after it is logged.
function guards(skipped: (name: string, error: unknown) => void) {
  const call = async (name: string, ask: () => Promise<Verdict>) => {
    try {
      return await ask();
    } catch (error) {
      skipped(name, error);
      throw new LimitsUnavailable();
    }
  };
  return { call };
}

// The client families: one limit by address each, failing open.
function clientLimit(
  limits: BoundLimits,
  call: ReturnType<typeof guards>["call"],
): Pick<Throttle, "client"> {
  const families = {
    mail: ["clientMail", limits.clientMail],
    credentials: ["clientCredentials", limits.clientCredentials],
    tokens: ["clientTokens", limits.clientTokens],
  } as const;
  const ask = async (
    ip: string | undefined,
    family: ClientFamily,
    use: "peek" | "consume",
  ) => {
    const [name, limit] = families[family];
    let verdict: Verdict;
    try {
      verdict = await call(name, () => limit[use]({ ip }, 1, deadline));
    } catch (error) {
      if (error instanceof LimitsUnavailable) return;
      throw error;
    }
    if (!verdict.allowed) {
      throw new Throttled(family, seconds(verdict.retryAfter));
    }
  };
  return {
    client: (ip) => (family) => ask(ip, family, "consume"),
  };
}

// The member's uploads: one limit by account, failing open.
function uploadLimit(
  limits: BoundLimits,
  call: ReturnType<typeof guards>["call"],
): Pick<Throttle, "uploads"> {
  return {
    uploads: (viewerId) => async () => {
      let verdict: Verdict;
      try {
        verdict = await call("mediaUploads", () =>
          limits.mediaUploads.consume({ viewerId }, 1, deadline),
        );
      } catch (error) {
        if (error instanceof LimitsUnavailable) return;
        throw error;
      }
      if (!verdict.allowed) {
        throw new Throttled("uploads", seconds(verdict.retryAfter));
      }
    },
  };
}

// The member's sends: one limit by account, failing open.
function sendLimit(
  limits: BoundLimits,
  call: ReturnType<typeof guards>["call"],
): Pick<Throttle, "sends"> {
  return {
    sends: (viewerId) => async () => {
      let verdict: Verdict;
      try {
        verdict = await call("messageSends", () =>
          limits.messageSends.consume({ viewerId }, 1, deadline),
        );
      } catch (error) {
        if (error instanceof LimitsUnavailable) return;
        throw error;
      }
      if (!verdict.allowed) {
        throw new Throttled("sends", seconds(verdict.retryAfter));
      }
    },
  };
}

// The member's exports: one limit by account, failing open.
function exportLimit(
  limits: BoundLimits,
  call: ReturnType<typeof guards>["call"],
): Pick<Throttle, "exports"> {
  return {
    exports: (viewerId) => async () => {
      let verdict: Verdict;
      try {
        verdict = await call("conversationExports", () =>
          limits.conversationExports.consume({ viewerId }, 1, deadline),
        );
      } catch (error) {
        if (error instanceof LimitsUnavailable) return;
        throw error;
      }
      if (!verdict.allowed) {
        throw new Throttled("exports", seconds(verdict.retryAfter));
      }
    },
  };
}

// The member's companion resets: one limit by account, failing open.
function resetLimit(
  limits: BoundLimits,
  call: ReturnType<typeof guards>["call"],
): Pick<Throttle, "resets"> {
  return {
    resets: (viewerId) => async () => {
      let verdict: Verdict;
      try {
        verdict = await call("companionResets", () =>
          limits.companionResets.consume({ viewerId }, 1, deadline),
        );
      } catch (error) {
        if (error instanceof LimitsUnavailable) return;
        throw error;
      }
      if (!verdict.allowed) {
        throw new Throttled("resets", seconds(verdict.retryAfter));
      }
    },
  };
}

// The member's voice calls: one limit by account each, failing open.
function voiceLimit(
  limits: BoundLimits,
  call: ReturnType<typeof guards>["call"],
): Pick<Throttle, "transcriptions" | "speeches" | "voiceSessions"> {
  const counted =
    (
      name: "voiceTranscriptions" | "voiceSpeeches" | "voiceSessions",
      kind: LimitKind,
    ) =>
    (viewerId: string) =>
    async () => {
      let verdict: Verdict;
      try {
        verdict = await call(name, () =>
          limits[name].consume({ viewerId }, 1, deadline),
        );
      } catch (error) {
        if (error instanceof LimitsUnavailable) return;
        throw error;
      }
      if (!verdict.allowed) {
        throw new Throttled(kind, seconds(verdict.retryAfter));
      }
    };
  return {
    transcriptions: counted("voiceTranscriptions", "transcriptions"),
    speeches: counted("voiceSpeeches", "speeches"),
    voiceSessions: counted("voiceSessions", "voice-sessions"),
  };
}

// The member's persona drafts: one limit by account, failing open.
function draftLimit(
  limits: BoundLimits,
  call: ReturnType<typeof guards>["call"],
): Pick<Throttle, "drafts"> {
  return {
    drafts: (viewerId) => async () => {
      let verdict: Verdict;
      try {
        verdict = await call("personaDrafts", () =>
          limits.personaDrafts.consume({ viewerId }, 1, deadline),
        );
      } catch (error) {
        if (error instanceof LimitsUnavailable) return;
        throw error;
      }
      if (!verdict.allowed) {
        throw new Throttled("drafts", seconds(verdict.retryAfter));
      }
    },
  };
}

// The member's friend requests and invitations: one limit by account, failing
// open.
function socialLimit(
  limits: BoundLimits,
  call: ReturnType<typeof guards>["call"],
): Pick<Throttle, "social"> {
  return {
    social: (viewerId) => async () => {
      let verdict: Verdict;
      try {
        verdict = await call("socialActions", () =>
          limits.socialActions.consume({ viewerId }, 1, deadline),
        );
      } catch (error) {
        if (error instanceof LimitsUnavailable) return;
        throw error;
      }
      if (!verdict.allowed) {
        throw new Throttled("social", seconds(verdict.retryAfter));
      }
    },
  };
}

// The member's call starts, transcription starts and assistant invitations: one
// limit by account each, failing open.
function callLimit(
  limits: BoundLimits,
  call: ReturnType<typeof guards>["call"],
): Pick<Throttle, "callStarts" | "transcriptionStarts" | "assistantInvites"> {
  const byViewer =
    (
      name: "callStarts" | "transcriptionStarts" | "assistantInvites",
      refusal: "call-starts" | "transcription-starts" | "assistant-invites",
    ) =>
    (viewerId: string) =>
    async () => {
      let verdict: Verdict;
      try {
        verdict = await call(name, () =>
          limits[name].consume({ viewerId }, 1, deadline),
        );
      } catch (error) {
        if (error instanceof LimitsUnavailable) return;
        throw error;
      }
      if (!verdict.allowed) {
        throw new Throttled(refusal, seconds(verdict.retryAfter));
      }
    };
  return {
    callStarts: byViewer("callStarts", "call-starts"),
    transcriptionStarts: byViewer(
      "transcriptionStarts",
      "transcription-starts",
    ),
    assistantInvites: byViewer("assistantInvites", "assistant-invites"),
  };
}

// A service key's requests: one limit by key, failing open.
function integrationLimit(
  limits: BoundLimits,
  call: ReturnType<typeof guards>["call"],
): Pick<Throttle, "integrations"> {
  return {
    integrations: (keyId) => async () => {
      let verdict: Verdict;
      try {
        verdict = await call("integrationRequests", () =>
          limits.integrationRequests.consume({ viewerId: keyId }, 1, deadline),
        );
      } catch (error) {
        if (error instanceof LimitsUnavailable) return;
        throw error;
      }
      if (!verdict.allowed) {
        throw new Throttled(
          "integration-requests",
          seconds(verdict.retryAfter),
        );
      }
    },
  };
}

// The real Throttle, over the limits `openRedis` wired (`redis.limits`).
export function redisThrottle(
  redis: { limits: BoundLimits },
  clock: { log: (message: string) => void; now: () => number },
): Throttle {
  const { limits } = redis;
  const { call } = guards(skippedLog(clock.log, clock.now));
  return {
    ...clientLimit(limits, call),
    ...uploadLimit(limits, call),
    ...sendLimit(limits, call),
    ...exportLimit(limits, call),
    ...resetLimit(limits, call),
    ...voiceLimit(limits, call),
    ...draftLimit(limits, call),
    ...socialLimit(limits, call),
    ...callLimit(limits, call),
    ...integrationLimit(limits, call),
  };
}
