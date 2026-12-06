import { describe, expect, test } from "bun:test";
import {
  cleanName,
  inviteExpiry,
  mayLeave,
  mentionedHandles,
  personaAnswers,
  personaHandle,
} from "./groups.rules";

describe("mentionedHandles", () => {
  test("finds each handle once, lower case, ignoring emails", () => {
    expect(mentionedHandles("Salut @Ada_1 et @bob, @ada_1 ?")).toEqual([
      "ada_1",
      "bob",
    ]);
    expect(mentionedHandles("écris à ada@example.com")).toEqual([]);
    expect(mentionedHandles("@ab trop court")).toEqual([]);
  });
});

describe("personaHandle", () => {
  test("turns a name into a handle", () => {
    expect(personaHandle("Luna Bélle")).toBe("luna_belle");
    expect(personaHandle("  Dr. Who?! ")).toBe("dr_who");
  });
});

describe("personaAnswers", () => {
  const base = {
    mentioned: false,
    respondsToAll: false,
    humans: 3,
    fromPersona: false,
  };
  test("answers a mention, or everything in a small group", () => {
    expect(personaAnswers(base)).toBe(false);
    expect(personaAnswers({ ...base, mentioned: true })).toBe(true);
    expect(personaAnswers({ ...base, respondsToAll: true })).toBe(true);
    expect(personaAnswers({ ...base, respondsToAll: true, humans: 7 })).toBe(
      false,
    );
    expect(personaAnswers({ ...base, respondsToAll: true, humans: 6 })).toBe(
      true,
    );
  });
  test("never answers a persona", () => {
    expect(
      personaAnswers({ ...base, mentioned: true, fromPersona: true }),
    ).toBe(false);
  });
});

describe("mayLeave", () => {
  const members = [
    { memberId: "a", role: "ADMIN" as const },
    { memberId: "b", role: "MEMBER" as const },
  ];
  test("the last admin hands over first", () => {
    expect(mayLeave(members, "a")).toBe(false);
    expect(mayLeave(members, "b")).toBe(true);
    expect(
      mayLeave([...members, { memberId: "c", role: "ADMIN" as const }], "a"),
    ).toBe(true);
    expect(mayLeave([members[0] as (typeof members)[0]], "a")).toBe(true);
  });
});

describe("misc", () => {
  test("cleans a name and dates an invite", () => {
    expect(cleanName("  Les   amis ")).toBe("Les amis");
    const now = new Date("2026-12-06T00:00:00Z");
    expect(inviteExpiry(now).toISOString()).toBe("2026-12-13T00:00:00.000Z");
  });
});
