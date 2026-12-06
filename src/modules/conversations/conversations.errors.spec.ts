import { describe, expect, test } from "bun:test";
import { Throttled } from "../../limits/ports";
import {
  actionExpired,
  actionNotFound,
  codes,
  companionThread,
  invalidCursor,
  limitedExport,
  limitedReset,
  limitedSend,
  messageNotFound,
  modelUnavailable,
  notACompanion,
  notEditable,
  notFound,
  notRegenerable,
  personaUnavailable,
  reactionLimit,
  relationshipOff,
  restoreExpired,
  runInProgress,
  runNotFound,
  tooManyExports,
  tooManyMessages,
  tooManyResets,
} from "./conversations.errors";

const status = (error: { extensions: Record<string, unknown> }) =>
  error.extensions["http"];

describe("conversations errors", () => {
  test("each refusal has its code and status", () => {
    const cases = [
      [notFound(), "not-found", 404],
      [invalidCursor(), "invalid-cursor", 400],
      [runInProgress(), "run-in-progress", 409],
      [runNotFound(), "run-not-found", 404],
      [modelUnavailable(), "model-unavailable", 409],
      [personaUnavailable(), "persona-unavailable", 409],
      [messageNotFound(), "message-not-found", 404],
      [notEditable(), "not-editable", 409],
      [notRegenerable(), "not-regenerable", 409],
      [reactionLimit(), "reaction-limit", 409],
      [restoreExpired(), "restore-expired", 409],
      [relationshipOff(), "relationship-off", 409],
    ] as const;
    for (const [error, slug, code] of cases) {
      expect(error.extensions["code"]).toBe(`conversations.errors.${slug}`);
      expect(status(error)).toEqual({ status: code });
    }
  });

  test("model-unavailable is about the modelId field", () => {
    expect(modelUnavailable().extensions["field"]).toBe("modelId");
  });

  test("too-many-messages carries the wait in seconds and minutes", () => {
    const error = tooManyMessages(90);
    expect(error.extensions["code"]).toBe(
      "conversations.errors.too-many-messages",
    );
    expect(status(error)).toEqual({ status: 429 });
    expect(error.extensions["params"]).toEqual({ retryAfter: 90, minutes: 2 });
    expect(error.extensions["retryAfter"]).toBe(90);
    expect(error.extensions["minutes"]).toBe(2);
  });

  test("limitedSend maps a refusal of the limit and lets the rest through", async () => {
    await limitedSend(async () => {});
    const refused = limitedSend(async () => {
      throw new Throttled("sends", 12);
    });
    await expect(refused).rejects.toMatchObject({
      extensions: { code: "conversations.errors.too-many-messages" },
    });
    const broken = limitedSend(async () => {
      throw new Error("boom");
    });
    await expect(broken).rejects.toThrow("boom");
  });

  test("the inventory names all twenty-five", () => {
    expect(codes).toHaveLength(25);
    expect(codes).toContain("conversations.errors.invalid-parent");
    expect(codes).toContain("conversations.errors.not-a-companion");
    expect(codes).toContain("conversations.errors.companion-thread");
    expect(codes).toContain("conversations.errors.too-many-resets");
  });

  test("the companion refusals have their status, and too-many-resets carries the wait", async () => {
    expect(notACompanion().extensions["field"]).toBe("personaId");
    expect(status(notACompanion())).toEqual({ status: 409 });
    expect(status(companionThread())).toEqual({ status: 409 });
    const error = tooManyResets(90);
    expect(error.extensions["code"]).toBe(
      "conversations.errors.too-many-resets",
    );
    expect(error.extensions["minutes"]).toBe(2);
    await expect(
      limitedReset(async () => {
        throw new Throttled("resets", 90);
      }),
    ).rejects.toMatchObject({ extensions: { minutes: 2 } });
    await limitedReset(async () => {});
  });

  test("too-many-exports carries the wait, and limitedExport maps a Throttled", async () => {
    const error = tooManyExports(90);
    expect(error.extensions["code"]).toBe(
      "conversations.errors.too-many-exports",
    );
    expect(error.extensions["minutes"]).toBe(2);
    await expect(
      limitedExport(async () => {
        throw new Throttled("exports", 90);
      }),
    ).rejects.toMatchObject({
      extensions: { code: "conversations.errors.too-many-exports" },
    });
  });

  test("the action refusals are 404 and 409", () => {
    expect(actionNotFound().extensions["http"]).toEqual({ status: 404 });
    expect(actionExpired().extensions["code"]).toBe(
      "conversations.errors.action-expired",
    );
    expect(actionExpired().extensions["http"]).toEqual({ status: 409 });
  });
});
