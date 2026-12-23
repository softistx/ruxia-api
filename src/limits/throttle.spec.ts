import { beforeEach, describe, expect, test } from "bun:test";
import { GuardError, type LimitResult } from "@softistx/redis";
import { type BoundLimits, redisThrottle, Throttled } from "./throttle";

type Call = { limit: string; use: "peek" | "consume"; options: unknown };

// A fake of the bound limits: each answers what `answers` says for its name
// (allowed, with no wait, by default), or throws what `broken` names, and
// every call is recorded in order.
function fakeLimits() {
  const calls: Call[] = [];
  const answers: Record<string, number> = {};
  const broken = new Map<string, unknown>();
  const bound = (limit: string) => {
    const answer = async (
      use: Call["use"],
      options: unknown,
    ): Promise<LimitResult> => {
      calls.push({ limit, use, options });
      if (broken.has(limit)) throw broken.get(limit);
      const retryAfter = answers[limit] ?? 0;
      return {
        allowed: retryAfter === 0,
        limit: 10,
        remaining: 0,
        resetAfter: retryAfter,
        retryAfter,
      };
    };
    return {
      peek: (_params: unknown, _cost?: number, options?: unknown) =>
        answer("peek", options),
      consume: (_params: unknown, _cost?: number, options?: unknown) =>
        answer("consume", options),
    };
  };
  const limits: BoundLimits = {
    clientMail: bound("clientMail"),
    clientCredentials: bound("clientCredentials"),
    clientTokens: bound("clientTokens"),
    mediaUploads: bound("mediaUploads"),
    messageSends: bound("messageSends"),
    conversationExports: bound("conversationExports"),
    companionResets: bound("companionResets"),
    voiceTranscriptions: bound("voiceTranscriptions"),
    voiceSpeeches: bound("voiceSpeeches"),
    voiceSessions: bound("voiceSessions"),
    personaDrafts: bound("personaDrafts"),
    socialActions: bound("socialActions"),
    callStarts: bound("callStarts"),
    transcriptionStarts: bound("transcriptionStarts"),
    assistantInvites: bound("assistantInvites"),
    integrationRequests: bound("integrationRequests"),
  };
  return { limits, calls, answers, broken };
}

let fake: ReturnType<typeof fakeLimits>;
let logs: string[];
let time: number;
const throttle = () =>
  redisThrottle(
    { limits: fake.limits },
    { log: (message) => logs.push(message), now: () => time },
  );
const deadline = { timeoutMs: 250 };

beforeEach(() => {
  fake = fakeLimits();
  logs = [];
  time = 0;
});

const refusal = async (run: Promise<void>) =>
  run.then(
    () => undefined,
    (error: unknown) => error,
  );

describe("the client families", () => {
  test("each consumes its own limit, within the deadline, and lets the call through", async () => {
    const client = throttle().client("203.0.113.7");
    await client("credentials");
    await client("mail");
    await client("tokens");
    expect(fake.calls).toEqual([
      { limit: "clientCredentials", use: "consume", options: deadline },
      { limit: "clientMail", use: "consume", options: deadline },
      { limit: "clientTokens", use: "consume", options: deadline },
    ]);
  });

  test("fail open on a timeout, logged as unavailable", async () => {
    fake.broken.set(
      "clientMail",
      new GuardError("TIMEOUT", "client-mail", "timed out"),
    );
    await throttle().client("203.0.113.7")("mail");
    expect(logs).toEqual(["rate limit clientMail unavailable: TIMEOUT"]);
  });

  test("refuse with the wait rounded up to whole seconds", async () => {
    fake.answers["clientMail"] = 1_200;
    const error = await refusal(throttle().client(undefined)("mail"));
    expect(error).toBeInstanceOf(Throttled);
    expect(error).toMatchObject({ limit: "mail", retryAfter: 2 });
  });

  test("fail open when the store is down, and say so without the address", async () => {
    fake.broken.set(
      "clientTokens",
      Object.assign(new Error("boom"), { code: "ECONNREFUSED" }),
    );
    await throttle().client("203.0.113.7")("tokens");
    expect(logs).toEqual(["rate limit clientTokens unavailable: ECONNREFUSED"]);
    expect(logs.join()).not.toContain("203.0.113.7");
  });

  test("log a skipped limit once a minute, each limit on its own", async () => {
    fake.broken.set("clientTokens", new Error("down"));
    fake.broken.set("clientMail", new Error("down"));
    const client = throttle().client("203.0.113.7");
    await client("tokens");
    await client("tokens");
    await client("mail");
    expect(logs).toHaveLength(2);
    time = 59_999;
    await client("tokens");
    expect(logs).toHaveLength(2);
    time = 60_000;
    await client("tokens");
    expect(logs).toHaveLength(3);
    expect(logs[2]).toBe("rate limit clientTokens unavailable: Error");
  });
});

