import { describe, expect, test } from "bun:test";
import {
  cercleInviteExpiry,
  cleanChannelName,
  decisionFits,
  groupRoleOf,
  isModerator,
  mayRemove,
} from "./cercles.rules";

describe("Cercles rules", () => {
  test("moderators are owners and moderators", () => {
    expect(isModerator("OWNER")).toBe(true);
    expect(isModerator("MODERATOR")).toBe(true);
    expect(isModerator("MEMBER")).toBe(false);
    expect(isModerator(null)).toBe(false);
  });

  test("who may remove whom", () => {
    expect(mayRemove("OWNER", "MODERATOR")).toBe(true);
    expect(mayRemove("OWNER", "MEMBER")).toBe(true);
    expect(mayRemove("MODERATOR", "MEMBER")).toBe(true);
    expect(mayRemove("MODERATOR", "MODERATOR")).toBe(false);
    expect(mayRemove("MODERATOR", "OWNER")).toBe(false);
    expect(mayRemove("MEMBER", "MEMBER")).toBe(false);
    expect(mayRemove(null, "MEMBER")).toBe(false);
    expect(mayRemove("OWNER", null)).toBe(false);
  });

  test("moderators moderate inside a channel", () => {
    expect(groupRoleOf("OWNER")).toBe("ADMIN");
    expect(groupRoleOf("MODERATOR")).toBe("ADMIN");
    expect(groupRoleOf("MEMBER")).toBe("MEMBER");
  });

  test("channel names are lower case and dashed", () => {
    expect(cleanChannelName("  Idées  Neuves ")).toBe("idées-neuves");
    expect(cleanChannelName("   ")).toBe("");
  });

  test("an invitation lives 7 days", () => {
    const now = new Date("2026-12-06T00:00:00Z");
    expect(cercleInviteExpiry(now).toISOString()).toBe(
      "2026-12-13T00:00:00.000Z",
    );
  });

  test("a decision fits what the report names", () => {
    const message = { kind: "MESSAGE", cercleId: "c", subjectId: "u" } as const;
    const loose = { kind: "MEMBER", cercleId: null, subjectId: "u" } as const;
    expect(decisionFits("DISMISS", loose)).toBe(true);
    expect(decisionFits("REMOVE_CONTENT", message)).toBe(true);
    expect(decisionFits("REMOVE_CONTENT", loose)).toBe(false);
    expect(decisionFits("CLOSE_CERCLE", message)).toBe(true);
    expect(decisionFits("CLOSE_CERCLE", loose)).toBe(false);
    expect(decisionFits("SUSPEND", message)).toBe(true);
    expect(decisionFits("SUSPEND", loose)).toBe(false);
  });
});
