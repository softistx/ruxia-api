import { describe, expect, test } from "bun:test";
import { Throttled } from "../../limits/ports";
import {
  alreadyFriends,
  codes,
  handleTaken,
  handleTooSoon,
  invalidCursor,
  invalidLink,
  limitedSocial,
  notFound,
  profileRequired,
  self,
  tooManyActions,
} from "./social.errors";

const statusOf = (error: { extensions: Record<string, unknown> }) =>
  error.extensions["http"];

describe("social errors", () => {
  test("each refusal carries its code and status", () => {
    const cases = [
      [notFound(), "social.errors.not-found", 404],
      [profileRequired(), "social.errors.profile-required", 409],
      [handleTaken(), "social.errors.handle-taken", 409],
      [alreadyFriends(), "social.errors.already-friends", 409],
      [self(), "social.errors.self", 400],
      [invalidLink(), "social.errors.invalid-link", 400],
      [invalidCursor(), "social.errors.invalid-cursor", 400],
    ] as const;
    for (const [error, code, status] of cases) {
      expect(error.extensions["code"]).toBe(code);
      expect(statusOf(error)).toEqual({ status });
    }
  });

  test("handle-too-soon carries the days and the field", () => {
    const error = handleTooSoon(30);
    expect(error.extensions["params"]).toEqual({ days: 30 });
    expect(error.extensions["field"]).toBe("handle");
  });

  test("a throttled action is a 429 with its wait in minutes", async () => {
    const error = tooManyActions(61);
    expect(error.extensions["params"]).toEqual({ retryAfter: 61, minutes: 2 });
    expect(statusOf(error)).toEqual({ status: 429 });
    await expect(
      limitedSocial(async () => {
        throw new Throttled("social", 30);
      }),
    ).rejects.toMatchObject({
      extensions: { code: "social.errors.too-many-actions" },
    });
    await limitedSocial(async () => {});
  });

  test("declares its codes", () => {
    expect([...codes]).toEqual([
      "social.errors.not-found",
      "social.errors.profile-required",
      "social.errors.handle-taken",
      "social.errors.handle-too-soon",
      "social.errors.already-friends",
      "social.errors.self",
      "social.errors.invalid-link",
      "social.errors.too-many-actions",
      "social.errors.invalid-cursor",
      "social.errors.not-friends",
      "social.errors.message-not-found",
      "social.errors.empty-message",
      "social.errors.invalid-emoji",
      "social.errors.not-editable",
      "social.errors.pins-full",
      "social.errors.voice-unavailable",
      "social.errors.not-admin",
      "social.errors.group-full",
      "social.errors.last-admin",
      "social.errors.adults-only",
      "social.errors.invalid-invite",
      "social.errors.persona-not-allowed",
      "social.errors.empty-name",
      "social.errors.cercle-limit",
      "social.errors.not-moderator",
      "social.errors.not-owner",
      "social.errors.cercle-full",
      "social.errors.suspended",
      "social.errors.channel-limit",
      "social.errors.last-channel",
      "social.errors.invalid-decision",
      "social.errors.already-reported",
      "social.errors.ai-unavailable",
      "social.errors.ai-budget",
      "social.errors.invalid-language",
      "social.errors.view-once-gone",
      "social.errors.poll-closed",
      "social.errors.invalid-poll",
      "social.errors.invalid-schedule",
      "social.errors.schedule-full",
    ]);
  });
});