describe("the uploads limit", () => {
  test("consumes the account's limit within the deadline", async () => {
    await throttle().uploads("viewer-1")();
    expect(fake.calls).toEqual([
      { limit: "mediaUploads", use: "consume", options: deadline },
    ]);
  });

  test("refuses past the limit with the wait in seconds", async () => {
    fake.answers["mediaUploads"] = 1_200;
    const error = await refusal(throttle().uploads("viewer-1")());
    expect(error).toBeInstanceOf(Throttled);
    expect(error).toMatchObject({ limit: "uploads", retryAfter: 2 });
  });

  test("fails open when the store is down, logged", async () => {
    fake.broken.set(
      "mediaUploads",
      new GuardError("TIMEOUT", "media-uploads", "timed out"),
    );
    await throttle().uploads("viewer-1")();
    expect(logs).toEqual(["rate limit mediaUploads unavailable: TIMEOUT"]);
  });
});

describe("the sends limit", () => {
  test("consumes the account's limit within the deadline", async () => {
    await throttle().sends("viewer-1")();
    expect(fake.calls).toEqual([
      { limit: "messageSends", use: "consume", options: deadline },
    ]);
  });

  test("refuses past the limit with the wait in seconds", async () => {
    fake.answers["messageSends"] = 2_500;
    const error = await refusal(throttle().sends("viewer-1")());
    expect(error).toBeInstanceOf(Throttled);
    expect(error).toMatchObject({ limit: "sends", retryAfter: 3 });
  });

  test("fails open when the store is down, logged", async () => {
    fake.broken.set(
      "messageSends",
      new GuardError("TIMEOUT", "message-sends", "timed out"),
    );
    await throttle().sends("viewer-1")();
    expect(logs).toEqual(["rate limit messageSends unavailable: TIMEOUT"]);
  });
});

describe("the exports limit", () => {
  test("counts one export per account", async () => {
    await throttle().exports("viewer-1")();
    expect(fake.calls).toContainEqual({
      limit: "conversationExports",
      use: "consume",
      options: deadline,
    });
  });

  test("a refusal is Throttled with the wait, and a store that is down fails open", async () => {
    fake.answers["conversationExports"] = 2_500;
    const error = await refusal(throttle().exports("viewer-1")());
    expect(error).toMatchObject({ limit: "exports", retryAfter: 3 });
    fake.answers["conversationExports"] = 0;
    fake.broken.set(
      "conversationExports",
      new GuardError("TIMEOUT", "conversation-exports", "timed out"),
    );
    await throttle().exports("viewer-1")();
  });
});

describe("the resets limit", () => {
  test("counts one reset per account, a refusal is Throttled, a store that is down fails open", async () => {
    await throttle().resets("viewer-1")();
    expect(fake.calls).toContainEqual({
      limit: "companionResets",
      use: "consume",
      options: deadline,
    });
    fake.answers["companionResets"] = 2_500;
    expect(await refusal(throttle().resets("viewer-1")())).toMatchObject({
      limit: "resets",
      retryAfter: 3,
    });
    fake.answers["companionResets"] = 0;
    fake.broken.set(
      "companionResets",
      new GuardError("TIMEOUT", "companion-resets", "timed out"),
    );
    await throttle().resets("viewer-1")();
  });
});

