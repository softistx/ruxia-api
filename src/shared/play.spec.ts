import { expect, test } from "bun:test";
import { isPlayMode, PLAY_HEADER } from "./play";

const req = (value?: string) =>
  new Request("http://x/", value ? { headers: { [PLAY_HEADER]: value } } : {});

test("only the value play turns the mode on", () => {
  expect(isPlayMode(req("play"))).toBe(true);
  expect(isPlayMode(req(" Play "))).toBe(true);
  expect(isPlayMode(req("web"))).toBe(false);
  expect(isPlayMode(req())).toBe(false);
});
