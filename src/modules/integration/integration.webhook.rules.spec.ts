import { describe, expect, test } from "bun:test";
import {
  newWebhookSecret,
  outcomeOf,
  signWebhook,
  verifyWebhook,
  WEBHOOK_ATTEMPTS,
  WEBHOOK_BACKOFF,
  WEBHOOK_HISTORY,
  WEBHOOK_TIMEOUT_MS,
  webhookBody,
  webhookUrlOf,
} from "./integration.webhook.rules";

describe("the signature", () => {
  const secret = "whsec_test_vector";
  const body = '{"id":"evt_1"}';

  test("it matches a known vector", () => {
    expect(signWebhook(secret, "1700000000", body)).toBe(
      "v1=b3c78703b86e6bb60c7a37f377195f11b293425a3776654c40bde164ff9f01cb",
    );
  });

  test("a consumer accepts it within five minutes, never after, never altered", () => {
    const signature = signWebhook(secret, "1700000000", body);
    const check = (over: Partial<Parameters<typeof verifyWebhook>[0]>) =>
      verifyWebhook({
        secret,
        timestamp: "1700000000",
        body,
        signature,
        nowMs: 1_700_000_000_000 + 299_000,
        ...over,
      });
    expect(check({})).toBe(true);
    expect(check({ nowMs: 1_700_000_000_000 + 301_000 })).toBe(false);
    expect(check({ nowMs: 1_700_000_000_000 - 301_000 })).toBe(false);
    expect(check({ body: `${body} ` })).toBe(false);
    expect(check({ secret: "whsec_other" })).toBe(false);
    expect(check({ signature: "v1=00" })).toBe(false);
    expect(check({ timestamp: "soon" })).toBe(false);
  });

  test("a new secret is long, prefixed and never repeated", () => {
    const a = newWebhookSecret();
    expect(a.startsWith("whsec_")).toBe(true);
    expect(a.length).toBeGreaterThan(40);
    expect(newWebhookSecret()).not.toBe(a);
  });

  test("the body holds ids and metadata only", () => {
    const text = webhookBody({
      id: "e1",
      type: "ping",
      appId: "a1",
      namespace: null,
      createdAt: new Date("2027-01-01T00:00:00Z"),
      data: {},
    });
    expect(JSON.parse(text)).toEqual({
      id: "e1",
      type: "ping",
      appId: "a1",
      namespace: null,
      createdAt: "2027-01-01T00:00:00.000Z",
      data: {},
    });
  });
});

describe("the address", () => {
  test("https is accepted, http only on a local host in dev", () => {
    expect(webhookUrlOf("https://hooks.example/in", false)).toBe(
      "https://hooks.example/in",
    );
    expect(webhookUrlOf("http://hooks.example/in", true)).toBeNull();
    expect(webhookUrlOf("http://localhost:3000/in", false)).toBeNull();
    expect(webhookUrlOf("http://localhost:3000/in", true)).not.toBeNull();
    expect(webhookUrlOf("http://127.0.0.1:3000/in", true)).not.toBeNull();
  });

  test("credentials, other schemes, blanks and long texts are refused", () => {
    expect(webhookUrlOf("https://u:p@hooks.example/", false)).toBeNull();
    expect(webhookUrlOf("ftp://hooks.example/", true)).toBeNull();
    expect(webhookUrlOf("not a url", true)).toBeNull();
    expect(webhookUrlOf("   ", true)).toBeNull();
    expect(
      webhookUrlOf(`https://h.example/${"a".repeat(2000)}`, false),
    ).toBeNull();
  });
});

describe("retries", () => {
  test("2xx delivers, 410 turns the webhook off, everything else is tried again", () => {
    expect(outcomeOf(200)).toBe("delivered");
    expect(outcomeOf(204)).toBe("delivered");
    expect(outcomeOf(410)).toBe("gone");
    for (const status of [301, 400, 404, 429, 500, 503, null]) {
      expect(outcomeOf(status)).toBe("retry");
    }
  });

  test("six attempts, a doubling wait from 10 s, a 10 s timeout, 100 kept", () => {
    expect(WEBHOOK_ATTEMPTS).toBe(6);
    expect(WEBHOOK_BACKOFF).toEqual({ base: "10s", max: "10m" });
    expect(WEBHOOK_TIMEOUT_MS).toBe(10_000);
    expect(WEBHOOK_HISTORY).toBe(100);
  });
});

describe("private addresses", () => {
  test("loopback, private, link-local and metadata literals are refused", () => {
    for (const host of [
      "127.0.0.1",
      "10.0.0.5",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "[::1]",
      "[fd00::1]",
      "[::ffff:10.0.0.1]",
    ]) {
      expect(webhookUrlOf(`https://${host}/in`, false)).toBeNull();
    }
    expect(webhookUrlOf("https://10.0.0.5/in", true)).toBeNull();
    expect(webhookUrlOf("https://169.254.169.254/in", true)).toBeNull();
    expect(webhookUrlOf("https://8.8.8.8/in", false)).not.toBeNull();
  });

  test("a local host is accepted in development only", () => {
    expect(webhookUrlOf("https://localhost/in", true)).not.toBeNull();
    expect(webhookUrlOf("http://[::1]:3000/in", true)).not.toBeNull();
    expect(webhookUrlOf("https://localhost/in", false)).toBeNull();
    expect(webhookUrlOf("https://127.0.0.1/in", false)).toBeNull();
  });
});