describe("the voice limits", () => {
  test("count one transcription and one speech per account", async () => {
    await throttle().transcriptions("viewer-1")();
    await throttle().speeches("viewer-1")();
    expect(fake.calls.map((call) => call.limit)).toEqual([
      "voiceTranscriptions",
      "voiceSpeeches",
    ]);
  });

  test("a refusal is Throttled with its own kind, and a store that is down fails open", async () => {
    fake.answers["voiceTranscriptions"] = 2_500;
    const error = await refusal(throttle().transcriptions("viewer-1")());
    expect(error).toMatchObject({ limit: "transcriptions", retryAfter: 3 });
    fake.answers["voiceSpeeches"] = 4_000;
    expect(await refusal(throttle().speeches("viewer-1")())).toMatchObject({
      limit: "speeches",
      retryAfter: 4,
    });
    fake.answers["voiceSpeeches"] = 0;
    fake.broken.set(
      "voiceSpeeches",
      new GuardError("TIMEOUT", "voice-speeches", "timed out"),
    );
    await throttle().speeches("viewer-1")();
  });
});

describe("the voice sessions limit", () => {
  test("counts one session per account, refuses with its own kind and fails open", async () => {
    await throttle().voiceSessions("viewer-1")();
    expect(fake.calls.map((call) => call.limit)).toEqual(["voiceSessions"]);
    fake.answers["voiceSessions"] = 5_000;
    expect(await refusal(throttle().voiceSessions("viewer-1")())).toMatchObject(
      { limit: "voice-sessions", retryAfter: 5 },
    );
    fake.answers["voiceSessions"] = 0;
    fake.broken.set(
      "voiceSessions",
      new GuardError("TIMEOUT", "voice-sessions", "timed out"),
    );
    await throttle().voiceSessions("viewer-1")();
  });
});

describe("the persona drafts limit", () => {
  test("counts one draft per account, refuses with its own kind and fails open", async () => {
    await throttle().drafts("viewer-1")();
    expect(fake.calls.map((call) => call.limit)).toEqual(["personaDrafts"]);
    fake.answers["personaDrafts"] = 61_000;
    expect(await refusal(throttle().drafts("viewer-1")())).toMatchObject({
      limit: "drafts",
      retryAfter: 61,
    });
    fake.answers["personaDrafts"] = 0;
    fake.broken.set(
      "personaDrafts",
      new GuardError("TIMEOUT", "persona-drafts", "timed out"),
    );
    await throttle().drafts("viewer-1")();
  });
});

describe("the social actions limit", () => {
  test("counts one action per account, refuses with its own kind and fails open", async () => {
    await throttle().social("viewer-1")();
    expect(fake.calls.map((call) => call.limit)).toEqual(["socialActions"]);
    fake.answers["socialActions"] = 61_000;
    expect(await refusal(throttle().social("viewer-1")())).toMatchObject({
      limit: "social",
      retryAfter: 61,
    });
    fake.answers["socialActions"] = 0;
    fake.broken.set(
      "socialActions",
      new GuardError("TIMEOUT", "social-actions", "timed out"),
    );
    await throttle().social("viewer-1")();
  });
});

describe("the call starts limit", () => {
  test("counts one start per account, refuses with its own kind and fails open", async () => {
    await throttle().transcriptionStarts("viewer-2")();
    fake.calls.length = 0;
    await throttle().callStarts("viewer-1")();
    expect(fake.calls.map((call) => call.limit)).toEqual(["callStarts"]);
    fake.answers["callStarts"] = 12_000;
    expect(await refusal(throttle().callStarts("viewer-1")())).toMatchObject({
      limit: "call-starts",
      retryAfter: 12,
    });
    fake.answers["callStarts"] = 0;
    fake.broken.set(
      "callStarts",
      new GuardError("TIMEOUT", "call-starts", "timed out"),
    );
    await throttle().callStarts("viewer-1")();
  });
});

describe("the integration requests limit", () => {
  test("counts one request per key, refuses with its own kind and fails open", async () => {
    await throttle().integrations("key-1")();
    expect(fake.calls.map((call) => call.limit)).toEqual([
      "integrationRequests",
    ]);
    fake.answers["integrationRequests"] = 7_000;
    expect(await refusal(throttle().integrations("key-1")())).toMatchObject({
      limit: "integration-requests",
      retryAfter: 7,
    });
    fake.answers["integrationRequests"] = 0;
    fake.broken.set(
      "integrationRequests",
      new GuardError("TIMEOUT", "integration-requests", "timed out"),
    );
    await throttle().integrations("key-1")();
  });
});
