import { expect, test } from "bun:test";
import { brainViewer, refusalCode } from "./voice.brain.utils";

test("a coded refusal gives its code, anything else nothing", () => {
  const coded = Object.assign(new Error("no"), {
    extensions: { code: "voice.errors.unavailable" },
  });
  expect(refusalCode(coded)).toBe("voice.errors.unavailable");
  expect(refusalCode(new Error("boom"))).toBeUndefined();
  expect(refusalCode({ extensions: { code: "x" } })).toBeUndefined();
  expect(refusalCode(undefined)).toBeUndefined();
});

test("the brain acts as the conversation's owner, a member", () => {
  expect(brainViewer("ada")).toMatchObject({ id: "ada", role: "member" });
});
